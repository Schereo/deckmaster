import type {
  DeckManifest,
  FullDeckPayload,
  InlineComment,
  PresenceUser,
  SlideWithHtml,
  ThemeManifest,
} from "../../shared/schema.js";
import { escapeHtml } from "../../shared/utils.js";
import {
  addSlide,
  ApiError,
  applyDeckStylesToDocument,
  createSlideElement,
  deleteSlide,
  getTheme,
  listThemes,
  normalizeSlideAssetUrls,
  reorderSlides,
  resolveSlideAssetUrls,
  updateDeck,
  updateSlide,
  uploadAsset,
} from "../api.js";
import { getInitials } from "../collab.js";
import { bindThemeToggleButton } from "../ui-theme.js";
import {
  CommentsOverlayController,
  renderCommentsInspectorPanel,
} from "./comments.js";

export interface SlideTemplateDef {
  id: string;
  name: string;
  description: string;
  defaultTitle: string;
  html: string;
}

export const SLIDE_TEMPLATES: SlideTemplateDef[] = [
  {
    id: "title",
    name: "Title",
    description: "Hero headline, subtitle, and pill metadata row.",
    defaultTitle: "Presentation Title",
    html: `<div class="content fill">
  <div class="kicker">Introducing</div>
  <h1 class="h1" style="font-size: 96px; max-width: 1380px;">Build Crisp Presentations at Code Speed</h1>
  <p class="sub">An editorial 1920×1080 canvas combining AI authoring, instant live editing, and native PowerPoint &amp; PDF exports.</p>
  <div style="display:flex;gap:14px;margin-top:46px;flex-wrap:wrap">
    <span class="chip">1920 × 1080 Canvas</span>
    <span class="chip">Live Interactive Chrome</span>
    <span class="chip">PDF &amp; PPTX Ready</span>
  </div>
</div>`,
  },
  {
    id: "two-col",
    name: "2-Column Comparison",
    description: "Side-by-side comparison cards for Before/After or Pros/Cons.",
    defaultTitle: "Before & After Comparison",
    html: `<div class="content">
  <div class="kicker">Comparison</div>
  <h2 class="h2">Why Teams Switch Workflows</h2>
  <div class="grid-2 fill" style="margin-top:36px">
    <div class="card">
      <span class="badge muted">Before · Legacy Deck Tools</span>
      <h3 style="font-size:36px;margin:22px 0 18px;font-weight:800">Manual Slide Formatting</h3>
      <ul style="font-size:25px;line-height:1.65;color:var(--dm-ink-2);padding-left:24px;margin:0">
        <li>Brittle drag-and-drop alignment on every edit</li>
        <li>Screenshots go stale between product builds</li>
        <li>No element-anchored feedback trail for AI revisions</li>
      </ul>
    </div>
    <div class="card" style="border-color:var(--dm-accent)">
      <span class="badge">After · DeckMaster</span>
      <h3 style="font-size:36px;margin:22px 0 18px;font-weight:800">Declarative HTML + Live Studio</h3>
      <ul style="font-size:25px;line-height:1.65;color:var(--dm-ink-2);padding-left:24px;margin:0">
        <li>Pixel-exact 1920×1080 responsive design tokens</li>
        <li>Direct inline text polish plus raw HTML control</li>
        <li>Export clean 16:9 PDF, standalone HTML, or PPTX</li>
      </ul>
    </div>
  </div>
</div>`,
  },
  {
    id: "three-card",
    name: "3-Card Grid",
    description: "Three equal pillars or capabilities with numbered tags.",
    defaultTitle: "Three Core Pillars",
    html: `<div class="content">
  <div class="kicker">Architecture</div>
  <h2 class="h2">Three Pillars of Modern Delivery</h2>
  <div class="grid-3 fill" style="margin-top:36px">
    <div class="card">
      <div class="mono" style="color:var(--dm-accent);font-size:24px;font-weight:700">01</div>
      <h3 style="font-size:34px;font-weight:800;margin:20px 0 12px">Structured Tokens</h3>
      <p class="lead" style="font-size:24px;margin:0">Consistent palette, radius, and typography tokens across every slide.</p>
    </div>
    <div class="card">
      <div class="mono" style="color:var(--dm-accent-2);font-size:24px;font-weight:700">02</div>
      <h3 style="font-size:34px;font-weight:800;margin:20px 0 12px">Anchored Review</h3>
      <p class="lead" style="font-size:24px;margin:0">Pin element-level feedback with computed styles for rapid iteration.</p>
    </div>
    <div class="card">
      <div class="mono" style="color:var(--dm-warn);font-size:24px;font-weight:700">03</div>
      <h3 style="font-size:34px;font-weight:800;margin:20px 0 12px">Universal Export</h3>
      <p class="lead" style="font-size:24px;margin:0">Deliver in browser, printable 16:9 PDF, standalone HTML, or PPTX.</p>
    </div>
  </div>
</div>`,
  },
  {
    id: "big-metrics",
    name: "Big Metrics",
    description: "Three high-impact stat cards with bold KPI figures.",
    defaultTitle: "Key Metrics",
    html: `<div class="content">
  <div class="kicker">Impact</div>
  <h2 class="h2">Measured Results at Scale</h2>
  <div class="grid-3 fill" style="margin-top:42px">
    <div class="card stat">
      <div class="v">99.4%</div>
      <div class="l">Layout Precision</div>
      <div class="s">Exact 1920×1080 aspect scaling across displays and PDF print.</div>
    </div>
    <div class="card stat">
      <div class="v" style="color:var(--dm-accent-2)">3.4×</div>
      <div class="l">Faster Iterations</div>
      <div class="s">Inline edits and AI comment prompts eliminate round-trip lag.</div>
    </div>
    <div class="card stat">
      <div class="v" style="color:var(--dm-warn)">18ms</div>
      <div class="l">Slide Transitions</div>
      <div class="s">Zero-bloat native DOM rendering with crisp hardware compositing.</div>
    </div>
  </div>
</div>`,
  },
  {
    id: "split-shot",
    name: "Split Screenshot",
    description: "Two-column narrative alongside a framed browser mockup.",
    defaultTitle: "Product Walkthrough",
    html: `<div class="content">
  <div class="duo">
    <div>
      <div class="kicker">Walkthrough</div>
      <h2 class="h2">Interactive Live Workspace</h2>
      <p class="sub" style="font-size:28px">Pair crisp narrative context on the left with high-resolution product captures inside a clean browser frame.</p>
      <div style="display:flex;gap:12px;margin-top:34px;flex-wrap:wrap">
        <span class="chip">Instant Preview</span>
        <span class="chip">Asset Upload Ready</span>
      </div>
    </div>
    <div class="shot">
      <div class="bar"><i></i><i></i><i></i><span>app.deckmaster.local/studio</span></div>
      <div style="padding:56px 42px;background:linear-gradient(135deg,#0f172a,#1e293b);color:#e2e8f0;min-height:420px;display:flex;flex-direction:column;justify-content:center;gap:18px">
        <div style="font-size:16px;letter-spacing:.14em;text-transform:uppercase;color:#38bdf8;font-weight:700">Screenshot Placeholder</div>
        <div style="font-size:34px;font-weight:800;line-height:1.2">Upload an image asset in the filmstrip to replace this frame</div>
        <div style="font-size:20px;color:#94a3b8">Use "Upload Image" on the left toolbar and click Insert into Slide.</div>
      </div>
    </div>
  </div>
</div>`,
  },
  {
    id: "callout",
    name: "Quote / Callout",
    description: "Editorial serif callout block with attribution.",
    defaultTitle: "Key Takeaway",
    html: `<div class="content fill">
  <div class="kicker">Perspective</div>
  <blockquote class="callout">
    “The best technical presentations treat visual clarity and live software proof as first-class engineering artifacts—not an afterthought.”
    <cite class="cite">Product &amp; Engineering Review · Q4 Briefing</cite>
  </blockquote>
  <p class="sub" style="margin-top:34px">Use callouts to anchor narrative turns between dense technical slides and live demonstrations.</p>
</div>`,
  },
  {
    id: "closing",
    name: "Closing",
    description: "Bold closing statement with command or next-step pill.",
    defaultTitle: "Thank You",
    html: `<div class="content">
  <div class="closing">
    <div class="kicker">Next Steps</div>
    <h2>Let’s Build.</h2>
    <p class="sub">Questions, live walkthroughs, or feedback — pin a comment directly on any slide.</p>
    <div class="run"><b>$</b><span>npx deckmaster serve --open</span></div>
  </div>
</div>`,
  },
];

const THEME_TOKEN_COLORS: Array<{ key: string; label: string; fallback: string }> = [
  { key: "--dm-bg", label: "Background", fallback: "#0B1830" },
  { key: "--dm-ink", label: "Primary Ink", fallback: "#FFFFFF" },
  { key: "--dm-accent", label: "Accent 1", fallback: "#7DD3FC" },
  { key: "--dm-accent-2", label: "Accent 2", fallback: "#E879F9" },
  { key: "--dm-warn", label: "Highlight / Warn", fallback: "#FCD34D" },
];

export interface EditorStudioOptions {
  deck: FullDeckPayload;
  token?: string;
  initialSlideIndex: number;
  commentsOverlay: CommentsOverlayController;
  pinMode: boolean;
  isAdmin?: boolean;
  presenceUsers?: PresenceUser[];
  collabSessionId?: string | null;
  collabConnected?: boolean;
  onActiveSlideChange?: (slideId: string | null) => void;
  onOpenInvite?: () => void;
  onPinModeToggle: () => void;
  onExitEdit: () => void;
  onDeckChanged: (deck: FullDeckPayload, activeIndex: number) => void;
  onExportPptx: () => Promise<void>;
  onExportPdf: () => void;
  onExportHtml: () => void;
  onNotify: (msg: string, kind?: "info" | "success" | "error") => void;
  onRequireAuth: () => Promise<boolean>;
}

type InspectorTab = "slide" | "theme" | "comments";
type SaveStatus = "saved" | "dirty" | "saving" | "error";

export class EditorStudio {
  private readonly opts: EditorStudioOptions;
  private deck: FullDeckPayload;
  private activeIndex: number;
  private themes: ThemeManifest[] = [];
  private currentThemeTokens: Record<string, string> = {};
  private draftTokens: Record<string, string> = {};
  private draftTheme = "";
  private draftDeckCss = "";
  private activeTab: InspectorTab = "slide";
  private filmstripCollapsed = false;
  private saveStatus: SaveStatus = "saved";
  private saveTimer: number | null = null;
  private activeEditableEl: HTMLElement | null = null;
  private hoveredEditableEl: HTMLElement | null = null;
  private commentFilter: "all" | "open" | "resolved" = "open";
  private showPins = true;
  private selectedCommentId: string | null = null;
  private draggedSlideId: string | null = null;

  private rootEl: HTMLDivElement;
  private filmstripEl!: HTMLElement;
  private filmstripListEl!: HTMLElement;
  private canvasWrapEl!: HTMLElement;
  private canvasFrameEl!: HTMLElement;
  private stageEl!: HTMLElement;
  private currentSlideEl: HTMLElement | null = null;
  private inspectorBodyEl!: HTMLElement;
  private saveStatusEl!: HTMLElement;
  private livePillEl!: HTMLElement;
  private topAvatarsEl!: HTMLElement;
  private collabBannerEl!: HTMLElement;
  private pinBtnEl!: HTMLButtonElement;
  private assetInputEl!: HTMLInputElement;
  private formatColorInputEl!: HTMLInputElement;
  private resizeObserver: ResizeObserver;
  private unsubThemeToggle: (() => void) | null = null;
  private presenceUsers: PresenceUser[] = [];
  private collabSessionId: string | null = null;
  private collabConnected = false;
  private conflictOpen = false;
  private destroyed = false;

  constructor(mountTarget: HTMLElement, opts: EditorStudioOptions) {
    this.opts = opts;
    this.deck = opts.deck;
    this.presenceUsers = opts.presenceUsers ?? [];
    this.collabSessionId = opts.collabSessionId ?? null;
    this.collabConnected = Boolean(opts.collabConnected);
    this.activeIndex = Math.max(
      0,
      Math.min(opts.deck.slides.length - 1, opts.initialSlideIndex),
    );
    this.draftTheme = opts.deck.manifest.theme;
    this.draftTokens = { ...(opts.deck.manifest.tokens || {}) };
    this.draftDeckCss = opts.deck.deckCss || "";
    this.currentThemeTokens = { ...(opts.deck.themeManifest?.tokens || {}) };

    this.rootEl = document.createElement("div");
    this.rootEl.className = "dm-ui-studio";
    this.buildShell();
    mountTarget.appendChild(this.rootEl);

    this.resizeObserver = new ResizeObserver(() => {
      this.fitCanvas();
      this.syncCommentsOverlay();
    });
    this.resizeObserver.observe(this.canvasWrapEl);

    window.addEventListener("keydown", this.handleKeyDown);
    void this.loadThemes();
    this.renderAll();
    this.setCollabConnected(this.collabConnected);
    this.renderPresenceUi();
  }

  setCollabConnected(connected: boolean): void {
    this.collabConnected = connected;
    if (!this.livePillEl) return;
    this.livePillEl.style.display = connected ? "inline-flex" : "none";
  }

  setPresenceUsers(users: PresenceUser[], selfSessionId?: string | null): void {
    this.presenceUsers = users;
    if (selfSessionId !== undefined) {
      this.collabSessionId = selfSessionId;
    }
    this.renderPresenceUi();
  }

  applyRemoteSlideUpdate(remoteSlide: SlideWithHtml, remoteManifest?: DeckManifest): void {
    if (this.destroyed) return;
    const idx = this.deck.slides.findIndex((s) => s.id === remoteSlide.id);
    if (idx < 0) return;

    const isActive = idx === this.activeIndex;
    if (isActive && this.saveStatus === "dirty") {
      if (remoteManifest) this.syncManifestSlides(remoteManifest);
      this.opts.onNotify(
        `Slide "${remoteSlide.title}" was updated remotely while you have unsaved edits. Save to compare revisions.`,
        "info",
      );
      return;
    }

    this.deck.slides[idx] = remoteSlide;
    this.syncManifestSlides(remoteManifest);
    this.renderFilmstrip();
    if (isActive) {
      this.renderActiveSlide();
      if (this.activeTab === "slide") {
        this.renderInspectorBody();
      }
      this.opts.onNotify(`Slide "${remoteSlide.title}" synced from collaborator`, "info");
    }
  }

  applyRemoteDeckState(nextDeck: FullDeckPayload): void {
    if (this.destroyed) return;
    const currentId = this.activeSlide?.id;
    const activeDirty = this.saveStatus === "dirty" && Boolean(currentId);
    const activeLocalHtml = activeDirty ? this.extractCleanSlideHtml() : null;

    this.deck = nextDeck;
    this.draftTheme = nextDeck.manifest.theme;
    this.draftTokens = { ...(nextDeck.manifest.tokens || {}) };
    this.draftDeckCss = nextDeck.deckCss || "";
    this.currentThemeTokens = { ...(nextDeck.themeManifest?.tokens || {}) };

    if (currentId) {
      const nextIdx = this.deck.slides.findIndex((s) => s.id === currentId);
      if (nextIdx >= 0) {
        this.activeIndex = nextIdx;
        if (activeDirty && activeLocalHtml !== null) {
          this.deck.slides[nextIdx] = {
            ...this.deck.slides[nextIdx],
            html: activeLocalHtml,
          };
          this.opts.onNotify(
            "Deck updated remotely while your current slide has unsaved edits.",
            "info",
          );
        }
      } else {
        this.activeIndex = Math.max(0, Math.min(this.activeIndex, this.deck.slides.length - 1));
        this.setSaveStatus("saved");
      }
    } else {
      this.activeIndex = 0;
    }

    this.renderAll();
    this.renderPresenceUi();
  }

  private getOtherPresenceUsers(): PresenceUser[] {
    return this.presenceUsers.filter(
      (u) => !this.collabSessionId || u.sessionId !== this.collabSessionId,
    );
  }

  private populateThumbPresence(container: HTMLElement, slideId: string): void {
    const others = this.getOtherPresenceUsers().filter((u) => u.slideId === slideId);
    if (others.length === 0) {
      container.innerHTML = "";
      return;
    }
    const visible = others.slice(0, 3);
    container.innerHTML =
      visible
        .map(
          (u) =>
            `<span class="dm-ui-avatar dm-ui-avatar--xs" style="background:${escapeHtml(
              u.color,
            )}" title="${escapeHtml(`${u.name} (${u.mode})`)}">${escapeHtml(
              getInitials(u.name || u.email || u.role),
            )}</span>`,
        )
        .join("") +
      (others.length > 3
        ? `<span class="dm-ui-avatar dm-ui-avatar--xs dm-ui-avatar--more">+${
            others.length - 3
          }</span>`
        : "");
  }

  private renderPresenceUi(): void {
    if (this.destroyed) return;
    const others = this.getOtherPresenceUsers();

    // Topbar avatar stack
    if (this.topAvatarsEl) {
      if (others.length === 0) {
        this.topAvatarsEl.innerHTML = "";
      } else {
        const visible = others.slice(0, 5);
        const extra = others.length - visible.length;
        this.topAvatarsEl.innerHTML =
          visible
            .map((u) => {
              const sIdx = u.slideId
                ? this.deck.slides.findIndex((s) => s.id === u.slideId) + 1
                : 0;
              const tip = `${u.name} (${u.role})${sIdx > 0 ? ` · Slide ${sIdx}` : ""} · ${u.mode}`;
              return `<span class="dm-ui-avatar dm-ui-avatar--sm" style="background:${escapeHtml(
                u.color,
              )}" title="${escapeHtml(tip)}">${escapeHtml(
                getInitials(u.name || u.email || u.role),
              )}</span>`;
            })
            .join("") +
          (extra > 0
            ? `<span class="dm-ui-avatar dm-ui-avatar--sm dm-ui-avatar--more">+${extra}</span>`
            : "");
      }
    }

    // Filmstrip presence badges
    if (this.filmstripListEl) {
      this.filmstripListEl
        .querySelectorAll<HTMLElement>("[data-slide-presence]")
        .forEach((el) => {
          const slideId = el.dataset.slidePresence;
          if (slideId) this.populateThumbPresence(el, slideId);
        });
    }

    // Soft-lock banner for active slide
    this.updateCollabBanner();
  }

  private updateCollabBanner(): void {
    if (!this.collabBannerEl) return;
    const activeId = this.activeSlide?.id;
    const onActive = activeId
      ? this.getOtherPresenceUsers().filter((u) => u.slideId === activeId)
      : [];
    if (onActive.length === 0) {
      this.collabBannerEl.style.display = "none";
      this.collabBannerEl.innerHTML = "";
      return;
    }
    const editingUsers = onActive.filter((u) => u.mode === "editing");
    const primary = editingUsers[0] || onActive[0];
    const dots = onActive
      .slice(0, 3)
      .map(
        (u) =>
          `<span class="dm-ui-avatar dm-ui-avatar--xs" style="background:${escapeHtml(
            u.color,
          )}">${escapeHtml(getInitials(u.name || u.email || u.role))}</span>`,
      )
      .join("");
    const names = onActive.map((u) => escapeHtml(u.name)).join(", ");
    const verb =
      editingUsers.length > 0
        ? onActive.length === 1
          ? "is currently editing this slide"
          : "are active on this slide"
        : onActive.length === 1
          ? "is viewing this slide"
          : "are viewing this slide";
    this.collabBannerEl.style.display = "flex";
    this.collabBannerEl.style.borderColor = editingUsers.length > 0 ? primary.color : "";
    this.collabBannerEl.innerHTML = `
      <span class="dm-ui-avatar-stack">${dots}</span>
      <span><b>${names}</b> ${verb} — saves check optimistic revisions so concurrent edits never silently overwrite.</span>
    `;
  }

  setPinMode(enabled: boolean): void {
    this.pinBtnEl.classList.toggle("is-active", enabled);
    this.pinBtnEl.textContent = enabled ? "Pin Mode ON (C)" : "Comments (C)";
    if (enabled) {
      this.clearActiveEditable();
    }
    this.syncCommentsOverlay();
    if (this.activeTab === "comments") {
      this.renderInspectorBody();
    }
  }

  refreshComments(comments: InlineComment[], selectId?: string | null): void {
    this.deck.comments = comments;
    if (selectId !== undefined) {
      this.selectedCommentId = selectId;
    }
    this.renderTabs();
    this.renderFilmstrip();
    this.syncCommentsOverlay();
    if (this.activeTab === "comments") {
      this.renderInspectorBody();
    }
  }

  selectComment(comment: InlineComment): void {
    this.selectedCommentId = comment.id;
    const slideIdx = this.deck.slides.findIndex((s) => s.id === comment.slideId);
    if (slideIdx >= 0 && slideIdx !== this.activeIndex) {
      void this.switchSlide(slideIdx);
    }
    this.activeTab = "comments";
    this.renderTabs();
    this.renderInspectorBody();
    this.syncCommentsOverlay();
  }

  async flushAndDestroy(): Promise<void> {
    if (this.destroyed) return;
    await this.flushSlideHtmlSave();
    this.destroy();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.unsubThemeToggle?.();
    this.unsubThemeToggle = null;
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.resizeObserver.disconnect();
    window.removeEventListener("keydown", this.handleKeyDown);
    this.rootEl.remove();
  }

  private get activeSlide(): SlideWithHtml | undefined {
    return this.deck.slides[this.activeIndex];
  }

  private async loadThemes(): Promise<void> {
    try {
      this.themes = await listThemes();
      const currentMeta = this.themes.find((t) => t.name === this.draftTheme);
      if (currentMeta) {
        this.currentThemeTokens = { ...(currentMeta.tokens || {}) };
      }
      if (this.activeTab === "theme") {
        this.renderInspectorBody();
      }
    } catch {
      // Theme list is optional fallback if API unavailable
    }
  }

  private buildShell(): void {
    this.rootEl.innerHTML = `
      <header class="dm-ui-studio-topbar">
        <div class="dm-ui-studio-top-group">
          <button type="button" class="dm-ui-btn dm-ui-btn--sm" data-top="present" title="Exit to Presenter (E)">
            ← Present
          </button>
          <span class="dm-ui-studio-deck-title" data-top="title"></span>
          <span class="dm-ui-save-status is-saved" data-top="save-status">Saved</span>
          <span class="dm-ui-live-pill" data-top="live" style="display:none" title="Real-time collaboration connected">
            <span class="dm-ui-live-dot"></span>Live
          </span>
        </div>
        <div class="dm-ui-studio-top-group">
          <div class="dm-ui-avatar-stack" data-top="avatars"></div>
          ${
            this.opts.isAdmin && this.opts.onOpenInvite
              ? `<button type="button" class="dm-ui-btn dm-ui-btn--sm" data-top="invite" title="Invite collaborators by email or Magic Link">+ Invite</button>`
              : ""
          }
          <button type="button" class="dm-ui-btn dm-ui-btn--sm" data-top="save" title="Save slide changes (⌘/Ctrl+S)">Save</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--sm" data-top="raw-html">Raw HTML</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--sm" data-top="pin-mode">Comments (C)</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--sm" data-top="export-pdf">PDF</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--sm" data-top="export-pptx">PPTX</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--sm" data-top="export-html">HTML</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--icon" data-top="theme"></button>
        </div>
      </header>
      <div class="dm-ui-studio-workspace">
        <aside class="dm-ui-filmstrip" data-el="filmstrip">
          <div class="dm-ui-filmstrip-head">
            <span class="dm-ui-label dm-ui-filmstrip-hideable" style="margin:0">Slides</span>
            <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--icon" data-film="collapse" title="Toggle Filmstrip">◀</button>
          </div>
          <div class="dm-ui-filmstrip-list dm-ui-filmstrip-hideable" data-el="filmstrip-list"></div>
          <div class="dm-ui-filmstrip-foot dm-ui-filmstrip-hideable">
            <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--primary" data-film="add">+ Add Slide</button>
            <div class="dm-ui-filmstrip-row">
              <button type="button" class="dm-ui-btn dm-ui-btn--xs" data-film="dup">Duplicate</button>
              <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--danger" data-film="del">Delete</button>
            </div>
            <button type="button" class="dm-ui-btn dm-ui-btn--xs" data-film="upload">Upload Image Asset</button>
            <input type="file" accept="image/*" style="display:none" data-film="file-input" />
          </div>
        </aside>
        <main class="dm-ui-stage-area">
          <div class="dm-ui-formatbar" data-el="formatbar">
            <button type="button" class="dm-ui-btn dm-ui-btn--xs" data-fmt="bold" title="Bold"><b>B</b></button>
            <button type="button" class="dm-ui-btn dm-ui-btn--xs" data-fmt="italic" title="Italic"><i>I</i></button>
            <button type="button" class="dm-ui-btn dm-ui-btn--xs" data-fmt="underline" title="Underline"><u>U</u></button>
            <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-mono" data-fmt="code" title="Inline Code">&lt;/&gt;</button>
            <button type="button" class="dm-ui-btn dm-ui-btn--xs" data-fmt="link" title="Insert Link">Link</button>
            <label class="dm-ui-color-chip" title="Text Color">
              <span>Color</span>
              <input type="color" value="#7DD3FC" data-fmt="color" />
            </label>
            <button type="button" class="dm-ui-btn dm-ui-btn--xs" data-fmt="size-down" title="Decrease font size">A-</button>
            <button type="button" class="dm-ui-btn dm-ui-btn--xs" data-fmt="size-up" title="Increase font size">A+</button>
            <button type="button" class="dm-ui-btn dm-ui-btn--xs" data-fmt="clear" title="Clear formatting">Clear</button>
            <span class="dm-ui-hint" style="margin-left:auto;font-size:11.5px">Click any slide text to edit inline</span>
          </div>
          <div class="dm-ui-collab-banner" data-el="collab-banner" style="display:none"></div>
          <div class="dm-ui-canvas-wrap" data-el="canvas-wrap">
            <div class="dm-ui-canvas-frame" data-el="canvas-frame">
              <div class="dm-stage stage" data-el="stage"></div>
            </div>
          </div>
        </main>
        <aside class="dm-ui-inspector">
          <div class="dm-ui-tabs" data-el="tabs">
            <button type="button" class="dm-ui-tab is-active" data-tab="slide">Slide &amp; Notes</button>
            <button type="button" class="dm-ui-tab" data-tab="theme">Theme &amp; Tweaks</button>
            <button type="button" class="dm-ui-tab" data-tab="comments">Comments</button>
          </div>
          <div class="dm-ui-inspector-body" data-el="inspector-body"></div>
        </aside>
      </div>
    `;

    this.filmstripEl = this.rootEl.querySelector("[data-el='filmstrip']") as HTMLElement;
    this.filmstripListEl = this.rootEl.querySelector("[data-el='filmstrip-list']") as HTMLElement;
    this.canvasWrapEl = this.rootEl.querySelector("[data-el='canvas-wrap']") as HTMLElement;
    this.canvasFrameEl = this.rootEl.querySelector("[data-el='canvas-frame']") as HTMLElement;
    this.stageEl = this.rootEl.querySelector("[data-el='stage']") as HTMLElement;
    this.inspectorBodyEl = this.rootEl.querySelector("[data-el='inspector-body']") as HTMLElement;
    this.saveStatusEl = this.rootEl.querySelector("[data-top='save-status']") as HTMLElement;
    this.livePillEl = this.rootEl.querySelector("[data-top='live']") as HTMLElement;
    this.topAvatarsEl = this.rootEl.querySelector("[data-top='avatars']") as HTMLElement;
    this.collabBannerEl = this.rootEl.querySelector("[data-el='collab-banner']") as HTMLElement;
    this.pinBtnEl = this.rootEl.querySelector("[data-top='pin-mode']") as HTMLButtonElement;
    this.assetInputEl = this.rootEl.querySelector("[data-film='file-input']") as HTMLInputElement;
    this.formatColorInputEl = this.rootEl.querySelector("[data-fmt='color']") as HTMLInputElement;

    const titleEl = this.rootEl.querySelector("[data-top='title']") as HTMLElement;
    titleEl.textContent = this.deck.manifest.title;

    // Topbar bindings
    this.rootEl.querySelector("[data-top='invite']")?.addEventListener("click", () => {
      this.opts.onOpenInvite?.();
    });
    this.rootEl.querySelector("[data-top='present']")?.addEventListener("click", async () => {
      await this.flushSlideHtmlSave();
      this.opts.onExitEdit();
    });
    this.rootEl.querySelector("[data-top='save']")?.addEventListener("click", () => {
      void this.flushSlideHtmlSave(true);
    });
    this.rootEl.querySelector("[data-top='raw-html']")?.addEventListener("click", () => {
      this.openRawHtmlModal();
    });
    this.pinBtnEl.addEventListener("click", () => {
      this.opts.onPinModeToggle();
    });
    this.rootEl.querySelector("[data-top='export-pdf']")?.addEventListener("click", () => {
      this.opts.onExportPdf();
    });
    this.rootEl.querySelector("[data-top='export-pptx']")?.addEventListener("click", () => {
      void this.opts.onExportPptx();
    });
    this.rootEl.querySelector("[data-top='export-html']")?.addEventListener("click", () => {
      this.opts.onExportHtml();
    });
    const themeBtn = this.rootEl.querySelector("[data-top='theme']") as HTMLButtonElement | null;
    if (themeBtn) {
      this.unsubThemeToggle?.();
      this.unsubThemeToggle = bindThemeToggleButton(themeBtn);
    }

    // Filmstrip controls
    const collapseBtn = this.rootEl.querySelector("[data-film='collapse']") as HTMLButtonElement;
    collapseBtn.addEventListener("click", () => {
      this.filmstripCollapsed = !this.filmstripCollapsed;
      this.filmstripEl.classList.toggle("is-collapsed", this.filmstripCollapsed);
      collapseBtn.textContent = this.filmstripCollapsed ? "▶" : "◀";
      this.fitCanvas();
      this.syncCommentsOverlay();
    });

    this.rootEl.querySelector("[data-film='add']")?.addEventListener("click", () => {
      this.openAddSlideModal();
    });
    this.rootEl.querySelector("[data-film='dup']")?.addEventListener("click", () => {
      void this.duplicateCurrentSlide();
    });
    this.rootEl.querySelector("[data-film='del']")?.addEventListener("click", () => {
      void this.deleteCurrentSlide();
    });
    this.rootEl.querySelector("[data-film='upload']")?.addEventListener("click", () => {
      this.assetInputEl.click();
    });
    this.assetInputEl.addEventListener("change", () => {
      const file = this.assetInputEl.files?.[0];
      this.assetInputEl.value = "";
      if (file) void this.handleAssetUpload(file);
    });

    // Format bar bindings
    const formatBar = this.rootEl.querySelector("[data-el='formatbar']") as HTMLElement;
    formatBar.querySelectorAll<HTMLButtonElement>("[data-fmt]").forEach((btn) => {
      btn.addEventListener("mousedown", (e) => e.preventDefault());
      btn.addEventListener("click", () => {
        const cmd = btn.dataset.fmt!;
        this.applyFormatCommand(cmd);
      });
    });
    this.formatColorInputEl.addEventListener("input", () => {
      if (!this.activeEditableEl) return;
      document.execCommand("styleWithCSS", false, "true");
      document.execCommand("foreColor", false, this.formatColorInputEl.value);
      this.markSlideHtmlDirty();
    });

    // Stage inline editing interactions
    this.stageEl.addEventListener("mouseover", this.handleStageMouseOver);
    this.stageEl.addEventListener("mouseout", this.handleStageMouseOut);
    this.stageEl.addEventListener("click", this.handleStageClick);
    this.stageEl.addEventListener("input", this.handleStageInput);
    this.stageEl.addEventListener("focusout", this.handleStageFocusOut);

    // Tabs
    this.rootEl.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.activeTab = btn.dataset.tab as InspectorTab;
        this.renderTabs();
        this.renderInspectorBody();
        this.syncCommentsOverlay();
      });
    });
  }

  private renderAll(): void {
    const titleEl = this.rootEl.querySelector("[data-top='title']") as HTMLElement;
    titleEl.textContent = this.deck.manifest.title;
    this.setPinMode(this.opts.pinMode);
    this.renderTabs();
    this.renderFilmstrip();
    this.renderActiveSlide();
    this.renderInspectorBody();
    this.fitCanvas();
    this.syncCommentsOverlay();
  }

  private renderTabs(): void {
    const openCount = this.deck.comments.filter((c) => c.status === "open").length;
    this.rootEl.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((btn) => {
      const tab = btn.dataset.tab as InspectorTab;
      btn.classList.toggle("is-active", tab === this.activeTab);
      if (tab === "comments") {
        btn.textContent = openCount > 0 ? `Comments (${openCount})` : "Comments";
      }
    });
  }

  private setSaveStatus(status: SaveStatus, label?: string): void {
    this.saveStatus = status;
    this.saveStatusEl.className = `dm-ui-save-status is-${status}`;
    if (label) {
      this.saveStatusEl.textContent = label;
      return;
    }
    const labels: Record<SaveStatus, string> = {
      saved: "Saved",
      dirty: "Unsaved changes",
      saving: "Saving...",
      error: "Save error",
    };
    this.saveStatusEl.textContent = labels[status];
  }

  private renderFilmstrip(): void {
    this.filmstripListEl.innerHTML = "";
    const openCountBySlide = new Map<string, number>();
    for (const c of this.deck.comments) {
      if (c.status === "open") {
        openCountBySlide.set(c.slideId, (openCountBySlide.get(c.slideId) ?? 0) + 1);
      }
    }

    this.deck.slides.forEach((slide, index) => {
      const item = document.createElement("div");
      item.className = `dm-ui-thumb-item${
        index === this.activeIndex ? " is-selected" : ""
      }${slide.hidden ? " is-hidden-slide" : ""}`;
      item.draggable = true;
      item.dataset.slideId = slide.id;

      const box = document.createElement("div");
      box.className = "dm-ui-thumb-box";
      const miniStage = document.createElement("div");
      miniStage.className = "dm-ui-thumb-stage";
      const miniSlide = createSlideElement(
        slide,
        index,
        this.deck.slides.length,
        this.deck.manifest,
        this.opts.token,
        { active: true, namespaceSvgIds: true },
      );
      miniStage.appendChild(miniSlide);
      const scale = 212 / 1920;
      miniStage.style.transform = `scale(${scale})`;
      box.appendChild(miniStage);

      const presenceBadgeWrap = document.createElement("div");
      presenceBadgeWrap.className = "dm-ui-thumb-presence";
      presenceBadgeWrap.dataset.slidePresence = slide.id;
      this.populateThumbPresence(presenceBadgeWrap, slide.id);
      box.appendChild(presenceBadgeWrap);

      const commentCount = openCountBySlide.get(slide.id) ?? 0;
      const foot = document.createElement("div");
      foot.className = "dm-ui-thumb-foot";
      foot.innerHTML = `
        <span class="dm-ui-thumb-num">${String(index + 1).padStart(2, "0")}</span>
        <span class="dm-ui-thumb-title" title="${escapeHtml(slide.title)}">${escapeHtml(slide.title)}</span>
        ${slide.hidden ? `<span class="dm-ui-pill" style="padding:1px 5px;font-size:9.5px">Hidden</span>` : ""}
        ${commentCount > 0 ? `<span class="dm-ui-hud-badge">${commentCount}</span>` : ""}
      `;

      item.appendChild(box);
      item.appendChild(foot);

      item.addEventListener("click", () => {
        if (index !== this.activeIndex) {
          void this.switchSlide(index);
        }
      });

      item.addEventListener("dragstart", (e) => {
        this.draggedSlideId = slide.id;
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", slide.id);
        }
      });

      item.addEventListener("dragover", (e) => {
        e.preventDefault();
        if (this.draggedSlideId && this.draggedSlideId !== slide.id) {
          item.classList.add("is-drag-over");
        }
      });

      item.addEventListener("dragleave", () => {
        item.classList.remove("is-drag-over");
      });

      item.addEventListener("drop", (e) => {
        e.preventDefault();
        item.classList.remove("is-drag-over");
        const sourceId = this.draggedSlideId;
        this.draggedSlideId = null;
        if (sourceId && sourceId !== slide.id) {
          void this.handleReorder(sourceId, slide.id);
        }
      });

      item.addEventListener("dragend", () => {
        this.draggedSlideId = null;
        this.filmstripListEl
          .querySelectorAll(".is-drag-over")
          .forEach((n) => n.classList.remove("is-drag-over"));
      });

      this.filmstripListEl.appendChild(item);
    });
  }

  private renderActiveSlide(): void {
    this.clearActiveEditable();
    this.stageEl.innerHTML = "";
    const slide = this.activeSlide;
    if (!slide) {
      this.currentSlideEl = null;
      return;
    }

    const slideEl = createSlideElement(
      slide,
      this.activeIndex,
      this.deck.slides.length,
      this.deck.manifest,
      this.opts.token,
      { active: true, interactiveLive: false },
    );
    this.stageEl.appendChild(slideEl);
    this.currentSlideEl = slideEl;
    this.syncCommentsOverlay();
  }

  private fitCanvas(): void {
    const pad = 40;
    const availW = Math.max(240, this.canvasWrapEl.clientWidth - pad);
    const availH = Math.max(160, this.canvasWrapEl.clientHeight - pad);
    const scale = Math.min(availW / 1920, availH / 1080);

    this.canvasFrameEl.style.width = `${Math.floor(1920 * scale)}px`;
    this.canvasFrameEl.style.height = `${Math.floor(1080 * scale)}px`;
    this.stageEl.style.transform = `scale(${scale})`;
    this.stageEl.style.left = "0px";
    this.stageEl.style.top = "0px";
  }

  private syncCommentsOverlay(): void {
    const slide = this.activeSlide;
    this.opts.commentsOverlay.setState({
      slideEl: this.currentSlideEl,
      slideId: slide?.id || "",
      comments: this.deck.comments,
      pinMode: this.opts.pinMode,
      showPins: this.opts.pinMode || this.activeTab === "comments" || this.showPins,
      selectedCommentId: this.selectedCommentId,
    });
  }

  private async switchSlide(nextIndex: number): Promise<void> {
    await this.flushSlideHtmlSave();
    this.activeIndex = Math.max(0, Math.min(this.deck.slides.length - 1, nextIndex));
    this.renderFilmstrip();
    this.renderActiveSlide();
    this.renderInspectorBody();
    this.updateCollabBanner();
    this.opts.onActiveSlideChange?.(this.activeSlide?.id ?? null);
    this.opts.onDeckChanged(this.deck, this.activeIndex);
  }

  // ---------- Inline Contenteditable Stage ----------

  private resolveEditableElement(target: EventTarget | null): HTMLElement | null {
    if (!(target instanceof HTMLElement) || !this.currentSlideEl) return null;
    if (!this.currentSlideEl.contains(target) || target === this.currentSlideEl) return null;
    if (target.closest(".dm-brand, .dm-secchip, .dm-pageno, .dm-live, svg")) return null;
    if (target.tagName === "IMG" || target.tagName === "HR") return null;

    const inlineTags = new Set(["SPAN", "B", "STRONG", "I", "EM", "U", "A", "CODE", "SMALL", "MARK"]);
    if (inlineTags.has(target.tagName) && target.parentElement) {
      const blockParent = target.closest(
        "h1,h2,h3,h4,h5,h6,p,li,blockquote,cite,td,th,.h1,.h2,.kicker,.sub,.lead,.v,.l,.s",
      );
      if (blockParent instanceof HTMLElement && this.currentSlideEl.contains(blockParent)) {
        return blockParent;
      }
    }

    const textBlocks = new Set([
      "H1", "H2", "H3", "H4", "H5", "H6", "P", "LI", "BLOCKQUOTE", "CITE", "TD", "TH", "PRE", "CODE", "SPAN",
    ]);
    if (textBlocks.has(target.tagName)) return target;

    const hasDirectText = Array.from(target.childNodes).some(
      (n) => n.nodeType === Node.TEXT_NODE && (n.textContent || "").trim().length > 0,
    );
    if (hasDirectText) return target;

    return null;
  }

  private handleStageMouseOver = (e: MouseEvent): void => {
    if (this.opts.pinMode) return;
    const candidate = this.resolveEditableElement(e.target);
    if (this.hoveredEditableEl && this.hoveredEditableEl !== candidate) {
      this.hoveredEditableEl.classList.remove("dm-ui-editable-hover");
    }
    this.hoveredEditableEl = candidate;
    if (candidate && candidate !== this.activeEditableEl) {
      candidate.classList.add("dm-ui-editable-hover");
    }
  };

  private handleStageMouseOut = (e: MouseEvent): void => {
    if (e.target === this.hoveredEditableEl && this.hoveredEditableEl) {
      this.hoveredEditableEl.classList.remove("dm-ui-editable-hover");
      this.hoveredEditableEl = null;
    }
  };

  private handleStageClick = (e: MouseEvent): void => {
    if (this.opts.pinMode) return;
    const editable = this.resolveEditableElement(e.target);
    if (!editable) {
      this.clearActiveEditable();
      return;
    }
    if (editable === this.activeEditableEl) return;

    this.clearActiveEditable();
    editable.classList.remove("dm-ui-editable-hover");
    editable.classList.add("dm-ui-editable-active");
    editable.setAttribute("contenteditable", "true");
    this.activeEditableEl = editable;
    editable.focus();
  };

  private clearActiveEditable(): void {
    if (this.hoveredEditableEl) {
      this.hoveredEditableEl.classList.remove("dm-ui-editable-hover");
      this.hoveredEditableEl = null;
    }
    if (this.activeEditableEl) {
      this.activeEditableEl.removeAttribute("contenteditable");
      this.activeEditableEl.classList.remove("dm-ui-editable-active");
      this.activeEditableEl = null;
    }
  }

  private handleStageInput = (): void => {
    this.markSlideHtmlDirty();
  };

  private handleStageFocusOut = (e: FocusEvent): void => {
    if (!this.activeEditableEl) return;
    const related = e.relatedTarget as HTMLElement | null;
    if (related && (this.activeEditableEl.contains(related) || related.closest("[data-el='formatbar']"))) {
      return;
    }
    this.clearActiveEditable();
    if (this.saveStatus === "dirty") {
      void this.flushSlideHtmlSave();
    }
  };

  private markSlideHtmlDirty(): void {
    this.setSaveStatus("dirty");
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      void this.flushSlideHtmlSave();
    }, 900);
  }

  private extractCleanSlideHtml(): string | null {
    if (!this.currentSlideEl) return null;
    const clone = this.currentSlideEl.cloneNode(true) as HTMLElement;
    clone.querySelectorAll(".dm-brand, .dm-secchip, .dm-pageno, .dm-live").forEach((el) => el.remove());
    clone.querySelectorAll("[contenteditable]").forEach((el) => el.removeAttribute("contenteditable"));
    clone.querySelectorAll(".dm-ui-editable-active, .dm-ui-editable-hover").forEach((el) => {
      el.classList.remove("dm-ui-editable-active", "dm-ui-editable-hover");
      if (el.getAttribute("class") === "") el.removeAttribute("class");
    });
    return normalizeSlideAssetUrls(clone.innerHTML, this.deck.manifest.slug).trim();
  }

  private syncManifestSlides(nextManifest?: DeckManifest, nextSlides?: DeckManifest["slides"]): void {
    if (nextManifest) {
      this.deck.manifest = nextManifest;
      return;
    }
    this.deck.manifest = {
      ...this.deck.manifest,
      slides: nextSlides ?? this.deck.slides.map(({ html: _html, ...entry }) => entry),
    };
  }

  private async flushSlideHtmlSave(explicit = false): Promise<void> {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    const slide = this.activeSlide;
    if (!slide) return;
    if (!explicit && this.saveStatus !== "dirty") return;

    const cleanHtml = this.extractCleanSlideHtml();
    if (cleanHtml === null) return;
    if (!explicit && cleanHtml === slide.html.trim()) {
      this.setSaveStatus("saved");
      return;
    }

    this.setSaveStatus("saving");
    try {
      const res = await updateSlide(this.deck.manifest.slug, slide.id, {
        html: cleanHtml,
        baseRevision: slide.revision,
      });
      Object.assign(slide, res.slide);
      this.syncManifestSlides(res.manifest);
      this.setSaveStatus("saved");
      this.renderFilmstrip();
      this.opts.onDeckChanged(this.deck, this.activeIndex);
      if (explicit) this.opts.onNotify("Slide saved", "success");
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        const ok = await this.opts.onRequireAuth();
        if (ok) {
          await this.flushSlideHtmlSave(explicit);
          return;
        }
      }
      if (err instanceof ApiError && err.status === 409) {
        this.setSaveStatus("error", "Conflict");
        this.openSlideConflictModal(slide, cleanHtml, err.body);
        return;
      }
      this.setSaveStatus("error", "Save failed");
      this.opts.onNotify(err instanceof Error ? err.message : "Failed to save slide", "error");
    }
  }

  private openSlideConflictModal(
    slide: SlideWithHtml,
    localHtml: string,
    errBody: unknown,
    onDone?: () => void,
  ): void {
    if (this.conflictOpen) return;
    this.conflictOpen = true;
    const bodyObj =
      errBody && typeof errBody === "object"
        ? (errBody as { serverSlide?: SlideWithHtml; serverManifest?: DeckManifest })
        : {};
    const serverSlide = bodyObj.serverSlide;
    const serverManifest = bodyObj.serverManifest;

    const backdrop = document.createElement("div");
    backdrop.className = "dm-ui-modal-backdrop";
    backdrop.innerHTML = `
      <div class="dm-ui-modal dm-ui-modal--lg" style="width:min(680px,100%)">
        <div class="dm-ui-modal-header">
          <h3 class="dm-ui-modal-title">Slide Modified Remotely · ${escapeHtml(slide.title)}</h3>
        </div>
        <div class="dm-ui-modal-body">
          <div class="dm-ui-warn-banner" style="margin-bottom:12px">
            Another editor (or agent) saved a newer version of this slide while you were editing.
            Choose how to resolve without losing work:
          </div>
          ${
            serverSlide
              ? `<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
                  <div>
                    <div class="dm-ui-label" style="margin-bottom:6px">Your Unsaved Version</div>
                    <textarea class="dm-ui-textarea dm-ui-code-textarea" style="min-height:180px" readonly>${escapeHtml(
                      localHtml,
                    )}</textarea>
                  </div>
                  <div>
                    <div class="dm-ui-label" style="margin-bottom:6px">Latest Server Version (${escapeHtml(
                      serverSlide.revision?.slice(0, 8) || "newer",
                    )})</div>
                    <textarea class="dm-ui-textarea dm-ui-code-textarea" style="min-height:180px" readonly>${escapeHtml(
                      serverSlide.html,
                    )}</textarea>
                  </div>
                </div>`
              : `<p class="dm-ui-hint">Reload the latest server version or overwrite it with your edits.</p>`
          }
        </div>
        <div class="dm-ui-modal-footer">
          <button type="button" class="dm-ui-btn dm-ui-btn--sm" data-conflict="copy-reload">Copy Mine &amp; Load Server</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--sm" data-conflict="theirs">Use Server Version</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--primary" data-conflict="mine">Overwrite with Mine</button>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);

    const close = () => {
      this.conflictOpen = false;
      backdrop.remove();
    };

    const applyServerSlide = () => {
      if (serverSlide) {
        const idx = this.deck.slides.findIndex((s) => s.id === slide.id);
        if (idx >= 0) this.deck.slides[idx] = serverSlide;
      }
      if (serverManifest) this.syncManifestSlides(serverManifest);
      this.setSaveStatus("saved");
      this.renderFilmstrip();
      this.renderActiveSlide();
      this.renderInspectorBody();
      this.opts.onDeckChanged(this.deck, this.activeIndex);
    };

    backdrop.querySelector("[data-conflict='theirs']")?.addEventListener("click", () => {
      applyServerSlide();
      close();
      onDone?.();
      this.opts.onNotify("Loaded latest server version", "info");
    });

    backdrop.querySelector("[data-conflict='copy-reload']")?.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(localHtml);
        this.opts.onNotify("Copied your HTML to clipboard and loaded server version", "info");
      } catch {
        this.opts.onNotify("Loaded server version (copy clipboard unavailable)", "info");
      }
      applyServerSlide();
      close();
      onDone?.();
    });

    backdrop.querySelector("[data-conflict='mine']")?.addEventListener("click", async () => {
      const btn = backdrop.querySelector("[data-conflict='mine']") as HTMLButtonElement;
      btn.disabled = true;
      btn.textContent = "Overwriting...";
      try {
        const res = await updateSlide(this.deck.manifest.slug, slide.id, {
          html: localHtml,
          baseRevision: serverSlide?.revision,
        });
        Object.assign(slide, res.slide);
        this.syncManifestSlides(res.manifest);
        this.setSaveStatus("saved");
        this.renderFilmstrip();
        this.renderActiveSlide();
        this.opts.onDeckChanged(this.deck, this.activeIndex);
        close();
        onDone?.();
        this.opts.onNotify("Saved your version", "success");
      } catch (retryErr) {
        btn.disabled = false;
        btn.textContent = "Overwrite with Mine";
        this.opts.onNotify(
          retryErr instanceof Error ? retryErr.message : "Retry failed",
          "error",
        );
      }
    });
  }

  private applyFormatCommand(cmd: string): void {
    if (!this.activeEditableEl) {
      this.opts.onNotify("Click a text element on the slide first to format it.", "info");
      return;
    }

    this.activeEditableEl.focus();
    if (cmd === "bold" || cmd === "italic" || cmd === "underline") {
      document.execCommand(cmd, false);
    } else if (cmd === "clear") {
      document.execCommand("removeFormat", false);
    } else if (cmd === "code") {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
        const range = sel.getRangeAt(0);
        const codeEl = document.createElement("code");
        codeEl.className = "mono";
        codeEl.appendChild(range.extractContents());
        range.insertNode(codeEl);
      }
    } else if (cmd === "link") {
      this.openLinkInsertModal();
      return;
    } else if (cmd === "size-up" || cmd === "size-down") {
      const currentSize = parseFloat(window.getComputedStyle(this.activeEditableEl).fontSize || "28");
      const next = Math.max(12, Math.min(240, Math.round(currentSize + (cmd === "size-up" ? 4 : -4))));
      this.activeEditableEl.style.fontSize = `${next}px`;
    }

    this.markSlideHtmlDirty();
  }

  private openLinkInsertModal(): void {
    const sel = window.getSelection();
    const savedRange = sel && sel.rangeCount > 0 ? sel.getRangeAt(0).cloneRange() : null;

    const backdrop = document.createElement("div");
    backdrop.className = "dm-ui-modal-backdrop";
    backdrop.innerHTML = `
      <div class="dm-ui-modal" style="width:min(420px,100%)">
        <div class="dm-ui-modal-header">
          <h3 class="dm-ui-modal-title">Insert Link</h3>
          <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--ghost" data-close>✕</button>
        </div>
        <form class="dm-ui-modal-body">
          <div class="dm-ui-field" style="margin-bottom:0">
            <label class="dm-ui-label">URL</label>
            <input class="dm-ui-input" name="url" type="url" placeholder="https://example.com" required />
          </div>
        </form>
        <div class="dm-ui-modal-footer">
          <button type="button" class="dm-ui-btn dm-ui-btn--sm" data-close>Cancel</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--primary" data-apply>Apply Link</button>
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);
    const input = backdrop.querySelector("input[name='url']") as HTMLInputElement;
    input.focus();

    const close = () => backdrop.remove();
    const apply = () => {
      const url = input.value.trim();
      close();
      if (!url || !this.activeEditableEl) return;
      this.activeEditableEl.focus();
      if (savedRange && sel) {
        sel.removeAllRanges();
        sel.addRange(savedRange);
      }
      document.execCommand("createLink", false, url);
      this.markSlideHtmlDirty();
    };

    backdrop.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", close));
    backdrop.querySelector("[data-apply]")?.addEventListener("click", apply);
    backdrop.querySelector("form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      apply();
    });
  }

  // ---------- Raw HTML Modal ----------

  private openRawHtmlModal(): void {
    const slide = this.activeSlide;
    if (!slide) return;
    const currentHtml = this.extractCleanSlideHtml() ?? slide.html;

    const backdrop = document.createElement("div");
    backdrop.className = "dm-ui-modal-backdrop";
    backdrop.innerHTML = `
      <div class="dm-ui-modal dm-ui-modal--lg">
        <div class="dm-ui-modal-header">
          <h3 class="dm-ui-modal-title">Raw Slide HTML · ${escapeHtml(slide.title)}</h3>
          <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--ghost" data-close>✕</button>
        </div>
        <div class="dm-ui-modal-body">
          <p class="dm-ui-hint" style="margin-top:0">Edit raw slide markup directly. Asset paths should reference <code class="dm-ui-mono">assets/&lt;filename&gt;</code>.</p>
          <textarea class="dm-ui-textarea dm-ui-code-textarea" spellcheck="false"></textarea>
        </div>
        <div class="dm-ui-modal-footer">
          <button type="button" class="dm-ui-btn dm-ui-btn--sm" data-close>Cancel</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--primary" data-save>Apply &amp; Save</button>
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);
    const textarea = backdrop.querySelector("textarea") as HTMLTextAreaElement;
    const saveBtn = backdrop.querySelector("[data-save]") as HTMLButtonElement;
    textarea.value = currentHtml;
    textarea.focus();

    textarea.addEventListener("keydown", (e) => {
      if (e.key === "Tab") {
        e.preventDefault();
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        textarea.value =
          textarea.value.slice(0, start) + "  " + textarea.value.slice(end);
        textarea.selectionStart = textarea.selectionEnd = start + 2;
      }
    });

    const close = () => backdrop.remove();
    backdrop.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", close));

    saveBtn.addEventListener("click", async () => {
      const normalized = normalizeSlideAssetUrls(textarea.value, this.deck.manifest.slug);
      saveBtn.disabled = true;
      saveBtn.textContent = "Saving...";
      try {
        const res = await updateSlide(this.deck.manifest.slug, slide.id, {
          html: normalized,
          baseRevision: slide.revision,
        });
        Object.assign(slide, res.slide);
        this.syncManifestSlides(res.manifest);
        this.setSaveStatus("saved");
        this.renderActiveSlide();
        this.renderFilmstrip();
        this.opts.onDeckChanged(this.deck, this.activeIndex);
        this.opts.onNotify("Slide HTML saved", "success");
        close();
      } catch (err) {
        saveBtn.disabled = false;
        saveBtn.textContent = "Apply & Save";
        if (err instanceof ApiError && err.status === 409) {
          close();
          this.openSlideConflictModal(slide, normalized, err.body);
          return;
        }
        this.opts.onNotify(
          err instanceof Error ? err.message : "Failed to save raw HTML",
          "error",
        );
      }
    });
  }

  // ---------- Slide CRUD & Asset Upload ----------

  private openAddSlideModal(): void {
    let selectedTpl = SLIDE_TEMPLATES[0];

    const backdrop = document.createElement("div");
    backdrop.className = "dm-ui-modal-backdrop";
    backdrop.innerHTML = `
      <div class="dm-ui-modal dm-ui-modal--lg">
        <div class="dm-ui-modal-header">
          <h3 class="dm-ui-modal-title">Add New Slide</h3>
          <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--ghost" data-close>✕</button>
        </div>
        <div class="dm-ui-modal-body">
          <div style="display:grid;grid-template-columns:1fr 220px;gap:12px;margin-bottom:16px">
            <div class="dm-ui-field" style="margin:0">
              <label class="dm-ui-label">Slide Title</label>
              <input class="dm-ui-input" name="title" type="text" value="${escapeHtml(selectedTpl.defaultTitle)}" required />
            </div>
            <div class="dm-ui-field" style="margin:0">
              <label class="dm-ui-label">Section Key (Optional)</label>
              <input class="dm-ui-input" name="section" type="text" placeholder="e.g. architecture" />
            </div>
          </div>
          <label class="dm-ui-label" style="margin-bottom:8px">Choose Template</label>
          <div class="dm-ui-template-grid" data-el="tpl-grid"></div>
        </div>
        <div class="dm-ui-modal-footer">
          <button type="button" class="dm-ui-btn dm-ui-btn--sm" data-close>Cancel</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--primary" data-create>Add Slide</button>
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);
    const titleInput = backdrop.querySelector("input[name='title']") as HTMLInputElement;
    const sectionInput = backdrop.querySelector("input[name='section']") as HTMLInputElement;
    const grid = backdrop.querySelector("[data-el='tpl-grid']") as HTMLElement;
    const createBtn = backdrop.querySelector("[data-create]") as HTMLButtonElement;
    let userEditedTitle = false;
    titleInput.addEventListener("input", () => {
      userEditedTitle = true;
    });

    const renderGrid = () => {
      grid.innerHTML = "";
      for (const tpl of SLIDE_TEMPLATES) {
        const card = document.createElement("button");
        card.type = "button";
        card.className = `dm-ui-template-card${tpl.id === selectedTpl.id ? " is-selected" : ""}`;
        card.innerHTML = `
          <div class="dm-ui-template-name">${escapeHtml(tpl.name)}</div>
          <div class="dm-ui-template-desc">${escapeHtml(tpl.description)}</div>
        `;
        card.addEventListener("click", () => {
          selectedTpl = tpl;
          if (!userEditedTitle) titleInput.value = tpl.defaultTitle;
          renderGrid();
        });
        grid.appendChild(card);
      }
    };
    renderGrid();

    const close = () => backdrop.remove();
    backdrop.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", close));

    createBtn.addEventListener("click", async () => {
      const title = titleInput.value.trim() || selectedTpl.defaultTitle;
      const section = sectionInput.value.trim() || undefined;
      const afterId = this.activeSlide?.id;

      createBtn.disabled = true;
      createBtn.textContent = "Creating...";
      try {
        await this.flushSlideHtmlSave();
        const res = await addSlide(this.deck.manifest.slug, {
          title,
          section,
          html: selectedTpl.html,
          insertAfterId: afterId,
        });
        const insertPos = afterId
          ? this.deck.slides.findIndex((s) => s.id === afterId) + 1
          : this.deck.slides.length;
        this.deck.slides.splice(insertPos, 0, res.slide);
        this.syncManifestSlides(res.manifest);
        this.activeIndex = insertPos;
        this.renderAll();
        this.opts.onDeckChanged(this.deck, this.activeIndex);
        this.opts.onNotify(`Added "${title}"`, "success");
        close();
      } catch (err) {
        createBtn.disabled = false;
        createBtn.textContent = "Add Slide";
        this.opts.onNotify(err instanceof Error ? err.message : "Failed to add slide", "error");
      }
    });
  }

  private async duplicateCurrentSlide(): Promise<void> {
    const slide = this.activeSlide;
    if (!slide) return;
    await this.flushSlideHtmlSave();
    try {
      const res = await addSlide(this.deck.manifest.slug, {
        title: `${slide.title} (Copy)`,
        html: slide.html,
        section: slide.section,
        notes: slide.notes,
        demoUrl: slide.demoUrl,
        demoLabel: slide.demoLabel,
        hidden: slide.hidden,
        insertAfterId: slide.id,
      });
      const insertPos = this.activeIndex + 1;
      this.deck.slides.splice(insertPos, 0, res.slide);
      this.syncManifestSlides(res.manifest);
      this.activeIndex = insertPos;
      this.renderAll();
      this.opts.onDeckChanged(this.deck, this.activeIndex);
      this.opts.onNotify("Slide duplicated", "success");
    } catch (err) {
      this.opts.onNotify(err instanceof Error ? err.message : "Failed to duplicate slide", "error");
    }
  }

  private async deleteCurrentSlide(): Promise<void> {
    const slide = this.activeSlide;
    if (!slide) return;
    if (this.deck.slides.length <= 1) {
      this.opts.onNotify("A deck must have at least one slide.", "error");
      return;
    }

    const ok = await this.confirmAction(
      `Delete Slide ${this.activeIndex + 1}?`,
      `Remove "${slide.title}" permanently from this deck?`,
    );
    if (!ok) return;

    try {
      const res = await deleteSlide(this.deck.manifest.slug, slide.id);
      this.deck.slides.splice(this.activeIndex, 1);
      this.syncManifestSlides(res.manifest);
      this.activeIndex = Math.max(0, Math.min(this.activeIndex, this.deck.slides.length - 1));
      this.setSaveStatus("saved");
      this.renderAll();
      this.opts.onDeckChanged(this.deck, this.activeIndex);
      this.opts.onNotify("Slide deleted", "success");
    } catch (err) {
      this.opts.onNotify(err instanceof Error ? err.message : "Failed to delete slide", "error");
    }
  }

  private async handleReorder(sourceId: string, targetId: string): Promise<void> {
    await this.flushSlideHtmlSave();
    const fromIdx = this.deck.slides.findIndex((s) => s.id === sourceId);
    const toIdx = this.deck.slides.findIndex((s) => s.id === targetId);
    if (fromIdx < 0 || toIdx < 0) return;

    const currentActiveId = this.activeSlide?.id;
    const [moved] = this.deck.slides.splice(fromIdx, 1);
    this.deck.slides.splice(toIdx, 0, moved);
    this.activeIndex = Math.max(
      0,
      this.deck.slides.findIndex((s) => s.id === currentActiveId),
    );
    this.renderFilmstrip();

    try {
      const res = await reorderSlides(
        this.deck.manifest.slug,
        this.deck.slides.map((s) => s.id),
      );
      this.syncManifestSlides(res.manifest, res.slides);
      this.renderActiveSlide();
      this.opts.onDeckChanged(this.deck, this.activeIndex);
    } catch (err) {
      this.opts.onNotify(err instanceof Error ? err.message : "Failed to reorder slides", "error");
    }
  }

  private async handleAssetUpload(file: File): Promise<void> {
    try {
      const uploaded = await uploadAsset(this.deck.manifest.slug, file);
      const assetRelPath = `assets/${uploaded.filename}`;
      const resolvedUrl = resolveSlideAssetUrls(
        assetRelPath,
        this.deck.manifest.slug,
        this.opts.token,
      );

      const backdrop = document.createElement("div");
      backdrop.className = "dm-ui-modal-backdrop";
      backdrop.innerHTML = `
        <div class="dm-ui-modal" style="width:min(460px,100%)">
          <div class="dm-ui-modal-header">
            <h3 class="dm-ui-modal-title">Image Uploaded</h3>
            <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--ghost" data-close>✕</button>
          </div>
          <div class="dm-ui-modal-body">
            <div style="border-radius:10px;overflow:hidden;border:1px solid var(--dm-ui-border-mid);background:var(--dm-ui-preview-bg);margin-bottom:12px;max-height:200px;display:grid;place-items:center">
              <img src="${escapeHtml(resolvedUrl)}" alt="${escapeHtml(uploaded.filename)}" style="max-width:100%;max-height:200px;object-fit:contain" />
            </div>
            <div class="dm-ui-info-banner dm-ui-mono" style="font-size:12px">${escapeHtml(assetRelPath)}</div>
          </div>
          <div class="dm-ui-modal-footer">
            <button type="button" class="dm-ui-btn dm-ui-btn--sm" data-copy>Copy Path</button>
            <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--primary" data-insert>Insert into Slide</button>
          </div>
        </div>
      `;
      document.body.appendChild(backdrop);

      const close = () => backdrop.remove();
      backdrop.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", close));

      backdrop.querySelector("[data-copy]")?.addEventListener("click", async () => {
        await navigator.clipboard.writeText(assetRelPath);
        this.opts.onNotify(`Copied ${assetRelPath}`, "success");
        close();
      });

      backdrop.querySelector("[data-insert]")?.addEventListener("click", async () => {
        const slide = this.activeSlide;
        if (!slide || !this.currentSlideEl) {
          close();
          return;
        }
        const targetContainer =
          (this.currentSlideEl.querySelector(".content") as HTMLElement | null) ||
          this.currentSlideEl;
        const shot = document.createElement("div");
        shot.className = "shot";
        shot.style.maxWidth = "860px";
        shot.style.marginTop = "24px";
        shot.innerHTML = `<div class="bar"><i></i><i></i><i></i><span>${escapeHtml(uploaded.filename)}</span></div><img src="${escapeHtml(resolvedUrl)}" alt="${escapeHtml(uploaded.filename)}" />`;
        targetContainer.appendChild(shot);
        this.setSaveStatus("dirty");
        await this.flushSlideHtmlSave(true);
        close();
      });
    } catch (err) {
      this.opts.onNotify(err instanceof Error ? err.message : "Asset upload failed", "error");
    }
  }

  // ---------- Inspector Tabs ----------

  private renderInspectorBody(): void {
    if (this.activeTab === "slide") {
      this.renderSlideNotesTab();
    } else if (this.activeTab === "theme") {
      this.renderThemeTweaksTab();
    } else {
      this.renderCommentsTab();
    }
  }

  private renderSlideNotesTab(): void {
    const slide = this.activeSlide;
    if (!slide) {
      this.inspectorBodyEl.innerHTML = `<div class="dm-ui-hint">No slide selected.</div>`;
      return;
    }

    const sectionEntries = Object.entries(this.deck.manifest.sections || {});

    this.inspectorBodyEl.innerHTML = `
      <form data-form="slide-meta">
        <div class="dm-ui-field">
          <label class="dm-ui-label">Slide Title</label>
          <input class="dm-ui-input" name="title" type="text" value="${escapeHtml(slide.title)}" required />
        </div>
        <div class="dm-ui-field">
          <label class="dm-ui-label">Section Key</label>
          <input class="dm-ui-input" name="section" type="text" list="dm-ui-sections-list" value="${escapeHtml(slide.section || "")}" placeholder="e.g. pipeline" />
          <datalist id="dm-ui-sections-list">
            ${sectionEntries
              .map(([k, label]) => `<option value="${escapeHtml(k)}">${escapeHtml(label)}</option>`)
              .join("")}
          </datalist>
        </div>
        <div class="dm-ui-field">
          <label class="dm-ui-checkbox-row">
            <input type="checkbox" name="hidden" ${slide.hidden ? "checked" : ""} />
            <span>Hide slide from presentation &amp; exports</span>
          </label>
        </div>
        <div class="dm-ui-section-card">
          <div class="dm-ui-section-title">Live Demo Badge (D)</div>
          <div class="dm-ui-field">
            <label class="dm-ui-label">Demo URL</label>
            <input class="dm-ui-input dm-ui-mono" name="demoUrl" type="text" value="${escapeHtml(slide.demoUrl || "")}" placeholder="/app/demo or https://..." />
          </div>
          <div class="dm-ui-field" style="margin-bottom:0">
            <label class="dm-ui-label">Demo Label</label>
            <input class="dm-ui-input" name="demoLabel" type="text" value="${escapeHtml(slide.demoLabel || "")}" placeholder="Open Live Console" />
          </div>
        </div>
        <div class="dm-ui-field">
          <label class="dm-ui-label">Speaker Notes (N)</label>
          <textarea class="dm-ui-textarea" name="notes" style="min-height:150px" placeholder="Presenter talking points (also exported to PPTX speaker notes)...">${escapeHtml(slide.notes || "")}</textarea>
        </div>
        <button type="submit" class="dm-ui-btn dm-ui-btn--primary" style="width:100%">Save Slide Metadata</button>
      </form>
    `;

    const form = this.inspectorBodyEl.querySelector("[data-form='slide-meta']") as HTMLFormElement;
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const submitBtn = form.querySelector("button[type='submit']") as HTMLButtonElement;
      const title = (form.elements.namedItem("title") as HTMLInputElement).value.trim();
      const section = (form.elements.namedItem("section") as HTMLInputElement).value.trim();
      const hidden = (form.elements.namedItem("hidden") as HTMLInputElement).checked;
      const demoUrl = (form.elements.namedItem("demoUrl") as HTMLInputElement).value.trim();
      const demoLabel = (form.elements.namedItem("demoLabel") as HTMLInputElement).value.trim();
      const notes = (form.elements.namedItem("notes") as HTMLTextAreaElement).value;

      submitBtn.disabled = true;
      submitBtn.textContent = "Saving...";
      try {
        const res = await updateSlide(this.deck.manifest.slug, slide.id, {
          title: title || slide.title,
          section,
          hidden,
          demoUrl,
          demoLabel,
          notes,
          baseRevision: slide.revision,
        });
        Object.assign(slide, res.slide);
        this.syncManifestSlides(res.manifest);
        this.renderFilmstrip();
        this.renderActiveSlide();
        this.opts.onDeckChanged(this.deck, this.activeIndex);
        this.opts.onNotify("Slide metadata updated", "success");
      } catch (err) {
        this.opts.onNotify(
          err instanceof Error ? err.message : "Failed to update slide metadata",
          "error",
        );
      } finally {
        if (submitBtn.isConnected) {
          submitBtn.disabled = false;
          submitBtn.textContent = "Save Slide Metadata";
        }
      }
    });
  }

  private renderThemeTweaksTab(): void {
    const effectiveToken = (key: string, fallback: string): string =>
      this.draftTokens[key] || this.currentThemeTokens[key] || fallback;

    const radiusRaw = effectiveToken("--dm-radius", "22px");
    const radiusNum = Math.max(0, Math.min(44, parseInt(radiusRaw, 10) || 22));

    this.inspectorBodyEl.innerHTML = `
      <div class="dm-ui-field">
        <label class="dm-ui-label">Theme</label>
        <select class="dm-ui-select" data-theme="select">
          ${
            this.themes.length > 0
              ? this.themes
                  .map(
                    (t) =>
                      `<option value="${escapeHtml(t.name)}" ${
                        t.name === this.draftTheme ? "selected" : ""
                      }>${escapeHtml(t.label)} (${t.colorScheme})</option>`,
                  )
                  .join("")
              : `<option value="${escapeHtml(this.draftTheme)}">${escapeHtml(this.draftTheme)}</option>`
          }
        </select>
      </div>

      <div class="dm-ui-section-card">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px">
          <div class="dm-ui-section-title" style="margin:0">Color Tokens</div>
          <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--ghost" data-theme="reset">Reset</button>
        </div>
        ${THEME_TOKEN_COLORS.map(({ key, label, fallback }) => {
          const val = effectiveToken(key, fallback);
          const hexVal = /^#[0-9a-fA-F]{6}$/.test(val) ? val : fallback;
          return `
            <div class="dm-ui-color-row">
              <div>
                <div style="font-size:12.5px;font-weight:600;color:var(--dm-ui-text)">${escapeHtml(label)}</div>
                <div class="dm-ui-mono" style="font-size:10.5px;color:var(--dm-ui-text-subtle)">${escapeHtml(key)}</div>
              </div>
              <div class="dm-ui-color-input-group">
                <input class="dm-ui-color-swatch" type="color" value="${escapeHtml(hexVal)}" data-token-picker="${escapeHtml(key)}" />
                <input class="dm-ui-input dm-ui-mono" style="font-size:11.5px;padding:6px 7px" type="text" value="${escapeHtml(val)}" data-token-text="${escapeHtml(key)}" />
              </div>
            </div>
          `;
        }).join("")}
        <div class="dm-ui-field" style="margin-top:12px;margin-bottom:0">
          <label class="dm-ui-label">
            <span>Card Radius (--dm-radius)</span>
            <span class="dm-ui-mono" data-theme="radius-label">${radiusNum}px</span>
          </label>
          <input type="range" min="0" max="44" value="${radiusNum}" data-theme="radius-slider" />
        </div>
      </div>

      <div class="dm-ui-section-card">
        <div class="dm-ui-section-title">Deck &amp; Brand</div>
        <div class="dm-ui-field">
          <label class="dm-ui-label">Deck Title</label>
          <input class="dm-ui-input" data-theme="deck-title" value="${escapeHtml(this.deck.manifest.title)}" />
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
          <div class="dm-ui-field">
            <label class="dm-ui-label">Brand Name</label>
            <input class="dm-ui-input" data-theme="brand-name" value="${escapeHtml(this.deck.manifest.brand.name)}" />
          </div>
          <div class="dm-ui-field">
            <label class="dm-ui-label">Brand Sublabel</label>
            <input class="dm-ui-input" data-theme="brand-sub" value="${escapeHtml(this.deck.manifest.brand.sublabel)}" />
          </div>
        </div>
        <div class="dm-ui-field" style="margin-bottom:0">
          <label class="dm-ui-label">Custom Deck CSS</label>
          <textarea class="dm-ui-textarea dm-ui-mono" style="min-height:92px;font-size:11.5px" data-theme="deck-css" placeholder=".slide .h1 { letter-spacing: -0.04em; }">${escapeHtml(this.draftDeckCss)}</textarea>
        </div>
      </div>

      <button type="button" class="dm-ui-btn dm-ui-btn--primary" style="width:100%" data-theme="save">Save Theme &amp; Tweaks</button>
    `;

    const themeSelect = this.inspectorBodyEl.querySelector("[data-theme='select']") as HTMLSelectElement;
    themeSelect.addEventListener("change", async () => {
      const nextTheme = themeSelect.value;
      this.draftTheme = nextTheme;
      try {
        const res = await getTheme(nextTheme);
        this.deck.themeCss = res.css;
        this.deck.themeManifest = res.manifest;
        this.currentThemeTokens = { ...(res.manifest.tokens || {}) };
        applyDeckStylesToDocument(this.deck.themeCss, this.draftTokens, this.draftDeckCss);
        this.renderInspectorBody();
      } catch (err) {
        this.opts.onNotify(err instanceof Error ? err.message : "Failed to preview theme", "error");
      }
    });

    this.inspectorBodyEl.querySelectorAll<HTMLInputElement>("[data-token-picker]").forEach((picker) => {
      const key = picker.dataset.tokenPicker!;
      const textInput = this.inspectorBodyEl.querySelector(
        `[data-token-text="${key}"]`,
      ) as HTMLInputElement;
      picker.addEventListener("input", () => {
        this.draftTokens[key] = picker.value;
        textInput.value = picker.value;
        applyDeckStylesToDocument(this.deck.themeCss, this.draftTokens, this.draftDeckCss);
      });
      textInput.addEventListener("input", () => {
        this.draftTokens[key] = textInput.value.trim();
        if (/^#[0-9a-fA-F]{6}$/.test(textInput.value.trim())) {
          picker.value = textInput.value.trim();
        }
        applyDeckStylesToDocument(this.deck.themeCss, this.draftTokens, this.draftDeckCss);
      });
    });

    const radiusSlider = this.inspectorBodyEl.querySelector("[data-theme='radius-slider']") as HTMLInputElement;
    const radiusLabel = this.inspectorBodyEl.querySelector("[data-theme='radius-label']") as HTMLElement;
    radiusSlider.addEventListener("input", () => {
      const px = `${radiusSlider.value}px`;
      radiusLabel.textContent = px;
      this.draftTokens["--dm-radius"] = px;
      applyDeckStylesToDocument(this.deck.themeCss, this.draftTokens, this.draftDeckCss);
    });

    const deckCssInput = this.inspectorBodyEl.querySelector("[data-theme='deck-css']") as HTMLTextAreaElement;
    deckCssInput.addEventListener("input", () => {
      this.draftDeckCss = deckCssInput.value;
      applyDeckStylesToDocument(this.deck.themeCss, this.draftTokens, this.draftDeckCss);
    });

    this.inspectorBodyEl.querySelector("[data-theme='reset']")?.addEventListener("click", () => {
      this.draftTokens = {};
      applyDeckStylesToDocument(this.deck.themeCss, this.draftTokens, this.draftDeckCss);
      this.renderInspectorBody();
    });

    const saveBtn = this.inspectorBodyEl.querySelector("[data-theme='save']") as HTMLButtonElement;
    saveBtn.addEventListener("click", async () => {
      const titleInput = this.inspectorBodyEl.querySelector("[data-theme='deck-title']") as HTMLInputElement;
      const brandNameInput = this.inspectorBodyEl.querySelector("[data-theme='brand-name']") as HTMLInputElement;
      const brandSubInput = this.inspectorBodyEl.querySelector("[data-theme='brand-sub']") as HTMLInputElement;

      const cleanTokens: Record<string, string> = {};
      for (const [k, v] of Object.entries(this.draftTokens)) {
        if (v && v.trim()) cleanTokens[k] = v.trim();
      }

      saveBtn.disabled = true;
      saveBtn.textContent = "Saving...";
      try {
        const res = await updateDeck(this.deck.manifest.slug, {
          title: titleInput.value.trim() || this.deck.manifest.title,
          theme: this.draftTheme,
          tokens: cleanTokens,
          deckCss: this.draftDeckCss,
          brand: {
            ...this.deck.manifest.brand,
            name: brandNameInput.value.trim(),
            sublabel: brandSubInput.value.trim(),
          },
        });
        this.deck.manifest = res.manifest;
        this.deck.themeCss = res.themeCss;
        this.deck.deckCss = res.deckCss;
        this.draftTokens = { ...(res.manifest.tokens || {}) };
        applyDeckStylesToDocument(this.deck.themeCss, this.draftTokens, this.draftDeckCss);
        this.renderAll();
        this.opts.onDeckChanged(this.deck, this.activeIndex);
        this.opts.onNotify("Theme & tweaks saved", "success");
      } catch (err) {
        this.opts.onNotify(
          err instanceof Error ? err.message : "Failed to save theme tweaks",
          "error",
        );
      } finally {
        if (saveBtn.isConnected) {
          saveBtn.disabled = false;
          saveBtn.textContent = "Save Theme & Tweaks";
        }
      }
    });
  }

  private renderCommentsTab(): void {
    const slide = this.activeSlide;
    renderCommentsInspectorPanel({
      container: this.inspectorBodyEl,
      comments: this.deck.comments,
      slides: this.deck.slides,
      currentSlideId: slide?.id || "",
      selectedCommentId: this.selectedCommentId,
      filter: this.commentFilter,
      pinMode: this.opts.pinMode,
      showPins: this.showPins,
      onFilterChange: (next) => {
        this.commentFilter = next;
        this.renderCommentsTab();
      },
      onTogglePinMode: () => {
        this.opts.onPinModeToggle();
      },
      onToggleShowPins: () => {
        this.showPins = !this.showPins;
        this.syncCommentsOverlay();
      },
      onSelectComment: (comment) => {
        this.selectComment(comment);
      },
      onResolveToggle: async (comment) => {
        const event = new CustomEvent("dm-comment-resolve", { detail: comment });
        this.rootEl.dispatchEvent(event);
      },
      onDeleteComment: async (comment) => {
        const event = new CustomEvent("dm-comment-delete", { detail: comment });
        this.rootEl.dispatchEvent(event);
      },
      onCopyAiPrompt: async () => {
        const event = new CustomEvent("dm-comment-copy-ai");
        this.rootEl.dispatchEvent(event);
      },
    });
  }

  onCommentAction(
    handlers: {
      onResolveToggle: (comment: InlineComment) => Promise<void>;
      onDeleteComment: (comment: InlineComment) => Promise<void>;
      onCopyAiPrompt: () => Promise<void>;
    },
  ): void {
    this.rootEl.addEventListener("dm-comment-resolve", (e) => {
      void handlers.onResolveToggle((e as CustomEvent<InlineComment>).detail);
    });
    this.rootEl.addEventListener("dm-comment-delete", (e) => {
      void handlers.onDeleteComment((e as CustomEvent<InlineComment>).detail);
    });
    this.rootEl.addEventListener("dm-comment-copy-ai", () => {
      void handlers.onCopyAiPrompt();
    });
  }

  private confirmAction(title: string, message: string): Promise<boolean> {
    return new Promise((resolve) => {
      const backdrop = document.createElement("div");
      backdrop.className = "dm-ui-modal-backdrop";
      backdrop.innerHTML = `
        <div class="dm-ui-modal" style="width:min(420px,100%)">
          <div class="dm-ui-modal-header">
            <h3 class="dm-ui-modal-title">${escapeHtml(title)}</h3>
          </div>
          <div class="dm-ui-modal-body">
            <p class="dm-ui-hint" style="margin:0;color:var(--dm-ui-text-secondary);font-size:13.5px">${escapeHtml(message)}</p>
          </div>
          <div class="dm-ui-modal-footer">
            <button type="button" class="dm-ui-btn dm-ui-btn--sm" data-no>Cancel</button>
            <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--danger" data-yes>Delete</button>
          </div>
        </div>
      `;
      document.body.appendChild(backdrop);
      backdrop.querySelector("[data-no]")?.addEventListener("click", () => {
        backdrop.remove();
        resolve(false);
      });
      backdrop.querySelector("[data-yes]")?.addEventListener("click", () => {
        backdrop.remove();
        resolve(true);
      });
    });
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void this.flushSlideHtmlSave(true);
    }
  };
}
