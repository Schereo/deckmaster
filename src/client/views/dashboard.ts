import type { DeckSummary, DeckVisibility, ThemeManifest } from "../../shared/schema.js";
import { escapeHtml, slugify } from "../../shared/utils.js";
import {
  ApiError,
  AuthStatus,
  buildSlideMarkup,
  createDeck,
  deleteDeck,
  duplicateDeck,
  formatRelativeTime,
  isTextInputTarget,
  listDecks,
  listThemes,
  logout,
  updateDeck,
} from "../api.js";
import { createStandaloneFrame, type SlideFrame } from "../slide-frame.js";
import { bindThemeToggleButton } from "../ui-theme.js";
import { brandMark, icon, type IconName } from "../ui/icons.js";
import { toggleMenu, type MenuItem } from "../ui/menu.js";
import { enhanceModal } from "../ui/modal.js";
import { createTagInput } from "../ui/tag-input.js";

export interface DashboardViewOptions {
  getAuthStatus: (forceRefresh?: boolean) => Promise<AuthStatus>;
  onOpenLogin: () => Promise<boolean>;
  onNavigate: (path: string) => void;
  onNotify: (msg: string, kind?: "info" | "success" | "error") => void;
}

const VISIBILITY_LABELS: Record<DeckVisibility, string> = {
  public: "Public",
  unlisted: "Unlisted",
  private: "Private",
};

const CLOSE_BUTTON = `<button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--icon dm-ui-btn--ghost" aria-label="Close" data-close>${icon("x")}</button>`;

/** Filter value for decks that carry no tag at all. */
const UNTAGGED = "\u0000untagged";

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function emptyState(params: {
  icon: IconName;
  title: string;
  text: string;
  actions?: string;
}): string {
  return `
    <div class="dm-ui-empty">
      <div class="dm-ui-empty-icon">${icon(params.icon, 20)}</div>
      <h2 class="dm-ui-empty-title">${params.title}</h2>
      <p class="dm-ui-empty-text">${params.text}</p>
      ${params.actions ? `<div class="dm-ui-empty-actions">${params.actions}</div>` : ""}
    </div>
  `;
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
  /** Lowercased tag the list is filtered by, UNTAGGED, or null for all decks. */
  private activeTag: string | null = null;
  private loading = true;
  private loadError: string | null = null;
  private destroyed = false;
  /** Cards rise in once per load, not on every search keystroke. */
  private animateNextGrid = false;

  private resizeObserver: ResizeObserver;
  private gridEl!: HTMLElement;
  /** The card grid and its cards, kept between filter changes. */
  private gridListEl: HTMLElement | null = null;
  private gridDecks: DeckSummary[] | null = null;
  private cards = new Map<string, HTMLElement>();
  private newTileEl: HTMLElement | null = null;
  private noMatchEl: HTMLElement | null = null;
  private tagBarEl!: HTMLElement;
  private navActionsEl!: HTMLElement;
  private searchInputEl!: HTMLInputElement;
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
    document.title = "DeckMaster";
    const tagParam = new URLSearchParams(window.location.search).get("tag");
    this.activeTag = tagParam ? tagParam.toLowerCase() : null;
    this.buildShell();
    this.renderNavActions();
    window.addEventListener("keydown", this.handleKeyDown);
    void this.refresh();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    window.removeEventListener("keydown", this.handleKeyDown);
    this.unsubThemeToggle?.();
    this.unsubThemeToggle = null;
    this.resizeObserver.disconnect();
    this.closeModal();
    this.mountEl.innerHTML = "";
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
    if (this.modalEl || isTextInputTarget(e.target)) return;
    e.preventDefault();
    this.searchInputEl.focus();
    this.searchInputEl.select();
  };

  private buildShell(): void {
    this.mountEl.innerHTML = `
      <div class="dm-ui-shell">
        <a class="dm-ui-skip" href="#dm-ui-main">Skip to decks</a>
        <header class="dm-ui-navbar">
          <a class="dm-ui-brand" href="/" data-nav-home>
            ${brandMark(22)}
            <span>DeckMaster</span>
          </a>

          <div class="dm-ui-search-wrap" role="search">
            ${icon("search", 15)}
            <input class="dm-ui-input dm-ui-search" type="search" placeholder="Search decks" aria-label="Search decks" autocomplete="off" spellcheck="false" data-search />
            <kbd class="dm-ui-kbd" aria-hidden="true">/</kbd>
          </div>

          <div class="dm-ui-nav-actions" data-nav-actions></div>
        </header>

        <main class="dm-ui-container" id="dm-ui-main">
          <div class="dm-ui-page-head">
            <h1 class="dm-ui-page-title">Presentations</h1>
            <p class="dm-ui-page-sub" aria-live="polite" data-deck-count></p>
          </div>
          <div class="dm-ui-tagbar" role="group" aria-label="Filter by tag" hidden data-tag-bar></div>
          <div data-grid-container></div>
        </main>
      </div>
    `;

    this.navActionsEl = this.mountEl.querySelector("[data-nav-actions]") as HTMLElement;
    this.gridEl = this.mountEl.querySelector("[data-grid-container]") as HTMLElement;
    this.tagBarEl = this.mountEl.querySelector("[data-tag-bar]") as HTMLElement;
    this.searchInputEl = this.mountEl.querySelector("[data-search]") as HTMLInputElement;

    this.mountEl.querySelector("[data-nav-home]")?.addEventListener("click", (e) => {
      e.preventDefault();
      this.activeTag = null;
      this.syncTagToUrl();
      this.clearSearch();
    });

    this.searchInputEl.addEventListener("input", () => {
      this.searchQuery = this.searchInputEl.value.trim().toLowerCase();
      this.renderGrid();
    });
    this.searchInputEl.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (this.searchInputEl.value) this.clearSearch();
      else this.searchInputEl.blur();
    });
  }

  /** Tags in use, keyed by lowercase name, with the spelling to display and a deck count. */
  private tagIndex(): Map<string, { label: string; count: number }> {
    const index = new Map<string, { label: string; count: number }>();
    for (const deck of this.decks) {
      for (const tag of deck.tags ?? []) {
        const key = tag.toLowerCase();
        const entry = index.get(key);
        if (entry) entry.count += 1;
        else index.set(key, { label: tag, count: 1 });
      }
    }
    return index;
  }

  private allTagLabels(): string[] {
    return Array.from(this.tagIndex().values())
      .map((t) => t.label)
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  }

  private setActiveTag(tag: string | null): void {
    this.activeTag = tag;
    this.syncTagToUrl();
    this.renderGrid();
  }

  /** Keeps the filter in the address bar, so a filtered list can be bookmarked. */
  private syncTagToUrl(): void {
    const url = new URL(window.location.href);
    const label =
      this.activeTag === null
        ? null
        : this.activeTag === UNTAGGED
          ? null
          : (this.tagIndex().get(this.activeTag)?.label ?? this.activeTag);
    if (label) url.searchParams.set("tag", label);
    else url.searchParams.delete("tag");
    history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }

  private renderTagBar(): void {
    const index = this.tagIndex();
    const untaggedCount = this.decks.filter((d) => (d.tags ?? []).length === 0).length;

    // A filter that no longer matches any deck (tag removed or renamed) resets.
    if (this.activeTag !== null) {
      const stillValid =
        this.activeTag === UNTAGGED ? untaggedCount > 0 && index.size > 0 : index.has(this.activeTag);
      if (!stillValid && !this.loading && !this.loadError) {
        this.activeTag = null;
        this.syncTagToUrl();
      }
    }

    if (index.size === 0 || this.loading || this.loadError) {
      this.tagBarEl.hidden = true;
      this.tagBarEl.innerHTML = "";
      return;
    }

    const chip = (value: string | null, label: string, count: number): string => {
      const active = this.activeTag === value;
      return `<button type="button" class="dm-ui-chip${active ? " is-active" : ""}" aria-pressed="${active}" data-tag="${escapeHtml(
        value ?? "",
      )}"${value === null ? " data-tag-all" : ""}>${escapeHtml(label)}<span>${count}</span></button>`;
    };

    const tags = Array.from(index.entries()).sort((a, b) =>
      a[1].label.localeCompare(b[1].label, undefined, { sensitivity: "base" }),
    );
    this.tagBarEl.hidden = false;
    this.tagBarEl.innerHTML =
      chip(null, "All", this.decks.length) +
      tags.map(([key, t]) => chip(key, t.label, t.count)).join("") +
      (untaggedCount > 0 ? chip(UNTAGGED, "Untagged", untaggedCount) : "");

    this.tagBarEl.querySelectorAll<HTMLButtonElement>("[data-tag]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const value = btn.hasAttribute("data-tag-all") ? null : (btn.dataset.tag ?? null);
        // Clicking the active tag again clears the filter.
        this.setActiveTag(value !== null && value === this.activeTag ? null : value);
      });
    });
  }

  private clearSearch(): void {
    this.searchQuery = "";
    this.searchInputEl.value = "";
    this.renderGrid();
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
        this.animateNextGrid = true;
        this.renderNavActions();
        this.renderGrid();
      }
    }
  }

  private renderNavActions(): void {
    this.unsubThemeToggle?.();
    this.unsubThemeToggle = null;

    const signedIn = this.authStatus.authenticated && this.authStatus.authConfigured;
    const devMode = !this.authStatus.authConfigured && this.authStatus.allowInsecureDev;

    this.navActionsEl.innerHTML = `
      ${
        devMode
          ? `<span class="dm-ui-tag dm-ui-tag--warn" data-tip="No admin password set: anyone who can reach this server can edit" data-tip-pos="bottom" data-tip-align="end">Dev mode</span>`
          : ""
      }
      <button type="button" class="dm-ui-btn dm-ui-btn--icon dm-ui-btn--ghost" data-tip-pos="bottom" data-theme-toggle></button>
      ${
        devMode
          ? ""
          : `<button type="button" class="dm-ui-btn dm-ui-btn--ghost" data-auth-btn>${signedIn ? "Sign out" : "Sign in"}</button>`
      }
      <button type="button" class="dm-ui-btn dm-ui-btn--primary" data-new-deck>${icon("plus", 15)}New deck</button>
    `;

    const themeBtn = this.navActionsEl.querySelector("[data-theme-toggle]") as HTMLButtonElement | null;
    if (themeBtn) {
      this.unsubThemeToggle = bindThemeToggleButton(themeBtn);
    }

    this.navActionsEl.querySelector("[data-auth-btn]")?.addEventListener("click", async () => {
      if (signedIn) {
        try {
          await logout();
          this.opts.onNotify("Signed out", "info");
          await this.refresh();
        } catch (err) {
          this.opts.onNotify(err instanceof Error ? err.message : "Sign out failed", "error");
        }
      } else {
        const ok = await this.opts.onOpenLogin();
        if (ok) await this.refresh();
      }
    });

    this.navActionsEl.querySelector("[data-new-deck]")?.addEventListener("click", () => {
      void this.startNewDeck();
    });
  }

  private async startNewDeck(): Promise<void> {
    if (!(await this.ensureCanEdit())) return;
    this.openNewDeckModal();
  }

  /** Prompts for sign-in when editing needs it. Resolves false if the user backs out. */
  private async ensureCanEdit(): Promise<boolean> {
    const auth = await this.opts.getAuthStatus();
    if (auth.authenticated || !auth.authConfigured || auth.allowInsecureDev) return true;
    const ok = await this.opts.onOpenLogin();
    if (ok) await this.refresh();
    return ok;
  }

  private deckRoute(deck: DeckSummary, mode: "present" | "edit" | "all" = "present"): string {
    const params = new URLSearchParams();
    if (mode === "edit") params.set("edit", "1");
    if (deck.visibility === "unlisted" && deck.shareToken) {
      params.set("token", deck.shareToken);
    }
    const qs = [mode === "all" ? "all" : "", params.toString()].filter(Boolean).join("&");
    return `/${encodeURIComponent(deck.slug)}${qs ? `?${qs}` : ""}`;
  }

  /** Real links (middle-click, copy address) that still route in-app on a plain click. */
  private bindLink(link: HTMLAnchorElement, path: string): void {
    link.href = path;
    link.addEventListener("click", (e) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      this.opts.onNavigate(path);
    });
  }

  private renderGrid(): void {
    const countEl = this.mountEl.querySelector("[data-deck-count]") as HTMLElement;
    this.renderTagBar();

    if (this.loading) {
      countEl.textContent = "";
      this.dropGrid();
      this.gridEl.innerHTML = `
        <div class="dm-ui-deck-grid" aria-busy="true" aria-label="Loading decks">
          ${`<div><div class="dm-ui-skel-box"></div><div class="dm-ui-skel-line"></div><div class="dm-ui-skel-line"></div></div>`.repeat(3)}
        </div>
      `;
      return;
    }

    if (this.loadError) {
      countEl.textContent = "";
      this.dropGrid();
      this.gridEl.innerHTML = emptyState({
        icon: "alert",
        title: "Couldn’t load your decks",
        text: escapeHtml(this.loadError),
        actions: `<button type="button" class="dm-ui-btn" data-retry>Try again</button>`,
      });
      this.gridEl.querySelector("[data-retry]")?.addEventListener("click", () => {
        void this.refresh();
      });
      return;
    }

    const filtered = this.decks.filter((d) => {
      const tags = d.tags ?? [];
      if (this.activeTag === UNTAGGED) {
        if (tags.length > 0) return false;
      } else if (this.activeTag !== null && !tags.some((t) => t.toLowerCase() === this.activeTag)) {
        return false;
      }
      if (!this.searchQuery) return true;
      const haystack =
        `${d.title} ${d.subtitle} ${d.slug} ${d.theme} ${d.author} ${tags.join(" ")}`.toLowerCase();
      return haystack.includes(this.searchQuery);
    });

    countEl.textContent =
      this.decks.length === 0
        ? ""
        : filtered.length === this.decks.length
          ? plural(this.decks.length, "deck")
          : `${filtered.length} of ${plural(this.decks.length, "deck")}`;

    if (this.decks.length === 0) {
      this.dropGrid();
      this.gridEl.innerHTML = emptyState({
        icon: "stack",
        title: "No decks yet",
        text: "Start one here, or let an agent build it for you over MCP or the CLI. Every deck is a 1920×1080 HTML canvas.",
        actions: `<button type="button" class="dm-ui-btn dm-ui-btn--primary" data-empty-new>${icon("plus", 15)}New deck</button>`,
      });
      this.gridEl.querySelector("[data-empty-new]")?.addEventListener("click", () => {
        void this.startNewDeck();
      });
      return;
    }

    // Filtering shows and hides cards that stay in place. Each preview is its
    // own frame, and rebuilding them on every keystroke would reload them all.
    const grid = this.ensureGrid();
    const visible = new Set(filtered.map((d) => d.slug));
    for (const [slug, card] of this.cards) {
      card.hidden = !visible.has(slug);
    }
    if (this.newTileEl) this.newTileEl.hidden = Boolean(this.searchQuery);
    grid.hidden = filtered.length === 0;

    this.noMatchEl?.remove();
    this.noMatchEl = null;
    if (filtered.length === 0) {
      const holder = document.createElement("div");
      holder.innerHTML = emptyState({
        icon: "search",
        title: `Nothing matches “${escapeHtml(this.searchInputEl.value.trim())}”`,
        text:
          this.activeTag !== null
            ? "The search only looked inside the selected tag."
            : "Search looks at titles, subtitles, slugs, themes, authors and tags.",
        actions: `
          <button type="button" class="dm-ui-btn" data-clear-search>Clear search</button>
          ${this.activeTag !== null ? `<button type="button" class="dm-ui-btn" data-clear-tag>Search all decks</button>` : ""}
        `,
      });
      holder.querySelector("[data-clear-search]")?.addEventListener("click", () => {
        this.clearSearch();
        this.searchInputEl.focus();
      });
      holder.querySelector("[data-clear-tag]")?.addEventListener("click", () => {
        this.setActiveTag(null);
      });
      this.gridEl.appendChild(holder);
      this.noMatchEl = holder;
    }
  }

  private dropGrid(): void {
    this.resizeObserver.disconnect();
    this.cards.clear();
    this.gridListEl = null;
    this.newTileEl = null;
    this.noMatchEl = null;
    this.gridDecks = null;
  }

  /** Builds the card grid once per loaded deck list and reuses it afterwards. */
  private ensureGrid(): HTMLElement {
    if (this.gridListEl && this.gridDecks === this.decks && this.gridListEl.isConnected) {
      return this.gridListEl;
    }
    this.dropGrid();

    const grid = document.createElement("div");
    grid.className = "dm-ui-deck-grid";
    if (this.animateNextGrid) grid.classList.add("is-entering");
    this.animateNextGrid = false;

    const frames: SlideFrame[] = [];
    this.decks.forEach((deck, idx) => {
      const card = this.createDeckCard(deck, frames);
      card.style.setProperty("--dm-ui-i", String(Math.min(idx, 10)));
      grid.appendChild(card);
      this.cards.set(deck.slug, card);
    });

    const tile = document.createElement("button");
    tile.type = "button";
    tile.className = "dm-ui-new-tile";
    tile.style.setProperty("--dm-ui-i", String(Math.min(this.decks.length, 11)));
    tile.innerHTML = `<span class="dm-ui-new-tile-icon">${icon("plus", 16)}</span><span>New deck</span>`;
    tile.addEventListener("click", () => {
      void this.startNewDeck();
    });
    grid.appendChild(tile);

    this.gridEl.innerHTML = "";
    this.gridEl.appendChild(grid);
    frames.forEach((frame) => frame.ensureWritten());

    this.gridListEl = grid;
    this.newTileEl = tile;
    this.gridDecks = this.decks;
    return grid;
  }

  private createDeckCard(deck: DeckSummary, frames: SlideFrame[]): HTMLElement {
    const card = document.createElement("article");
    card.className = "dm-ui-deck-card";

    const preview = document.createElement("a");
    preview.className = "dm-ui-card-preview";
    preview.setAttribute("aria-label", `Present ${deck.title}`);
    this.bindLink(preview, this.deckRoute(deck));

    if (deck.firstSlideHtml) {
      // The first slide, rendered like every slide: in a frame that cannot run
      // scripts and whose CSS cannot reach this page.
      const stage = document.createElement("div");
      stage.className = "dm-ui-card-preview-stage";
      const frame = createStandaloneFrame({
        markup: buildSlideMarkup(
          { id: "preview", file: "preview.html", title: deck.title, notes: "", hidden: false, html: deck.firstSlideHtml },
          0,
          1,
          { slug: deck.slug, brand: deck.brand, sections: {}, demoBaseUrl: "" },
          deck.shareToken,
        ),
        styles: {
          themeCss: deck.themeCss || "",
          tokens: deck.tokens || {},
          deckCss: deck.deckCss || "",
        },
        title: `First slide of ${deck.title}`,
      });
      frames.push(frame);
      stage.appendChild(frame.el);
      preview.appendChild(stage);
      this.resizeObserver.observe(preview);
    } else {
      const empty = document.createElement("div");
      empty.className = "dm-ui-card-preview-empty";
      empty.textContent = "No slides yet";
      preview.appendChild(empty);
    }

    const play = document.createElement("span");
    play.className = "dm-ui-card-play";
    play.setAttribute("aria-hidden", "true");
    play.innerHTML = `${icon("play", 13)}Present`;
    preview.appendChild(play);

    const body = document.createElement("div");
    body.className = "dm-ui-card-body";
    this.renderCardBody(body, deck);

    card.appendChild(preview);
    card.appendChild(body);
    return card;
  }

  /** Fills in a card's text and actions. Called again when a deck's tags change. */
  private renderCardBody(body: HTMLElement, deck: DeckSummary): void {
    // Signed-in admins get every action. Invited collaborators see their role;
    // reviewers cannot edit, and only admins may duplicate or delete.
    const role = deck.accessRole;
    const canEdit = role !== "reviewer";
    const canManage = !role || role === "admin";
    const roleLabel = role === "editor" ? "Editor access" : role === "reviewer" ? "Reviewer access" : "";

    body.innerHTML = `
      <div class="dm-ui-card-main">
        <h2 class="dm-ui-card-title"><a data-open title="${escapeHtml(deck.title)}">${escapeHtml(deck.title)}</a></h2>
        ${deck.subtitle ? `<p class="dm-ui-card-subtitle">${escapeHtml(deck.subtitle)}</p>` : ""}
        <p class="dm-ui-card-meta">
          <span class="dm-ui-vis dm-ui-vis--${escapeHtml(deck.visibility)}"><i></i>${escapeHtml(VISIBILITY_LABELS[deck.visibility] ?? deck.visibility)}</span>
          ${roleLabel ? `<span class="dm-ui-role">${roleLabel}</span>` : ""}
          <span>${plural(deck.slideCount, "slide")}</span>
          ${deck.openCommentCount > 0 ? `<span class="is-open">${plural(deck.openCommentCount, "comment")}</span>` : ""}
          <span>${escapeHtml(formatRelativeTime(deck.updatedAt))}</span>
        </p>
        ${
          (deck.tags ?? []).length > 0
            ? `<p class="dm-ui-card-tags">${(deck.tags ?? [])
                .map(
                  (tag) =>
                    `<button type="button" class="dm-ui-card-tag" title="Show only ${escapeHtml(tag)}" data-card-tag="${escapeHtml(tag)}">${escapeHtml(tag)}</button>`,
                )
                .join("")}</p>`
            : ""
        }
      </div>
      <div class="dm-ui-card-actions">
        ${
          canEdit
            ? `<a class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--icon dm-ui-btn--ghost" aria-label="Edit ${escapeHtml(deck.title)}" data-tip="Edit" data-edit>${icon("pencil")}</a>`
            : ""
        }
        <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--icon dm-ui-btn--ghost" aria-label="More actions for ${escapeHtml(deck.title)}" data-more>${icon("dots")}</button>
      </div>
    `;

    this.bindLink(body.querySelector("[data-open]") as HTMLAnchorElement, this.deckRoute(deck));
    const editLink = body.querySelector<HTMLAnchorElement>("[data-edit]");
    if (editLink) this.bindLink(editLink, this.deckRoute(deck, "edit"));

    body.querySelectorAll<HTMLButtonElement>("[data-card-tag]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.setActiveTag((btn.dataset.cardTag ?? "").toLowerCase());
      });
    });

    const moreBtn = body.querySelector("[data-more]") as HTMLButtonElement;
    moreBtn.addEventListener("click", () => {
      const items: MenuItem[] = [
        { label: "Present", icon: "play", onSelect: () => this.opts.onNavigate(this.deckRoute(deck)) },
      ];
      if (canEdit) {
        items.push({
          label: "Edit",
          icon: "pencil",
          onSelect: () => this.opts.onNavigate(this.deckRoute(deck, "edit")),
        });
      }
      items.push(
        { label: "All slides", icon: "stack", onSelect: () => this.opts.onNavigate(this.deckRoute(deck, "all")) },
        { separator: true },
        { label: "Copy link", icon: "link", onSelect: () => void this.copyDeckLink(deck) },
      );
      if (canManage) {
        items.push(
          { label: "Edit tags…", icon: "tag", onSelect: () => void this.startEditTags(deck) },
          { label: "Duplicate…", icon: "copy", onSelect: () => void this.startDuplicate(deck) },
          { separator: true },
          { label: "Delete…", icon: "trash", danger: true, onSelect: () => void this.startDelete(deck) },
        );
      }
      toggleMenu(
        moreBtn,
        items,
        { align: "end" },
      );
    });
  }

  private async copyDeckLink(deck: DeckSummary): Promise<void> {
    try {
      await navigator.clipboard.writeText(new URL(this.deckRoute(deck), window.location.origin).href);
      this.opts.onNotify(
        deck.visibility === "private" ? "Link copied. Viewers need to sign in." : "Link copied",
        "success",
      );
    } catch {
      this.opts.onNotify("Couldn’t copy the link", "error");
    }
  }

  private async startDuplicate(deck: DeckSummary): Promise<void> {
    if (!(await this.ensureCanEdit())) return;
    this.openDuplicateModal(deck);
  }

  private async startEditTags(deck: DeckSummary): Promise<void> {
    if (!(await this.ensureCanEdit())) return;
    this.openTagsModal(deck);
  }

  private async startDelete(deck: DeckSummary): Promise<void> {
    if (!(await this.ensureCanEdit())) return;
    this.openDeleteModal(deck);
  }

  private closeModal(): void {
    if (this.modalEl) {
      this.modalEl.remove();
      this.modalEl = null;
    }
  }

  private mountModal(html: string): HTMLElement {
    this.closeModal();
    const backdrop = document.createElement("div");
    backdrop.className = "dm-ui-modal-backdrop";
    backdrop.innerHTML = html;
    document.body.appendChild(backdrop);
    this.modalEl = backdrop;
    enhanceModal(backdrop, () => this.closeModal());
    return backdrop;
  }

  /** Keeps a slug field in step with a title field until the user edits the slug. */
  private linkSlugToTitle(titleInput: HTMLInputElement, slugInput: HTMLInputElement): void {
    let slugManual = false;
    titleInput.addEventListener("input", () => {
      if (!slugManual) slugInput.value = titleInput.value.trim() ? slugify(titleInput.value) : "";
    });
    slugInput.addEventListener("input", () => {
      slugManual = slugInput.value.trim().length > 0;
    });
  }

  private openNewDeckModal(): void {
    const themeOptions =
      this.themes.length > 0
        ? this.themes
            .map(
              (t) =>
                `<option value="${escapeHtml(t.name)}">${escapeHtml(t.label)} · ${escapeHtml(t.colorScheme)}</option>`,
            )
            .join("")
        : `<option value="midnight-navy">Midnight Navy · dark</option>`;

    const backdrop = this.mountModal(`
      <div class="dm-ui-modal">
        <div class="dm-ui-modal-header">
          <h3 class="dm-ui-modal-title">New deck</h3>
          ${CLOSE_BUTTON}
        </div>
        <form class="dm-ui-modal-body" data-form novalidate>
          <div class="dm-ui-field">
            <label class="dm-ui-label" for="dm-ui-new-title">Title</label>
            <input class="dm-ui-input" id="dm-ui-new-title" name="title" type="text" placeholder="Q4 engineering review" maxlength="200" required />
          </div>
          <div class="dm-ui-field">
            <label class="dm-ui-label" for="dm-ui-new-slug">URL slug</label>
            <input class="dm-ui-input dm-ui-mono" id="dm-ui-new-slug" name="slug" type="text" placeholder="q4-engineering-review" autocomplete="off" spellcheck="false" />
          </div>
          <div class="dm-ui-field">
            <label class="dm-ui-label" for="dm-ui-new-subtitle">Subtitle <span class="dm-ui-label-opt">Optional</span></label>
            <input class="dm-ui-input" id="dm-ui-new-subtitle" name="subtitle" type="text" placeholder="Architecture, performance and roadmap" maxlength="500" />
          </div>
          <div class="dm-ui-field-row">
            <div class="dm-ui-field">
              <label class="dm-ui-label" for="dm-ui-new-theme">Theme</label>
              <select class="dm-ui-select" id="dm-ui-new-theme" name="theme">${themeOptions}</select>
            </div>
            <div class="dm-ui-field">
              <label class="dm-ui-label" for="dm-ui-new-visibility">Visibility</label>
              <select class="dm-ui-select" id="dm-ui-new-visibility" name="visibility">
                <option value="private">Private</option>
                <option value="unlisted">Unlisted · link with token</option>
                <option value="public">Public</option>
              </select>
            </div>
          </div>
          <div class="dm-ui-field">
            <label class="dm-ui-label" for="dm-ui-new-tags">Tags <span class="dm-ui-label-opt">Optional</span></label>
            <div data-tags-slot></div>
          </div>
          <label class="dm-ui-checkbox-row">
            <input type="checkbox" name="starterSlides" checked />
            <span>Add starter slides</span>
          </label>
          <div class="dm-ui-error-banner dm-ui-banner-gap" role="alert" hidden data-err></div>
        </form>
        <div class="dm-ui-modal-footer">
          <button type="button" class="dm-ui-btn" data-close>Cancel</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--primary" data-submit>Create deck</button>
        </div>
      </div>
    `);

    const form = backdrop.querySelector("[data-form]") as HTMLFormElement;
    const titleInput = form.elements.namedItem("title") as HTMLInputElement;
    const slugInput = form.elements.namedItem("slug") as HTMLInputElement;
    const errEl = backdrop.querySelector("[data-err]") as HTMLElement;
    const submitBtn = backdrop.querySelector("[data-submit]") as HTMLButtonElement;

    // A deck created while a tag is selected starts out filed under that tag.
    const activeLabel =
      this.activeTag !== null && this.activeTag !== UNTAGGED
        ? this.tagIndex().get(this.activeTag)?.label
        : undefined;
    const tagInput = createTagInput({
      initial: activeLabel ? [activeLabel] : [],
      suggestions: this.allTagLabels(),
      inputId: "dm-ui-new-tags",
    });
    (backdrop.querySelector("[data-tags-slot]") as HTMLElement).replaceWith(tagInput.el);

    this.linkSlugToTitle(titleInput, slugInput);
    titleInput.focus();

    const submit = async () => {
      const title = titleInput.value.trim();
      const slug = slugInput.value.trim() || slugify(title);
      if (!title) {
        titleInput.focus();
        return;
      }

      errEl.hidden = true;
      submitBtn.disabled = true;
      submitBtn.textContent = "Creating…";

      try {
        const manifest = await createDeck({
          title,
          slug,
          subtitle: (form.elements.namedItem("subtitle") as HTMLInputElement).value.trim(),
          theme: (form.elements.namedItem("theme") as HTMLSelectElement).value,
          visibility: (form.elements.namedItem("visibility") as HTMLSelectElement)
            .value as DeckVisibility,
          tags: tagInput.getTags(),
          starterSlides: (form.elements.namedItem("starterSlides") as HTMLInputElement).checked,
        });
        this.closeModal();
        this.opts.onNotify(`Created “${manifest.title}”`, "success");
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
        errEl.hidden = false;
        submitBtn.disabled = false;
        submitBtn.textContent = "Create deck";
      }
    };

    submitBtn.addEventListener("click", () => void submit());
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      void submit();
    });
  }

  private openDuplicateModal(deck: DeckSummary): void {
    const suggestedTitle = `${deck.title} copy`.slice(0, 200);
    const taken = new Set(this.decks.map((d) => d.slug));
    let suggestedSlug = slugify(`${deck.slug}-copy`);
    for (let n = 2; taken.has(suggestedSlug) && n < 100; n++) {
      suggestedSlug = slugify(`${deck.slug.slice(0, 54)}-copy-${n}`);
    }

    const backdrop = this.mountModal(`
      <div class="dm-ui-modal dm-ui-modal--sm">
        <div class="dm-ui-modal-header">
          <h3 class="dm-ui-modal-title">Duplicate deck</h3>
          ${CLOSE_BUTTON}
        </div>
        <form class="dm-ui-modal-body" data-form novalidate>
          <p class="dm-ui-hint">Copies every slide, asset and theme setting of <b>${escapeHtml(deck.title)}</b>. The copy starts private and without review comments.</p>
          <div class="dm-ui-field">
            <label class="dm-ui-label" for="dm-ui-dup-title">Title</label>
            <input class="dm-ui-input" id="dm-ui-dup-title" name="title" type="text" value="${escapeHtml(suggestedTitle)}" maxlength="200" required />
          </div>
          <div class="dm-ui-field">
            <label class="dm-ui-label" for="dm-ui-dup-slug">URL slug</label>
            <input class="dm-ui-input dm-ui-mono" id="dm-ui-dup-slug" name="slug" type="text" value="${escapeHtml(suggestedSlug)}" autocomplete="off" spellcheck="false" required />
          </div>
          <div class="dm-ui-error-banner dm-ui-banner-gap" role="alert" hidden data-err></div>
        </form>
        <div class="dm-ui-modal-footer">
          <button type="button" class="dm-ui-btn" data-close>Cancel</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--primary" data-submit>Duplicate</button>
        </div>
      </div>
    `);

    const form = backdrop.querySelector("[data-form]") as HTMLFormElement;
    const titleInput = form.elements.namedItem("title") as HTMLInputElement;
    const slugInput = form.elements.namedItem("slug") as HTMLInputElement;
    const errEl = backdrop.querySelector("[data-err]") as HTMLElement;
    const submitBtn = backdrop.querySelector("[data-submit]") as HTMLButtonElement;

    titleInput.focus();
    titleInput.select();

    const submit = async () => {
      const title = titleInput.value.trim();
      const slug = slugInput.value.trim();
      if (!title) {
        titleInput.focus();
        return;
      }
      if (!slug) {
        slugInput.focus();
        return;
      }

      errEl.hidden = true;
      submitBtn.disabled = true;
      submitBtn.textContent = "Duplicating…";

      try {
        const copy = await duplicateDeck(deck.slug, { slug, title });
        this.closeModal();
        this.opts.onNotify(`Created “${copy.manifest.title}”`, "success");
        await this.refresh();
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          const ok = await this.opts.onOpenLogin();
          if (ok) {
            void submit();
            return;
          }
        }
        errEl.textContent = err instanceof Error ? err.message : "Failed to duplicate deck";
        errEl.hidden = false;
        submitBtn.disabled = false;
        submitBtn.textContent = "Duplicate";
      }
    };

    submitBtn.addEventListener("click", () => void submit());
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      void submit();
    });
  }

  private openTagsModal(deck: DeckSummary): void {
    const backdrop = this.mountModal(`
      <div class="dm-ui-modal dm-ui-modal--sm">
        <div class="dm-ui-modal-header">
          <h3 class="dm-ui-modal-title">Tags<span>${escapeHtml(deck.title)}</span></h3>
          ${CLOSE_BUTTON}
        </div>
        <form class="dm-ui-modal-body" data-form novalidate>
          <p class="dm-ui-hint">Tags group decks on this page, for example by client or project. Only signed-in admins see them.</p>
          <div class="dm-ui-field">
            <label class="dm-ui-label" for="dm-ui-edit-tags">Tags</label>
            <div data-tags-slot></div>
          </div>
          <div class="dm-ui-error-banner dm-ui-banner-gap" role="alert" hidden data-err></div>
        </form>
        <div class="dm-ui-modal-footer">
          <button type="button" class="dm-ui-btn" data-close>Cancel</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--primary" data-submit>Save tags</button>
        </div>
      </div>
    `);

    const form = backdrop.querySelector("[data-form]") as HTMLFormElement;
    const errEl = backdrop.querySelector("[data-err]") as HTMLElement;
    const submitBtn = backdrop.querySelector("[data-submit]") as HTMLButtonElement;
    const tagInput = createTagInput({
      initial: deck.tags ?? [],
      suggestions: this.allTagLabels(),
      inputId: "dm-ui-edit-tags",
    });
    (backdrop.querySelector("[data-tags-slot]") as HTMLElement).replaceWith(tagInput.el);
    tagInput.focus();

    const submit = async () => {
      errEl.hidden = true;
      submitBtn.disabled = true;
      submitBtn.textContent = "Saving…";

      try {
        const res = await updateDeck(deck.slug, { tags: tagInput.getTags() });
        deck.tags = res.manifest.tags;
        this.closeModal();
        this.opts.onNotify("Tags saved", "success");
        const body = this.cards.get(deck.slug)?.querySelector<HTMLElement>(".dm-ui-card-body");
        if (body) this.renderCardBody(body, deck);
        this.renderGrid();
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          const ok = await this.opts.onOpenLogin();
          if (ok) {
            void submit();
            return;
          }
        }
        errEl.textContent = err instanceof Error ? err.message : "Failed to save tags";
        errEl.hidden = false;
        submitBtn.disabled = false;
        submitBtn.textContent = "Save tags";
      }
    };

    submitBtn.addEventListener("click", () => void submit());
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      void submit();
    });
  }

  private openDeleteModal(deck: DeckSummary): void {
    const backdrop = this.mountModal(`
      <div class="dm-ui-modal dm-ui-modal--sm">
        <div class="dm-ui-modal-header">
          <h3 class="dm-ui-modal-title">Delete this deck?</h3>
          ${CLOSE_BUTTON}
        </div>
        <div class="dm-ui-modal-body">
          <p class="dm-ui-modal-text">
            <b>${escapeHtml(deck.title)}</b> (<span class="dm-ui-mono">/${escapeHtml(deck.slug)}</span>) will be removed with all of its slides, assets and review comments. This can’t be undone.
          </p>
          <div class="dm-ui-error-banner dm-ui-banner-gap" role="alert" hidden data-err></div>
        </div>
        <div class="dm-ui-modal-footer">
          <button type="button" class="dm-ui-btn" data-close>Cancel</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--danger" data-confirm>Delete deck</button>
        </div>
      </div>
    `);

    const errEl = backdrop.querySelector("[data-err]") as HTMLElement;
    const confirmBtn = backdrop.querySelector("[data-confirm]") as HTMLButtonElement;
    (backdrop.querySelector(".dm-ui-modal-footer [data-close]") as HTMLButtonElement).focus();

    const runDelete = async () => {
      confirmBtn.disabled = true;
      confirmBtn.textContent = "Deleting…";
      errEl.hidden = true;

      try {
        await deleteDeck(deck.slug);
        this.closeModal();
        this.opts.onNotify(`Deleted “${deck.title}”`, "info");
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
        errEl.hidden = false;
        confirmBtn.disabled = false;
        confirmBtn.textContent = "Delete deck";
      }
    };

    confirmBtn.addEventListener("click", () => void runDelete());
  }
}
