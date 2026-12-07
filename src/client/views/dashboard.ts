import type { DeckSummary, DeckVisibility, ThemeManifest } from "../../shared/schema.js";
import { escapeHtml, slugify } from "../../shared/utils.js";
import {
  ApiError,
  AuthStatus,
  buildTokenOverrideCss,
  createDeck,
  deleteDeck,
  formatRelativeTime,
  listDecks,
  listThemes,
  logout,
  namespaceSvgIds,
  resolveSlideAssetUrls,
  scopeCss,
} from "../api.js";
import { bindThemeToggleButton } from "../ui-theme.js";

export interface DashboardViewOptions {
  getAuthStatus: (forceRefresh?: boolean) => Promise<AuthStatus>;
  onOpenLogin: () => Promise<boolean>;
  onNavigate: (path: string) => void;
  onNotify: (msg: string, kind?: "info" | "success" | "error") => void;
}

export class DashboardView {
  private readonly mountEl: HTMLElement;
  private readonly opts: DashboardViewOptions;

  private decks: DeckSummary[] = [];
  private themes: ThemeManifest[] = [];
  private authStatus: AuthStatus = {
    authenticated: false,
    authConfigured: false,
    allowInsecureDev: false,
  };
  private searchQuery = "";
  private loading = true;
  private loadError: string | null = null;
  private destroyed = false;

  private resizeObserver: ResizeObserver;
  private gridEl!: HTMLElement;
  private navActionsEl!: HTMLElement;
  private modalEl: HTMLElement | null = null;
  private unsubThemeToggle: (() => void) | null = null;

  constructor(mountEl: HTMLElement, opts: DashboardViewOptions) {
    this.mountEl = mountEl;
    this.opts = opts;

    this.resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const box = entry.target as HTMLElement;
        const stage = box.querySelector<HTMLElement>(".dm-ui-card-preview-stage");
        if (stage && box.clientWidth > 0) {
          stage.style.transform = `scale(${box.clientWidth / 1920})`;
        }
      }
    });

    document.body.classList.remove("dm-deck", "dm-stacked");
    document.title = "DeckMaster — Presentations";
    this.buildShell();
    this.renderNavActions();
    void this.refresh();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.unsubThemeToggle?.();
    this.unsubThemeToggle = null;
    this.resizeObserver.disconnect();
    this.closeModal();
    this.mountEl.innerHTML = "";
  }

  private buildShell(): void {
    this.mountEl.innerHTML = `
      <div class="dm-ui-shell">
        <header class="dm-ui-navbar">
          <a class="dm-ui-brand" href="/" data-nav-home>
            <span class="dm-ui-brand-mark">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                <rect x="3" y="4" width="18" height="14" rx="3" stroke="#7DD3FC" stroke-width="2"/>
                <path d="M10 8.5L15.5 11L10 13.5V8.5Z" fill="#E879F9"/>
                <path d="M8 20H16" stroke="#94A3B8" stroke-width="2" stroke-linecap="round"/>
              </svg>
            </span>
            <span>DeckMaster</span>
          </a>

          <div class="dm-ui-search-wrap">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="11" cy="11" r="7"/>
              <path d="M20 20l-3.5-3.5"/>
            </svg>
            <input class="dm-ui-input dm-ui-search" type="search" placeholder="Search decks by title, slug, theme..." data-search />
          </div>

          <div class="dm-ui-nav-actions" data-nav-actions></div>
        </header>

        <main class="dm-ui-container">
          <div class="dm-ui-page-head">
            <div>
              <h1 class="dm-ui-page-title">Presentations</h1>
              <p class="dm-ui-page-sub" data-deck-count>Loading presentations...</p>
            </div>
          </div>
          <div data-grid-container></div>
        </main>
      </div>
    `;

    this.navActionsEl = this.mountEl.querySelector("[data-nav-actions]") as HTMLElement;
    this.gridEl = this.mountEl.querySelector("[data-grid-container]") as HTMLElement;

    this.mountEl.querySelector("[data-nav-home]")?.addEventListener("click", (e) => {
      e.preventDefault();
      this.searchQuery = "";
      const input = this.mountEl.querySelector("[data-search]") as HTMLInputElement;
      input.value = "";
      this.renderGrid();
    });

    const searchInput = this.mountEl.querySelector("[data-search]") as HTMLInputElement;
    searchInput.addEventListener("input", () => {
      this.searchQuery = searchInput.value.trim().toLowerCase();
      this.renderGrid();
    });
  }

  async refresh(): Promise<void> {
    this.loading = true;
    this.loadError = null;
    this.renderGrid();

    try {
      const [auth, decks, themes] = await Promise.all([
        this.opts.getAuthStatus(true),
        listDecks(),
        listThemes().catch(() => [] as ThemeManifest[]),
      ]);
      if (this.destroyed) return;
      this.authStatus = auth;
      this.decks = decks;
      this.themes = themes;
    } catch (err) {
      if (this.destroyed) return;
      this.loadError = err instanceof Error ? err.message : "Failed to load decks";
    } finally {
      if (!this.destroyed) {
        this.loading = false;
        this.renderNavActions();
        this.renderGrid();
      }
    }
  }

  private renderNavActions(): void {
    this.unsubThemeToggle?.();
    this.unsubThemeToggle = null;

    const authLabel =
      this.authStatus.authenticated && this.authStatus.authConfigured
        ? "Sign Out"
        : "Sign In";

    this.navActionsEl.innerHTML = `
      ${
        !this.authStatus.authConfigured && this.authStatus.allowInsecureDev
          ? `<span class="dm-ui-pill dm-ui-pill--unlisted" title="DECKMASTER_PASSWORD is unset; local insecure dev mode active">Dev Mode</span>`
          : ""
      }
      <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--icon" data-theme-toggle></button>
      <button type="button" class="dm-ui-btn dm-ui-btn--sm" data-auth-btn>${authLabel}</button>
      <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--primary" data-new-deck>+ New Deck</button>
    `;

    const themeBtn = this.navActionsEl.querySelector("[data-theme-toggle]") as HTMLButtonElement | null;
    if (themeBtn) {
      this.unsubThemeToggle = bindThemeToggleButton(themeBtn);
    }

    this.navActionsEl.querySelector("[data-auth-btn]")?.addEventListener("click", async () => {
      if (this.authStatus.authenticated && this.authStatus.authConfigured) {
        try {
          await logout();
          this.opts.onNotify("Signed out", "info");
          await this.refresh();
        } catch (err) {
          this.opts.onNotify(err instanceof Error ? err.message : "Logout failed", "error");
        }
      } else {
        const ok = await this.opts.onOpenLogin();
        if (ok) await this.refresh();
      }
    });

    this.navActionsEl.querySelector("[data-new-deck]")?.addEventListener("click", async () => {
      const auth = await this.opts.getAuthStatus();
      if (!auth.authenticated && auth.authConfigured && !auth.allowInsecureDev) {
        const ok = await this.opts.onOpenLogin();
        if (!ok) return;
        await this.refresh();
      }
      this.openNewDeckModal();
    });
  }

  private deckRoute(deck: DeckSummary, edit = false): string {
    const params = new URLSearchParams();
    if (edit) params.set("edit", "1");
    if (deck.visibility === "unlisted" && deck.shareToken) {
      params.set("token", deck.shareToken);
    }
    const qs = params.toString();
    return `/${encodeURIComponent(deck.slug)}${qs ? `?${qs}` : ""}`;
  }

  private renderGrid(): void {
    this.resizeObserver.disconnect();
    const countEl = this.mountEl.querySelector("[data-deck-count]") as HTMLElement;

    if (this.loading) {
      countEl.textContent = "Loading decks...";
      this.gridEl.innerHTML = `<div class="dm-ui-empty"><h3>Loading presentations...</h3></div>`;
      return;
    }

    if (this.loadError) {
      countEl.textContent = "Unable to load decks";
      this.gridEl.innerHTML = `
        <div class="dm-ui-empty">
          <h3>Could not load presentations</h3>
          <p>${escapeHtml(this.loadError)}</p>
          <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--primary" data-retry>Retry</button>
        </div>
      `;
      this.gridEl.querySelector("[data-retry]")?.addEventListener("click", () => {
        void this.refresh();
      });
      return;
    }

    const filtered = this.decks.filter((d) => {
      if (!this.searchQuery) return true;
      const haystack = `${d.title} ${d.subtitle} ${d.slug} ${d.theme} ${d.author}`.toLowerCase();
      return haystack.includes(this.searchQuery);
    });

    countEl.textContent =
      filtered.length === this.decks.length
        ? `${this.decks.length} presentation${this.decks.length === 1 ? "" : "s"}`
        : `Showing ${filtered.length} of ${this.decks.length} presentations`;

    if (filtered.length === 0) {
      this.gridEl.innerHTML = `
        <div class="dm-ui-empty">
          <h3>${this.decks.length === 0 ? "No decks yet" : "No matching presentations"}</h3>
          <p>${
            this.decks.length === 0
              ? "Create your first 1920×1080 presentation deck to start presenting or editing."
              : "Try adjusting your search query."
          }</p>
          ${
            this.decks.length === 0
              ? `<button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--primary" data-empty-new>+ Create First Deck</button>`
              : ""
          }
        </div>
      `;
      this.gridEl.querySelector("[data-empty-new]")?.addEventListener("click", () => {
        this.openNewDeckModal();
      });
      return;
    }

    const grid = document.createElement("div");
    grid.className = "dm-ui-deck-grid";

    filtered.forEach((deck, idx) => {
      const card = this.createDeckCard(deck, idx);
      grid.appendChild(card);
    });

    this.gridEl.innerHTML = "";
    this.gridEl.appendChild(grid);
  }

  private createDeckCard(deck: DeckSummary, idx: number): HTMLElement {
    const card = document.createElement("article");
    card.className = "dm-ui-deck-card";

    const scopeId = `dm-card-preview-${idx}`;
    const preview = document.createElement("div");
    preview.className = "dm-ui-card-preview";
    preview.id = scopeId;

    if (deck.firstSlideHtml) {
      const styleEl = document.createElement("style");
      styleEl.textContent = [
        scopeCss(deck.themeCss || "", `#${scopeId}`),
        buildTokenOverrideCss(deck.tokens || {}, `#${scopeId}`),
        scopeCss(deck.deckCss || "", `#${scopeId}`),
      ].join("\n");
      preview.appendChild(styleEl);

      const stage = document.createElement("div");
      stage.className = "dm-ui-card-preview-stage";
      const slide = document.createElement("section");
      slide.className = "dm-slide slide active";
      slide.innerHTML = namespaceSvgIds(
        resolveSlideAssetUrls(
          deck.firstSlideHtml,
          deck.slug,
          deck.shareToken,
        ),
        `dm-card-${idx}`,
      );

      if (deck.brand?.name || deck.brand?.sublabel || deck.brand?.logoSvg) {
        const brand = document.createElement("div");
        brand.className = "dm-brand";
        if (deck.brand.logoSvg) brand.innerHTML = namespaceSvgIds(deck.brand.logoSvg, `dm-card-brand-${idx}`);
        if (deck.brand.name) brand.appendChild(document.createTextNode(deck.brand.name));
        if (deck.brand.sublabel) {
          const div = document.createElement("span");
          div.className = "div";
          const sub = document.createElement("span");
          sub.className = "sub";
          sub.textContent = deck.brand.sublabel;
          brand.appendChild(div);
          brand.appendChild(sub);
        }
        slide.appendChild(brand);
      }

      stage.appendChild(slide);
      preview.appendChild(stage);
      this.resizeObserver.observe(preview);
      requestAnimationFrame(() => {
        if (preview.clientWidth > 0) {
          stage.style.transform = `scale(${preview.clientWidth / 1920})`;
        }
      });
    } else {
      preview.innerHTML = `<div class="dm-ui-card-preview-empty">No slides</div>`;
    }

    const role = deck.accessRole;
    const isReviewer = role === "reviewer";
    const canDelete = !role || role === "admin";
    const rolePillHtml =
      role === "editor" || role === "reviewer"
        ? `<span class="dm-ui-pill dm-ui-pill--role">${role === "editor" ? "Editor" : "Reviewer"}</span>`
        : "";

    const overlayPills = document.createElement("div");
    overlayPills.className = "dm-ui-card-overlay-pills";
    overlayPills.innerHTML = `
      <span class="dm-ui-pill dm-ui-pill--${escapeHtml(deck.visibility)}">${escapeHtml(deck.visibility)}</span>
      ${rolePillHtml}
      <span class="dm-ui-pill">${escapeHtml(deck.theme)}</span>
    `;
    preview.appendChild(overlayPills);
    preview.addEventListener("click", () => {
      this.opts.onNavigate(this.deckRoute(deck, false));
    });

    const body = document.createElement("div");
    body.className = "dm-ui-card-body";
    body.innerHTML = `
      <div class="dm-ui-card-title-row">
        <div style="min-width:0;flex:1">
          <h2 class="dm-ui-card-title" data-open>${escapeHtml(deck.title)}</h2>
          <p class="dm-ui-card-subtitle">${escapeHtml(deck.subtitle || `/${deck.slug}`)}</p>
        </div>
      </div>
      <div class="dm-ui-card-meta">
        <span>${deck.slideCount} slide${deck.slideCount === 1 ? "" : "s"}</span>
        <span>·</span>
        <span class="dm-ui-comment-badge ${
          deck.openCommentCount === 0 ? "dm-ui-comment-badge--zero" : ""
        }">
          ${deck.openCommentCount} open comment${deck.openCommentCount === 1 ? "" : "s"}
        </span>
        <span style="margin-left:auto">${escapeHtml(formatRelativeTime(deck.updatedAt))}</span>
      </div>
      <div class="dm-ui-card-actions">
        <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--primary" data-present>Present</button>
        ${
          !isReviewer
            ? `<button type="button" class="dm-ui-btn dm-ui-btn--sm" data-edit>Edit</button>`
            : ""
        }
        ${
          canDelete
            ? `<button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--danger" data-delete title="Delete deck">Delete</button>`
            : ""
        }
      </div>
    `;

    body.querySelector("[data-open]")?.addEventListener("click", () => {
      this.opts.onNavigate(this.deckRoute(deck, false));
    });
    body.querySelector("[data-present]")?.addEventListener("click", () => {
      this.opts.onNavigate(this.deckRoute(deck, false));
    });
    body.querySelector("[data-edit]")?.addEventListener("click", () => {
      this.opts.onNavigate(this.deckRoute(deck, true));
    });
    body.querySelector("[data-delete]")?.addEventListener("click", () => {
      this.openDeleteModal(deck);
    });

    card.appendChild(preview);
    card.appendChild(body);
    return card;
  }

  private closeModal(): void {
    if (this.modalEl) {
      this.modalEl.remove();
      this.modalEl = null;
    }
  }

  private openNewDeckModal(): void {
    this.closeModal();
    const backdrop = document.createElement("div");
    backdrop.className = "dm-ui-modal-backdrop";

    const themeOptions =
      this.themes.length > 0
        ? this.themes
            .map(
              (t) =>
                `<option value="${escapeHtml(t.name)}">${escapeHtml(t.label)} (${t.colorScheme})</option>`,
            )
            .join("")
        : `<option value="midnight-navy">Midnight Navy (dark)</option>`;

    backdrop.innerHTML = `
      <div class="dm-ui-modal">
        <div class="dm-ui-modal-header">
          <h3 class="dm-ui-modal-title">Create New Deck</h3>
          <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--ghost" data-close>✕</button>
        </div>
        <form class="dm-ui-modal-body" data-form>
          <div class="dm-ui-field">
            <label class="dm-ui-label">Title</label>
            <input class="dm-ui-input" name="title" type="text" placeholder="Q4 Engineering Review" required />
          </div>
          <div class="dm-ui-field">
            <label class="dm-ui-label">URL Slug</label>
            <input class="dm-ui-input dm-ui-mono" name="slug" type="text" placeholder="q4-engineering-review" pattern="[a-z0-9][a-z0-9-]{0,62}" required />
          </div>
          <div class="dm-ui-field">
            <label class="dm-ui-label">Subtitle (Optional)</label>
            <input class="dm-ui-input" name="subtitle" type="text" placeholder="Architecture, performance, and roadmap" />
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
            <div class="dm-ui-field">
              <label class="dm-ui-label">Theme</label>
              <select class="dm-ui-select" name="theme">${themeOptions}</select>
            </div>
            <div class="dm-ui-field">
              <label class="dm-ui-label">Visibility</label>
              <select class="dm-ui-select" name="visibility">
                <option value="private">Private</option>
                <option value="unlisted">Unlisted (Token link)</option>
                <option value="public">Public</option>
              </select>
            </div>
          </div>
          <div class="dm-ui-field" style="margin-bottom:0">
            <label class="dm-ui-checkbox-row">
              <input type="checkbox" name="starterSlides" checked />
              <span>Populate with starter slides</span>
            </label>
          </div>
          <div class="dm-ui-error-banner" style="display:none;margin-top:12px" data-err></div>
        </form>
        <div class="dm-ui-modal-footer">
          <button type="button" class="dm-ui-btn dm-ui-btn--sm" data-close>Cancel</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--primary" data-submit>Create Deck</button>
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);
    this.modalEl = backdrop;

    const form = backdrop.querySelector("[data-form]") as HTMLFormElement;
    const titleInput = form.elements.namedItem("title") as HTMLInputElement;
    const slugInput = form.elements.namedItem("slug") as HTMLInputElement;
    const errEl = backdrop.querySelector("[data-err]") as HTMLElement;
    const submitBtn = backdrop.querySelector("[data-submit]") as HTMLButtonElement;

    let slugManual = false;
    titleInput.addEventListener("input", () => {
      if (!slugManual) {
        slugInput.value = slugify(titleInput.value);
      }
    });
    slugInput.addEventListener("input", () => {
      slugManual = slugInput.value.trim().length > 0;
    });
    titleInput.focus();

    backdrop.querySelectorAll("[data-close]").forEach((btn) =>
      btn.addEventListener("click", () => this.closeModal()),
    );

    const submit = async () => {
      const title = titleInput.value.trim();
      const slug = slugInput.value.trim() || slugify(title);
      if (!title) {
        titleInput.focus();
        return;
      }

      errEl.style.display = "none";
      submitBtn.disabled = true;
      submitBtn.textContent = "Creating...";

      try {
        const manifest = await createDeck({
          title,
          slug,
          subtitle: (form.elements.namedItem("subtitle") as HTMLInputElement).value.trim(),
          theme: (form.elements.namedItem("theme") as HTMLSelectElement).value,
          visibility: (form.elements.namedItem("visibility") as HTMLSelectElement)
            .value as DeckVisibility,
          starterSlides: (form.elements.namedItem("starterSlides") as HTMLInputElement).checked,
        });
        this.closeModal();
        this.opts.onNotify(`Created "${manifest.title}"`, "success");
        const tokenQ =
          manifest.visibility === "unlisted" && manifest.shareToken
            ? `&token=${encodeURIComponent(manifest.shareToken)}`
            : "";
        this.opts.onNavigate(`/${encodeURIComponent(manifest.slug)}?edit=1${tokenQ}`);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          const ok = await this.opts.onOpenLogin();
          if (ok) {
            void submit();
            return;
          }
        }
        errEl.textContent = err instanceof Error ? err.message : "Failed to create deck";
        errEl.style.display = "block";
        submitBtn.disabled = false;
        submitBtn.textContent = "Create Deck";
      }
    };

    submitBtn.addEventListener("click", () => void submit());
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      void submit();
    });
  }

  private openDeleteModal(deck: DeckSummary): void {
    this.closeModal();
    const backdrop = document.createElement("div");
    backdrop.className = "dm-ui-modal-backdrop";
    backdrop.innerHTML = `
      <div class="dm-ui-modal" style="width:min(430px,100%)">
        <div class="dm-ui-modal-header">
          <h3 class="dm-ui-modal-title">Delete Deck</h3>
          <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--ghost" data-close>✕</button>
        </div>
        <div class="dm-ui-modal-body">
          <p class="dm-ui-hint" style="margin:0;color:var(--dm-ui-text-secondary);font-size:13.5px">
            Permanently delete <b>${escapeHtml(deck.title)}</b> (<code class="dm-ui-mono">/${escapeHtml(deck.slug)}</code>) and all of its slides, assets, and review comments?
          </p>
          <div class="dm-ui-error-banner" style="display:none;margin-top:12px" data-err></div>
        </div>
        <div class="dm-ui-modal-footer">
          <button type="button" class="dm-ui-btn dm-ui-btn--sm" data-close>Cancel</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--danger" data-confirm>Delete Deck</button>
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);
    this.modalEl = backdrop;
    const errEl = backdrop.querySelector("[data-err]") as HTMLElement;
    const confirmBtn = backdrop.querySelector("[data-confirm]") as HTMLButtonElement;

    backdrop.querySelectorAll("[data-close]").forEach((btn) =>
      btn.addEventListener("click", () => this.closeModal()),
    );

    const runDelete = async () => {
      confirmBtn.disabled = true;
      confirmBtn.textContent = "Deleting...";
      errEl.style.display = "none";

      try {
        await deleteDeck(deck.slug);
        this.closeModal();
        this.opts.onNotify(`Deleted "${deck.title}"`, "info");
        await this.refresh();
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          const ok = await this.opts.onOpenLogin();
          if (ok) {
            void runDelete();
            return;
          }
        }
        errEl.textContent = err instanceof Error ? err.message : "Failed to delete deck";
        errEl.style.display = "block";
        confirmBtn.disabled = false;
        confirmBtn.textContent = "Delete Deck";
      }
    };

    confirmBtn.addEventListener("click", () => void runDelete());
  }
}
