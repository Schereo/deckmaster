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
  finishSlideCounters,
  playSlideAnimations,
  prepareSlideAnimations,
  resetSlideAnimations,
  stripRuntimeAnimationArtifacts,
} from "../animations.js";
import {
  addSlide,
  ApiError,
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
import { isAgentPresence, presenceInitials } from "../collab.js";
import {
  createSlideFrame,
  holeClipPath,
  isElementNode,
  setActiveDeckStyles,
  type SlideFrame,
  updateSlideFrame,
} from "../slide-frame.js";
import { bindThemeToggleButton } from "../ui-theme.js";
import { icon } from "../ui/icons.js";
import { toggleMenu } from "../ui/menu.js";
import { enhanceModal } from "../ui/modal.js";
import {
  CommentsOverlayController,
  renderCommentsInspectorPanel,
} from "./comments.js";
import { describeDiff, diffSlideHtml, elementAtPath, type SlideDiff } from "./remote-changes.js";

/** How long changed elements and slides stay highlighted after a remote edit. */
const REMOTE_HIGHLIGHT_MS = 6000;
const FOLLOW_AGENT_KEY = "decktron.followAgent";

function readFollowAgent(): boolean {
  try {
    return window.localStorage.getItem(FOLLOW_AGENT_KEY) !== "0";
  } catch {
    return true;
  }
}

function writeFollowAgent(on: boolean): void {
  try {
    window.localStorage.setItem(FOLLOW_AGENT_KEY, on ? "1" : "0");
  } catch {
    // Not remembered in private windows; the toggle still works for this tab.
  }
}

function avatarClass(user: PresenceUser, size: "xs" | "sm"): string {
  return `dm-ui-avatar dm-ui-avatar--${size}${isAgentPresence(user) ? " dm-ui-avatar--agent" : ""}`;
}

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
    description: "Headline and one sentence of promise. Nothing else.",
    defaultTitle: "Presentation Title",
    html: `<div class="content">
  <div class="fill">
    <h1 class="h1" style="max-width: 1380px;">Slides your team can edit as code</h1>
    <p class="sub">One sentence: what the audience should believe after the talk.</p>
  </div>
</div>`,
  },
  {
    id: "statement",
    name: "Statement",
    description: "One claim set large. For the turning points of the story.",
    defaultTitle: "Key Claim",
    html: `<div class="content">
  <div class="fill">
    <h2 class="statement">Review comments now land on the exact element, so revisions take <em>one pass</em> instead of three.</h2>
    <p class="sub">Back the claim with the one fact the audience will remember.</p>
  </div>
</div>`,
  },
  {
    id: "claim-evidence",
    name: "Claim and evidence",
    description: "Asymmetric split: the claim left, two or three supporting points right.",
    defaultTitle: "Claim and Evidence",
    html: `<div class="content">
  <div class="split">
    <h2 class="statement" style="font-size: 72px;">Generated decks look alike because they reuse the same three-card row.</h2>
    <ul class="rules">
      <li><strong>Lead with the claim</strong><p>The headline says what the slide proves, not what it is about.</p></li>
      <li><strong>Support it</strong><p>Two or three points, separated by space and hairlines instead of boxes.</p></li>
      <li><strong>Vary the shape</strong><p>The next slide uses a different layout family.</p></li>
    </ul>
  </div>
</div>`,
  },
  {
    id: "before-after",
    name: "Before and after",
    description: "Two columns divided by a hairline; color marks only the new state.",
    defaultTitle: "Before and After",
    html: `<div class="content">
  <h2 class="h2">Editing moved from the slide tool into the review loop.</h2>
  <div class="grid-2 fill" style="column-gap: 0;">
    <div style="padding-right: 64px;">
      <p class="lead muted" style="margin: 0 0 18px;">Before</p>
      <ul class="rules">
        <li><p>Every change is a drag-and-drop session.</p></li>
        <li><p>Screenshots go stale between builds.</p></li>
        <li><p>Feedback lives in a separate chat.</p></li>
      </ul>
    </div>
    <div style="padding-left: 64px; border-left: 1px solid var(--dm-line);">
      <p class="lead" style="margin: 0 0 18px; color: var(--dm-accent);">After</p>
      <ul class="rules">
        <li><p>Edits are HTML an agent can make.</p></li>
        <li><p>Screenshots are assets next to the slide.</p></li>
        <li><p>Comments are pinned to the element.</p></li>
      </ul>
    </div>
  </div>
</div>`,
  },
  {
    id: "big-number",
    name: "Big number",
    description: "One figure with the context that makes it matter.",
    defaultTitle: "Key Figure",
    html: `<div class="content">
  <div class="split wide">
    <div class="stat">
      <div class="v" style="font-size: 220px;">47%</div>
    </div>
    <div>
      <h2 class="h2">of review comments were about layout, not content.</h2>
      <p class="sub">Source and time frame go here, in one line.</p>
    </div>
  </div>
</div>`,
  },
  {
    id: "image-split",
    name: "Image and text",
    description: "Text beside a real image or screenshot from the deck's assets.",
    defaultTitle: "Product View",
    html: `<div class="content">
  <div class="split reverse">
    <figure class="figure">
      <div class="figure-placeholder">Upload an image or generate one, then insert it here</div>
    </figure>
    <div>
      <h2 class="h2">Show the real thing instead of describing it.</h2>
      <p class="sub">A screenshot or photo carries more than three bullet points.</p>
    </div>
  </div>
</div>`,
  },
  {
    id: "callout",
    name: "Quote",
    description: "A real quote with attribution.",
    defaultTitle: "Quote",
    html: `<div class="content">
  <div class="fill">
    <blockquote class="callout">
      “We stopped polishing slides and started fixing the argument.”
      <cite class="cite">Name, role, organisation</cite>
    </blockquote>
  </div>
</div>`,
  },
  {
    id: "closing",
    name: "Closing",
    description: "The one action you want from the audience.",
    defaultTitle: "Next Step",
    html: `<div class="content">
  <div class="closing">
    <h2>Try it on your next deck.</h2>
    <p class="sub">Questions or feedback: pin a comment directly on any slide.</p>
    <div class="run"><b>$</b><span>npx decktron serve --open</span></div>
  </div>
</div>`,
  },
];

const THEME_TOKEN_COLORS: Array<{ key: string; label: string; fallback: string }> = [
  { key: "--dm-bg", label: "Background", fallback: "#0B1830" },
  { key: "--dm-ink", label: "Primary ink", fallback: "#FFFFFF" },
  { key: "--dm-accent", label: "Accent 1", fallback: "#7DD3FC" },
  { key: "--dm-accent-2", label: "Accent 2", fallback: "#E879F9" },
  { key: "--dm-warn", label: "Highlight", fallback: "#FCD34D" },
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
  onExitToDashboard: () => void;
  onDeckChanged: (deck: FullDeckPayload, activeIndex: number) => void;
  onExportPptx: () => Promise<void>;
  onExportPdf: () => void;
  onExportHtml: () => void;
  onNotify: (msg: string, kind?: "info" | "success" | "error") => void;
  onRequireAuth: () => Promise<boolean>;
}

type InspectorTab = "slide" | "theme" | "comments";

const CLOSE_BUTTON = `<button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--icon dm-ui-btn--ghost" aria-label="Close" data-close>${icon("x")}</button>`;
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
  private pinMode: boolean;
  private selectedCommentId: string | null = null;
  private draggedSlideId: string | null = null;

  private rootEl: HTMLDivElement;
  private filmstripEl!: HTMLElement;
  private filmstripListEl!: HTMLElement;
  private canvasWrapEl!: HTMLElement;
  private canvasFrameEl!: HTMLElement;
  private stageEl!: HTMLElement;
  /** The canvas: one sandboxed frame, updated in place as slides change. */
  private canvasFrame: SlideFrame | null = null;
  /** The slide's root element inside the canvas frame. */
  private currentSlideEl: HTMLElement | null = null;
  /** Transparent layer over the canvas that turns pointer input into edits. */
  private guardEl!: HTMLElement;
  private editObserver: MutationObserver;
  private editSizeObserver: ResizeObserver;
  /** Filmstrip rows by slide id. Kept across renders so frames are not rebuilt. */
  private thumbItems = new Map<string, { item: HTMLElement; frame: SlideFrame }>();
  private inspectorBodyEl!: HTMLElement;
  private saveStatusEl!: HTMLElement;
  private livePillEl!: HTMLElement;
  private topAvatarsEl!: HTMLElement;
  private collabBannerEl!: HTMLElement;
  private agentBarEl!: HTMLElement;
  /** Jump to the slide the AI agent works on, and show its edits there. */
  private followAgent = readFollowAgent();
  private lastAgentSlideId: string | null = null;
  /** The agent's latest change, shown in the agent bar for a while. */
  private lastAgentChange: { slideId: string; text: string; at: number } | null = null;
  private remoteHighlightTimer: number | null = null;
  private agentBarTimer: number | null = null;
  private pinBtnEl!: HTMLButtonElement;
  private assetInputEl!: HTMLInputElement;
  private formatColorInputEl!: HTMLInputElement;
  private resizeObserver: ResizeObserver;
  private thumbObserver: ResizeObserver;
  private unsubThemeToggle: (() => void) | null = null;
  private presenceUsers: PresenceUser[] = [];
  private collabSessionId: string | null = null;
  private collabConnected = false;
  private conflictOpen = false;
  private destroyed = false;

  constructor(mountTarget: HTMLElement, opts: EditorStudioOptions) {
    this.opts = opts;
    this.deck = opts.deck;
    this.pinMode = opts.pinMode;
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

    // Typing happens inside the frame, where this document hears no events.
    // Changes to the text being edited are observed instead.
    this.editObserver = new MutationObserver((mutations) => {
      const active = this.activeEditableEl;
      if (!active) return;
      const edited = mutations.some(
        (m) =>
          !(
            m.type === "attributes" &&
            ((m.target === active && (m.attributeName === "class" || m.attributeName === "contenteditable")) ||
              // Highlights of remote edits come and go on their own.
              m.attributeName === "data-dm-remote")
          ),
      );
      if (edited) this.markSlideHtmlDirty();
      this.syncEditGuard();
    });
    this.editSizeObserver = new ResizeObserver(() => this.syncEditGuard());
    window.addEventListener("focus", this.handleWindowFocus);

    // Thumbnails scale to whatever width the filmstrip gives them.
    this.thumbObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const box = entry.target as HTMLElement;
        const stage = box.firstElementChild as HTMLElement | null;
        if (stage && box.clientWidth > 0) {
          stage.style.transform = `scale(${box.clientWidth / 1920})`;
        }
      }
    });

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

  applyRemoteSlideUpdate(
    remoteSlide: SlideWithHtml,
    remoteManifest?: DeckManifest,
    change: { source?: "agent"; previousHtml?: string } = {},
  ): void {
    if (this.destroyed) return;
    const idx = this.deck.slides.findIndex((s) => s.id === remoteSlide.id);
    if (idx < 0) return;

    const byAgent = change.source === "agent";
    const diff = diffSlideHtml(change.previousHtml ?? this.deck.slides[idx].html, remoteSlide.html);
    if (byAgent) {
      this.lastAgentChange = { slideId: remoteSlide.id, text: describeDiff(diff), at: Date.now() };
      this.renderAgentBar();
    }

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
    this.flashThumb(remoteSlide.id);
    if (isActive) {
      this.renderActiveSlide();
      if (this.activeTab === "slide") {
        this.renderInspectorBody();
      }
      this.highlightRemoteChanges(diff, byAgent);
      // The agent bar already says what the agent did; a toast per edit would pile up.
      if (!byAgent) this.opts.onNotify(`Slide "${remoteSlide.title}" synced from collaborator`, "info");
    } else if (byAgent && this.canFollowAgent()) {
      this.lastAgentSlideId = remoteSlide.id;
      void this.switchSlide(idx).then(() => {
        if (this.activeSlide?.id === remoteSlide.id) this.highlightRemoteChanges(diff, true);
      });
    }
  }

  /** After a remote slide was added and the deck reloaded: point at it, and follow the agent there. */
  noteRemoteSlideCreated(slideId: string, source?: "agent"): void {
    if (this.destroyed) return;
    const idx = this.deck.slides.findIndex((s) => s.id === slideId);
    if (idx < 0) return;
    this.flashThumb(slideId);
    if (source !== "agent") return;
    this.lastAgentChange = { slideId, text: "added this slide", at: Date.now() };
    this.renderAgentBar();
    const whole: SlideDiff = { changes: [], added: 0, changed: 0, removed: 0, rewritten: true };
    if (idx === this.activeIndex) {
      this.highlightRemoteChanges(whole, true);
    } else if (this.canFollowAgent()) {
      this.lastAgentSlideId = slideId;
      void this.switchSlide(idx).then(() => {
        if (this.activeSlide?.id === slideId) this.highlightRemoteChanges(whole, true);
      });
    }
  }

  /** Outlines what a remote edit added or changed on the canvas, then fades it out. */
  private highlightRemoteChanges(diff: SlideDiff, byAgent: boolean): void {
    const root = this.canvasFrame?.root;
    if (!root) return;
    this.clearRemoteHighlights();
    if (diff.rewritten) {
      root.setAttribute("data-dm-remote", "slide");
    } else {
      for (const change of diff.changes) {
        const el = elementAtPath(root, change.path);
        if (el) el.setAttribute("data-dm-remote", change.kind);
      }
    }
    root.toggleAttribute("data-dm-remote-agent", byAgent);
    this.remoteHighlightTimer = window.setTimeout(() => this.clearRemoteHighlights(), REMOTE_HIGHLIGHT_MS);
  }

  private clearRemoteHighlights(): void {
    if (this.remoteHighlightTimer !== null) {
      window.clearTimeout(this.remoteHighlightTimer);
      this.remoteHighlightTimer = null;
    }
    const root = this.canvasFrame?.root;
    if (!root) return;
    root.removeAttribute("data-dm-remote-agent");
    root.removeAttribute("data-dm-remote");
    root.querySelectorAll("[data-dm-remote]").forEach((el) => el.removeAttribute("data-dm-remote"));
  }

  private flashThumb(slideId: string): void {
    const item = this.thumbItems.get(slideId)?.item;
    if (!item) return;
    item.removeAttribute("data-remote-changed");
    // Restarts the animation when the same slide changes again.
    void item.offsetWidth;
    item.setAttribute("data-remote-changed", "");
    window.setTimeout(() => item.removeAttribute("data-remote-changed"), REMOTE_HIGHLIGHT_MS);
  }

  private getAgentPresence(): PresenceUser | undefined {
    return this.getOtherPresenceUsers().find(isAgentPresence);
  }

  /** Following never pulls the slide away from someone who is typing or has unsaved edits. */
  private canFollowAgent(): boolean {
    return (
      this.followAgent &&
      !this.destroyed &&
      this.saveStatus !== "dirty" &&
      this.activeEditableEl === null &&
      !this.conflictOpen
    );
  }

  private followAgentNow(): void {
    const agent = this.getAgentPresence();
    if (!agent?.slideId || !this.canFollowAgent()) return;
    const idx = this.deck.slides.findIndex((s) => s.id === agent.slideId);
    if (idx >= 0 && idx !== this.activeIndex) void this.switchSlide(idx);
  }

  private renderAgentBar(): void {
    if (!this.agentBarEl || this.destroyed) return;
    if (this.agentBarTimer !== null) {
      window.clearTimeout(this.agentBarTimer);
      this.agentBarTimer = null;
    }
    const agent = this.getAgentPresence();
    const recent =
      this.lastAgentChange && Date.now() - this.lastAgentChange.at < 30_000 ? this.lastAgentChange : null;
    if (!agent && !recent) {
      this.agentBarEl.hidden = true;
      this.agentBarEl.innerHTML = "";
      return;
    }
    const slideLink = (slideId: string | null | undefined): string => {
      const idx = slideId ? this.deck.slides.findIndex((s) => s.id === slideId) : -1;
      if (idx < 0) return "";
      const slide = this.deck.slides[idx];
      const here = idx === this.activeIndex;
      return `<button type="button" class="dm-ui-agent-slide${here ? " is-here" : ""}" data-agent-slide="${escapeHtml(
        slide.id,
      )}" ${here ? 'aria-current="true"' : ""} data-tip="${here ? "Shown on the canvas" : "Go to this slide"}">Slide ${
        idx + 1
      }<span>${escapeHtml(slide.title)}</span></button>`;
    };
    const working = agent ? `<b>${escapeHtml(agent.activity || "Working")}</b>${slideLink(agent.slideId)}` : "<b>Finished</b>";
    const change = recent
      ? `<span class="dm-ui-agent-change">Last change: ${
          recent.slideId !== agent?.slideId ? `${slideLink(recent.slideId)} ` : ""
        }${escapeHtml(recent.text)}</span>`
      : "";
    this.agentBarEl.hidden = false;
    this.agentBarEl.classList.toggle("is-idle", !agent);
    this.agentBarEl.innerHTML = `
      <span class="dm-ui-avatar dm-ui-avatar--sm dm-ui-avatar--agent${agent ? " is-working" : ""}" aria-hidden="true">AI</span>
      <span class="dm-ui-agent-now">${working}</span>
      ${change}
      <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--ghost dm-ui-agent-follow${
        this.followAgent ? " is-active" : ""
      }" data-agent="follow" aria-pressed="${this.followAgent}" data-tip="Jump to the slide the agent works on" data-tip-pos="bottom" data-tip-align="end">${icon(
        "play",
        12,
      )}Follow agent</button>
    `;
    // The "last change" line ages out on its own, also when no event follows.
    if (recent) {
      this.agentBarTimer = window.setTimeout(() => this.renderAgentBar(), 30_000 - (Date.now() - recent.at) + 50);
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
            `<span class="${avatarClass(u, "xs")}" style="background:${escapeHtml(
              u.color,
            )}" title="${escapeHtml(isAgentPresence(u) ? `${u.name}: ${u.activity || "working"}` : `${u.name} (${u.mode})`)}">${escapeHtml(
              presenceInitials(u),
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
              const tip = isAgentPresence(u)
                ? `${u.name}${sIdx > 0 ? ` · Slide ${sIdx}` : ""} · ${u.activity || "working"}`
                : `${u.name} (${u.role})${sIdx > 0 ? ` · Slide ${sIdx}` : ""} · ${u.mode}`;
              return `<span class="${avatarClass(u, "sm")}" style="background:${escapeHtml(
                u.color,
              )}" title="${escapeHtml(tip)}">${escapeHtml(presenceInitials(u))}</span>`;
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

    // The agent: what it does now, and following it to its slide.
    const agent = this.getAgentPresence();
    const agentSlideId = agent?.slideId ?? null;
    if (agentSlideId && agentSlideId !== this.lastAgentSlideId) {
      this.lastAgentSlideId = agentSlideId;
      this.followAgentNow();
    } else if (!agent) {
      this.lastAgentSlideId = null;
    }
    this.renderAgentBar();
  }

  private updateCollabBanner(): void {
    if (!this.collabBannerEl) return;
    const activeId = this.activeSlide?.id;
    // The agent has its own bar.
    const onActive = activeId
      ? this.getOtherPresenceUsers().filter((u) => u.slideId === activeId && !isAgentPresence(u))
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
          )}">${escapeHtml(presenceInitials(u))}</span>`,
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
      <span><b>${names}</b> ${verb}</span>
    `;
  }

  setPinMode(enabled: boolean): void {
    this.pinMode = enabled;
    this.pinBtnEl.classList.toggle("is-active", enabled);
    this.pinBtnEl.setAttribute("aria-pressed", String(enabled));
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
    if (this.currentSlideEl) {
      resetSlideAnimations(this.currentSlideEl);
    }
    this.unsubThemeToggle?.();
    this.unsubThemeToggle = null;
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.resizeObserver.disconnect();
    this.thumbObserver.disconnect();
    this.editObserver.disconnect();
    this.editSizeObserver.disconnect();
    window.removeEventListener("keydown", this.handleKeyDown);
    window.removeEventListener("focus", this.handleWindowFocus);
    if (this.remoteHighlightTimer !== null) window.clearTimeout(this.remoteHighlightTimer);
    if (this.agentBarTimer !== null) window.clearTimeout(this.agentBarTimer);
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
    const tool = (cmd: string, label: string, content: string): string =>
      `<button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--icon dm-ui-btn--ghost" data-fmt="${cmd}" data-tip="${label}" data-tip-pos="bottom" aria-label="${label}">${content}</button>`;

    this.rootEl.innerHTML = `
      <header class="dm-ui-studio-topbar">
        <div class="dm-ui-studio-top-group">
          <button type="button" class="dm-ui-btn dm-ui-btn--icon dm-ui-btn--ghost" data-top="home" data-tip="All decks" data-tip-pos="bottom" data-tip-align="start" aria-label="All decks">${icon("arrow-left")}</button>
          <span class="dm-ui-studio-deck-title" data-top="title"></span>
          <span class="dm-ui-save-status is-saved" role="status" data-top="save-status">Saved</span>
          <span class="dm-ui-live-pill" data-top="live" style="display:none" data-tip="Live collaboration is connected" data-tip-pos="bottom">
            <span class="dm-ui-live-dot"></span>Live
          </span>
        </div>
        <div class="dm-ui-studio-top-group">
          <div class="dm-ui-avatar-stack" data-top="avatars"></div>
          ${
            this.opts.isAdmin && this.opts.onOpenInvite
              ? `<button type="button" class="dm-ui-btn dm-ui-btn--ghost" data-top="invite" data-tip="Invite by email or link" data-tip-pos="bottom">${icon("plus")}Invite</button>`
              : ""
          }
          <button type="button" class="dm-ui-btn dm-ui-btn--ghost" data-top="pin-mode" data-tip="Pin feedback on the slide · C" data-tip-pos="bottom" aria-pressed="false">${icon("comment")}Comment</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--ghost" data-top="raw-html" data-tip="Edit this slide’s markup" data-tip-pos="bottom">${icon("code")}HTML</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--ghost" data-top="export">${icon("download")}Export${icon("chevron-down", 13)}</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--icon dm-ui-btn--ghost" data-top="theme" data-tip-pos="bottom"></button>
          <span class="dm-ui-topbar-sep"></span>
          <button type="button" class="dm-ui-btn" data-top="save" data-tip="Save now · ⌘/Ctrl S" data-tip-pos="bottom">Save</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--primary" data-top="present">${icon("play", 14)}Present</button>
        </div>
      </header>
      <div class="dm-ui-studio-workspace">
        <aside class="dm-ui-filmstrip" data-el="filmstrip" aria-label="Slides">
          <div class="dm-ui-filmstrip-head">
            <span class="dm-ui-filmstrip-title dm-ui-filmstrip-hideable">Slides <span class="dm-ui-filmstrip-count" data-el="slide-count"></span></span>
            <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--icon dm-ui-btn--ghost" data-film="collapse" data-tip="Hide slide list" data-tip-pos="bottom" data-tip-align="start" aria-label="Hide slide list" aria-expanded="true">${icon("sidebar")}</button>
          </div>
          <div class="dm-ui-filmstrip-list dm-ui-filmstrip-hideable" data-el="filmstrip-list"></div>
          <div class="dm-ui-filmstrip-foot dm-ui-filmstrip-hideable">
            <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--primary" data-film="add">${icon("plus", 14)}Add slide</button>
            <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--icon dm-ui-btn--ghost" data-film="dup" data-tip="Duplicate slide" aria-label="Duplicate slide">${icon("copy")}</button>
            <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--icon dm-ui-btn--ghost" data-film="upload" data-tip="Upload image" aria-label="Upload image">${icon("image")}</button>
            <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--icon dm-ui-btn--ghost dm-ui-btn--danger" data-film="del" data-tip="Delete slide" aria-label="Delete slide">${icon("trash")}</button>
            <input type="file" accept="image/*" hidden data-film="file-input" />
          </div>
        </aside>
        <main class="dm-ui-stage-area">
          <div class="dm-ui-formatbar" role="toolbar" aria-label="Text formatting" data-el="formatbar">
            ${tool("bold", "Bold", "<b>B</b>")}
            ${tool("italic", "Italic", "<i>I</i>")}
            ${tool("underline", "Underline", "<u>U</u>")}
            ${tool("code", "Inline code", icon("code"))}
            ${tool("link", "Link", icon("link"))}
            <span class="dm-ui-format-sep"></span>
            <label class="dm-ui-color-chip">
              <input type="color" value="#7DD3FC" aria-label="Text color" data-fmt="color" />
              <span>Color</span>
            </label>
            <span class="dm-ui-format-sep"></span>
            ${tool("size-down", "Smaller text", "A−")}
            ${tool("size-up", "Larger text", "A+")}
            <span class="dm-ui-format-sep"></span>
            ${tool("clear", "Clear formatting", icon("clear-format"))}
            <span class="dm-ui-format-sep"></span>
            <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--ghost" data-el="replay" data-tip="Replay animations" data-tip-pos="bottom" aria-label="Replay animations">${icon("play", 14)}Replay</button>
          </div>
          <div class="dm-ui-collab-banner" data-el="collab-banner" style="display:none"></div>
          <div class="dm-ui-agent-bar" data-el="agent-bar" role="status" aria-live="polite" hidden></div>
          <div class="dm-ui-canvas-wrap" data-el="canvas-wrap">
            <div class="dm-ui-canvas-frame" data-el="canvas-frame">
              <div class="dm-stage stage" data-el="stage"></div>
            </div>
          </div>
        </main>
        <aside class="dm-ui-inspector" aria-label="Inspector">
          <div class="dm-ui-tabs" role="tablist" data-el="tabs">
            <button type="button" class="dm-ui-tab is-active" role="tab" data-tab="slide">Slide</button>
            <button type="button" class="dm-ui-tab" role="tab" data-tab="theme">Design</button>
            <button type="button" class="dm-ui-tab" role="tab" data-tab="comments">Comments</button>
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
    this.agentBarEl = this.rootEl.querySelector("[data-el='agent-bar']") as HTMLElement;
    this.agentBarEl.addEventListener("click", (e) => {
      const target = e.target as HTMLElement;
      if (target.closest("[data-agent='follow']")) {
        this.followAgent = !this.followAgent;
        writeFollowAgent(this.followAgent);
        if (this.followAgent) this.followAgentNow();
        this.renderAgentBar();
        return;
      }
      const go = target.closest<HTMLElement>("[data-agent-slide]");
      const idx = go ? this.deck.slides.findIndex((s) => s.id === go.dataset.agentSlide) : -1;
      if (idx >= 0 && idx !== this.activeIndex) void this.switchSlide(idx);
    });
    this.pinBtnEl = this.rootEl.querySelector("[data-top='pin-mode']") as HTMLButtonElement;
    this.assetInputEl = this.rootEl.querySelector("[data-film='file-input']") as HTMLInputElement;
    this.formatColorInputEl = this.rootEl.querySelector("[data-fmt='color']") as HTMLInputElement;

    const titleEl = this.rootEl.querySelector("[data-top='title']") as HTMLElement;
    titleEl.textContent = this.deck.manifest.title;

    // Topbar bindings
    this.rootEl.querySelector("[data-top='home']")?.addEventListener("click", () => {
      // The view teardown flushes pending slide edits before the route changes.
      this.opts.onExitToDashboard();
    });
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
    const exportBtn = this.rootEl.querySelector("[data-top='export']") as HTMLButtonElement;
    exportBtn.addEventListener("click", () => {
      toggleMenu(
        exportBtn,
        [
          {
            label: "PDF",
            description: "Opens the 16:9 print layout",
            icon: "file",
            onSelect: () => this.opts.onExportPdf(),
          },
          {
            label: "PowerPoint",
            description: "Editable .pptx with speaker notes",
            icon: "download",
            onSelect: () => void this.opts.onExportPptx(),
          },
          {
            label: "Standalone HTML",
            description: "One self-contained file with assets",
            icon: "code",
            onSelect: () => this.opts.onExportHtml(),
          },
        ],
        { align: "end", minWidth: 260 },
      );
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
      const label = this.filmstripCollapsed ? "Show slide list" : "Hide slide list";
      collapseBtn.dataset.tip = label;
      collapseBtn.setAttribute("aria-label", label);
      collapseBtn.setAttribute("aria-expanded", String(!this.filmstripCollapsed));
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
    this.rootEl.querySelector("[data-el='replay']")?.addEventListener("click", () => {
      if (this.currentSlideEl) {
        this.clearActiveEditable();
        playSlideAnimations(this.currentSlideEl, { revealAllSteps: true });
      }
    });
    this.formatColorInputEl.addEventListener("input", () => {
      const doc = this.canvasFrame?.doc;
      if (!this.activeEditableEl || !doc) return;
      doc.execCommand("styleWithCSS", false, "true");
      doc.execCommand("foreColor", false, this.formatColorInputEl.value);
      this.markSlideHtmlDirty();
    });

    // Stage inline editing interactions
    // The slide sits in a frame that cannot run scripts, so pointer input over
    // it is taken by a guard layer here and resolved by hit-testing the frame.
    this.guardEl = document.createElement("div");
    this.guardEl.className = "dm-ui-edit-guard";
    this.stageEl.appendChild(this.guardEl);
    this.guardEl.addEventListener("pointermove", this.handleGuardMove);
    this.guardEl.addEventListener("pointerleave", this.handleGuardLeave);
    this.guardEl.addEventListener("click", this.handleGuardClick);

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
    this.setPinMode(this.pinMode);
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
      btn.setAttribute("aria-selected", String(tab === this.activeTab));
      if (tab === "comments") {
        btn.innerHTML = openCount > 0 ? `Comments<span class="dm-ui-num">${openCount}</span>` : "Comments";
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
      saving: "Saving…",
      error: "Couldn’t save",
    };
    this.saveStatusEl.textContent = labels[status];
  }

  private renderFilmstrip(): void {
    const countEl = this.rootEl.querySelector("[data-el='slide-count']");
    if (countEl) countEl.textContent = String(this.deck.slides.length);

    const openCountBySlide = new Map<string, number>();
    for (const c of this.deck.comments) {
      if (c.status === "open") {
        openCountBySlide.set(c.slideId, (openCountBySlide.get(c.slideId) ?? 0) + 1);
      }
    }

    // Rows are kept and updated in place. Rebuilding them would recreate every
    // thumbnail frame, and moving a frame in the DOM makes the browser reload it.
    const seen = new Set<string>();
    let cursor = this.filmstripListEl.firstElementChild;

    this.deck.slides.forEach((slide, index) => {
      let entry = this.thumbItems.get(slide.id);
      if (!entry) {
        entry = this.createThumbItem(slide, index);
        this.thumbItems.set(slide.id, entry);
      } else {
        updateSlideFrame(
          entry.frame,
          slide,
          index,
          this.deck.slides.length,
          this.deck.manifest,
          this.opts.token,
        );
      }
      seen.add(slide.id);

      const { item } = entry;
      const selected = index === this.activeIndex;
      item.className = `dm-ui-thumb-item${selected ? " is-selected" : ""}${
        slide.hidden ? " is-hidden-slide" : ""
      }`;
      item.setAttribute("aria-label", `Slide ${index + 1}: ${slide.title}${slide.hidden ? " (hidden)" : ""}`);
      if (selected) item.setAttribute("aria-current", "true");
      else item.removeAttribute("aria-current");

      (item.querySelector(".dm-ui-thumb-num") as HTMLElement).textContent = String(index + 1);
      const presence = item.querySelector<HTMLElement>("[data-slide-presence]");
      if (presence) this.populateThumbPresence(presence, slide.id);

      const commentCount = openCountBySlide.get(slide.id) ?? 0;
      (item.querySelector(".dm-ui-thumb-foot") as HTMLElement).innerHTML = `
        <span class="dm-ui-thumb-title" title="${escapeHtml(slide.title)}">${escapeHtml(slide.title)}</span>
        ${slide.hidden ? `<span class="dm-ui-thumb-flag" title="Hidden from the presentation">${icon("eye-off", 13)}</span>` : ""}
        ${commentCount > 0 ? `<span class="dm-ui-num" title="${commentCount} open comment${commentCount === 1 ? "" : "s"}">${commentCount}</span>` : ""}
      `;

      if (item === cursor) {
        cursor = cursor.nextElementSibling;
      } else {
        this.filmstripListEl.insertBefore(item, cursor);
        entry.frame.ensureWritten();
      }
    });

    for (const [slideId, entry] of this.thumbItems) {
      if (seen.has(slideId)) continue;
      const box = entry.item.querySelector(".dm-ui-thumb-box");
      if (box) this.thumbObserver.unobserve(box);
      entry.item.remove();
      this.thumbItems.delete(slideId);
    }
  }

  private createThumbItem(slide: SlideWithHtml, index: number): { item: HTMLElement; frame: SlideFrame } {
    const slideId = slide.id;
    // Rows outlive reorders, so handlers look the slide up instead of
    // remembering the position it had when the row was built.
    const indexNow = (): number => this.deck.slides.findIndex((s) => s.id === slideId);

    const item = document.createElement("div");
    item.draggable = true;
    item.tabIndex = 0;
    item.setAttribute("role", "button");
    item.dataset.slideId = slideId;

    const num = document.createElement("span");
    num.className = "dm-ui-thumb-num";

    const main = document.createElement("div");
    main.className = "dm-ui-thumb-main";

    const box = document.createElement("div");
    box.className = "dm-ui-thumb-box";
    const miniStage = document.createElement("div");
    miniStage.className = "dm-ui-thumb-stage";
    const frame = createSlideFrame(
      slide,
      index,
      this.deck.slides.length,
      this.deck.manifest,
      this.opts.token,
      { mode: "thumb", active: true },
    );
    miniStage.appendChild(frame.el);
    box.appendChild(miniStage);
    this.thumbObserver.observe(box);

    const presenceBadgeWrap = document.createElement("div");
    presenceBadgeWrap.className = "dm-ui-thumb-presence";
    presenceBadgeWrap.dataset.slidePresence = slideId;
    box.appendChild(presenceBadgeWrap);

    const foot = document.createElement("div");
    foot.className = "dm-ui-thumb-foot";

    main.appendChild(box);
    main.appendChild(foot);
    item.appendChild(num);
    item.appendChild(main);

    item.addEventListener("keydown", (e) => {
      if (e.target !== item) return;
      const index = indexNow();
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        if (index !== this.activeIndex) void this.switchSlide(index, true);
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const next = index + (e.key === "ArrowDown" ? 1 : -1);
        if (next >= 0 && next < this.deck.slides.length) void this.switchSlide(next, true);
      }
    });

    item.addEventListener("click", () => {
      const index = indexNow();
      if (index >= 0 && index !== this.activeIndex) {
        void this.switchSlide(index);
      }
    });

    item.addEventListener("dragstart", (e) => {
      this.draggedSlideId = slideId;
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", slideId);
      }
    });

    item.addEventListener("dragover", (e) => {
      e.preventDefault();
      if (this.draggedSlideId && this.draggedSlideId !== slideId) {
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
      if (sourceId && sourceId !== slideId) {
        void this.handleReorder(sourceId, slideId);
      }
    });

    item.addEventListener("dragend", () => {
      this.draggedSlideId = null;
      this.filmstripListEl
        .querySelectorAll(".is-drag-over")
        .forEach((n) => n.classList.remove("is-drag-over"));
    });

    return { item, frame };
  }

  private renderActiveSlide(): void {
    if (this.currentSlideEl) {
      resetSlideAnimations(this.currentSlideEl);
    }
    this.clearActiveEditable();
    const slide = this.activeSlide;
    if (!slide) {
      this.canvasFrame?.el.remove();
      this.canvasFrame = null;
      this.currentSlideEl = null;
      return;
    }

    if (!this.canvasFrame) {
      const frame = createSlideFrame(
        slide,
        this.activeIndex,
        this.deck.slides.length,
        this.deck.manifest,
        this.opts.token,
        { mode: "edit", active: true },
      );
      frame.el.classList.add("dm-slide--live");
      frame.onContent(() => {
        const root = frame.root;
        this.currentSlideEl = root;
        // Every time a slide is drawn on the canvas, its entrance plays once
        // with all steps revealed, so the editor shows the finished slide.
        if (root) {
          prepareSlideAnimations(root);
          playSlideAnimations(root, { revealAllSteps: true });
        }
        // Where the browser runs it, Ctrl/Cmd+S also works while typing on the slide.
        frame.doc?.addEventListener("keydown", this.handleKeyDown);
        this.syncCommentsOverlay();
      });
      this.canvasFrame = frame;
      this.stageEl.insertBefore(frame.el, this.guardEl);
      frame.ensureWritten();
    } else {
      // Forced: typing changes the frame's DOM without touching the stored
      // markup, so "same markup as before" does not mean "nothing to redraw".
      updateSlideFrame(
        this.canvasFrame,
        slide,
        this.activeIndex,
        this.deck.slides.length,
        this.deck.manifest,
        this.opts.token,
        {},
        true,
      );
    }
    this.currentSlideEl = this.canvasFrame.root;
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
      surface: this.canvasFrame,
      slideId: slide?.id || "",
      comments: this.deck.comments,
      pinMode: this.pinMode,
      showPins: this.pinMode || this.activeTab === "comments" || this.showPins,
      selectedCommentId: this.selectedCommentId,
    });
  }

  private async switchSlide(nextIndex: number, keepFilmstripFocus = false): Promise<void> {
    await this.flushSlideHtmlSave();
    this.activeIndex = Math.max(0, Math.min(this.deck.slides.length - 1, nextIndex));
    this.renderFilmstrip();
    const activeThumb = this.filmstripListEl.children[this.activeIndex] as HTMLElement | undefined;
    activeThumb?.scrollIntoView({ block: "nearest" });
    if (keepFilmstripFocus) activeThumb?.focus();
    this.renderActiveSlide();
    this.renderInspectorBody();
    this.updateCollabBanner();
    this.renderAgentBar();
    this.opts.onActiveSlideChange?.(this.activeSlide?.id ?? null);
    this.opts.onDeckChanged(this.deck, this.activeIndex);
  }

  // ---------- Inline Contenteditable Stage ----------

  private resolveEditableElement(target: unknown): HTMLElement | null {
    // Elements here belong to the slide frame's window, so they are recognized
    // by shape. `instanceof HTMLElement` would be false for every one of them.
    if (!isElementNode(target) || !this.currentSlideEl) return null;
    if (!this.currentSlideEl.contains(target) || target === this.currentSlideEl) return null;
    if (target.closest(".dm-brand, .dm-secchip, .dm-pageno, .dm-live, svg")) return null;
    if (target.tagName === "IMG" || target.tagName === "HR") return null;

    const inlineTags = new Set(["SPAN", "B", "STRONG", "I", "EM", "U", "A", "CODE", "SMALL", "MARK"]);
    if (inlineTags.has(target.tagName) && target.parentElement) {
      const blockParent = target.closest(
        "h1,h2,h3,h4,h5,h6,p,li,blockquote,cite,td,th,.h1,.h2,.kicker,.sub,.lead,.v,.l,.s",
      );
      if (isElementNode(blockParent) && this.currentSlideEl.contains(blockParent)) {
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

  private handleGuardMove = (e: PointerEvent): void => {
    if (this.pinMode) return;
    const candidate = this.resolveEditableElement(
      this.canvasFrame?.elementFromPoint(e.clientX, e.clientY),
    );
    if (this.hoveredEditableEl && this.hoveredEditableEl !== candidate) {
      this.hoveredEditableEl.classList.remove("dm-ui-editable-hover");
    }
    this.hoveredEditableEl = candidate;
    if (candidate && candidate !== this.activeEditableEl) {
      candidate.classList.add("dm-ui-editable-hover");
    }
    this.guardEl.style.cursor = candidate ? "text" : "";
  };

  private handleGuardLeave = (): void => {
    if (this.hoveredEditableEl) {
      this.hoveredEditableEl.classList.remove("dm-ui-editable-hover");
      this.hoveredEditableEl = null;
    }
  };

  private handleGuardClick = (e: MouseEvent): void => {
    if (this.pinMode) return;
    const frame = this.canvasFrame;
    const editable = this.resolveEditableElement(frame?.elementFromPoint(e.clientX, e.clientY));
    if (editable === this.activeEditableEl && editable) return;

    this.leaveActiveEditable();
    if (!editable || !frame) return;

    // Counters may still be counting up. Settle them before the text is edited.
    if (this.currentSlideEl) {
      finishSlideCounters(this.currentSlideEl);
    }
    editable.classList.remove("dm-ui-editable-hover");
    editable.classList.add("dm-ui-editable-active");
    editable.setAttribute("contenteditable", "true");
    this.activeEditableEl = editable;
    this.editObserver.observe(editable, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
    this.editSizeObserver.observe(editable);

    frame.win?.focus();
    editable.focus();
    this.placeCaretAt(frame, e.clientX, e.clientY);
    this.syncEditGuard();
  };

  /** Puts the text cursor where the click landed, as a native click would have. */
  private placeCaretAt(frame: SlideFrame, clientX: number, clientY: number): void {
    const doc = frame.doc;
    const selection = frame.win?.getSelection();
    if (!doc || !selection) return;
    const { x, y } = frame.toFramePoint(clientX, clientY);
    let range: Range | null = null;
    const legacy = doc as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null };
    if (typeof doc.caretPositionFromPoint === "function") {
      const pos = doc.caretPositionFromPoint(x, y);
      if (pos) {
        range = doc.createRange();
        range.setStart(pos.offsetNode, pos.offset);
        range.collapse(true);
      }
    } else if (typeof legacy.caretRangeFromPoint === "function") {
      range = legacy.caretRangeFromPoint(x, y);
    }
    if (!range || !this.activeEditableEl?.contains(range.startContainer)) return;
    selection.removeAllRanges();
    selection.addRange(range);
  }

  /**
   * Opens a hole in the guard over the text being edited, so the cursor,
   * selection and typing there are handled natively by the frame.
   */
  private syncEditGuard(): void {
    const active = this.activeEditableEl;
    if (!active) {
      this.guardEl.style.clipPath = "";
      return;
    }
    const r = active.getBoundingClientRect();
    const pad = 8;
    this.guardEl.style.clipPath = holeClipPath([
      { left: r.left - pad, top: r.top - pad, width: r.width + pad * 2, height: r.height + pad * 2 },
    ]);
  }

  private clearActiveEditable(): void {
    if (this.hoveredEditableEl) {
      this.hoveredEditableEl.classList.remove("dm-ui-editable-hover");
      this.hoveredEditableEl = null;
    }
    this.editObserver.disconnect();
    this.editSizeObserver.disconnect();
    if (this.activeEditableEl) {
      this.activeEditableEl.removeAttribute("contenteditable");
      this.activeEditableEl.classList.remove("dm-ui-editable-active");
      this.activeEditableEl = null;
    }
    this.syncEditGuard();
  }

  /** Ends inline editing and saves what was typed. */
  private leaveActiveEditable(): void {
    if (!this.activeEditableEl) return;
    this.clearActiveEditable();
    if (this.saveStatus === "dirty") {
      void this.flushSlideHtmlSave();
    }
  }

  /**
   * Focus came back from the slide frame to the app: the user clicked outside
   * the slide. The format bar and dialogs act on the text being edited, so
   * moving to them keeps the editing session open.
   */
  private handleWindowFocus = (): void => {
    if (!this.activeEditableEl) return;
    requestAnimationFrame(() => {
      const focused = document.activeElement;
      if (focused instanceof HTMLIFrameElement) return;
      if (focused?.closest("[data-el='formatbar'], .dm-ui-modal-backdrop")) return;
      if (document.querySelector(".dm-ui-modal-backdrop")) return;
      this.leaveActiveEditable();
    });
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
    clone.querySelectorAll("[data-dm-remote]").forEach((el) => el.removeAttribute("data-dm-remote"));
    clone.querySelectorAll(".dm-ui-editable-active, .dm-ui-editable-hover").forEach((el) => {
      el.classList.remove("dm-ui-editable-active", "dm-ui-editable-hover");
      if (el.getAttribute("class") === "") el.removeAttribute("class");
    });
    stripRuntimeAnimationArtifacts(clone);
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
      <div class="dm-ui-modal dm-ui-modal--lg">
        <div class="dm-ui-modal-header">
          <h3 class="dm-ui-modal-title">This slide changed while you were editing<span>${escapeHtml(slide.title)}</span></h3>
        </div>
        <div class="dm-ui-modal-body">
          <p class="dm-ui-modal-text">A newer version of this slide was saved. Choose which version to keep.</p>
          ${
            serverSlide
              ? `<div class="dm-ui-compare">
                  <div>
                    <div class="dm-ui-label">Your version</div>
                    <textarea class="dm-ui-textarea dm-ui-code-textarea" aria-label="Your version" readonly>${escapeHtml(
                      localHtml,
                    )}</textarea>
                  </div>
                  <div>
                    <div class="dm-ui-label">Saved version <span class="dm-ui-label-opt dm-ui-mono">${escapeHtml(
                      serverSlide.revision?.slice(0, 8) || "newer",
                    )}</span></div>
                    <textarea class="dm-ui-textarea dm-ui-code-textarea" aria-label="Saved version" readonly>${escapeHtml(
                      serverSlide.html,
                    )}</textarea>
                  </div>
                </div>`
              : `<p class="dm-ui-hint dm-ui-banner-gap">Load the saved version, or keep yours and overwrite it.</p>`
          }
        </div>
        <div class="dm-ui-modal-footer">
          <button type="button" class="dm-ui-btn" data-conflict="copy-reload">${icon("copy", 14)}Copy mine, use saved</button>
          <button type="button" class="dm-ui-btn" data-conflict="theirs">Use saved version</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--primary" data-conflict="mine">Keep mine</button>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);
    // A choice is required here, so Escape and outside clicks do not dismiss.
    enhanceModal(backdrop, () => {}, { dismissOnBackdrop: false });
    (backdrop.querySelector("[data-conflict='theirs']") as HTMLButtonElement).focus();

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
      btn.textContent = "Saving…";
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
        btn.textContent = "Keep mine";
        this.opts.onNotify(
          retryErr instanceof Error ? retryErr.message : "Retry failed",
          "error",
        );
      }
    });
  }

  private applyFormatCommand(cmd: string): void {
    if (!this.activeEditableEl) {
      this.opts.onNotify("Click some text on the slide first, then format it", "info");
      return;
    }

    const doc = this.canvasFrame?.doc;
    const win = this.canvasFrame?.win;
    if (!doc || !win) return;

    // Commands act on the selection inside the slide frame.
    this.activeEditableEl.focus();
    if (cmd === "bold" || cmd === "italic" || cmd === "underline") {
      doc.execCommand(cmd, false);
    } else if (cmd === "clear") {
      doc.execCommand("removeFormat", false);
    } else if (cmd === "code") {
      const sel = win.getSelection();
      if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
        const range = sel.getRangeAt(0);
        const codeEl = doc.createElement("code");
        codeEl.className = "mono";
        codeEl.appendChild(range.extractContents());
        range.insertNode(codeEl);
      }
    } else if (cmd === "link") {
      this.openLinkInsertModal();
      return;
    } else if (cmd === "size-up" || cmd === "size-down") {
      const currentSize = parseFloat(win.getComputedStyle(this.activeEditableEl).fontSize || "28");
      const next = Math.max(12, Math.min(240, Math.round(currentSize + (cmd === "size-up" ? 4 : -4))));
      this.activeEditableEl.style.fontSize = `${next}px`;
    }

    this.markSlideHtmlDirty();
  }

  private openLinkInsertModal(): void {
    const sel = this.canvasFrame?.win?.getSelection() ?? null;
    const savedRange = sel && sel.rangeCount > 0 ? sel.getRangeAt(0).cloneRange() : null;

    const backdrop = document.createElement("div");
    backdrop.className = "dm-ui-modal-backdrop";
    backdrop.innerHTML = `
      <div class="dm-ui-modal dm-ui-modal--sm">
        <div class="dm-ui-modal-header">
          <h3 class="dm-ui-modal-title">Add link</h3>
          ${CLOSE_BUTTON}
        </div>
        <form class="dm-ui-modal-body" novalidate>
          <div class="dm-ui-field">
            <label class="dm-ui-label" for="dm-ui-link-url">URL</label>
            <input class="dm-ui-input" id="dm-ui-link-url" name="url" type="url" placeholder="https://" autocomplete="off" spellcheck="false" />
          </div>
        </form>
        <div class="dm-ui-modal-footer">
          <button type="button" class="dm-ui-btn" data-close>Cancel</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--primary" data-apply>Add link</button>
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
      const doc = this.canvasFrame?.doc;
      if (!url || !this.activeEditableEl || !doc) return;
      // Only ordinary links. A javascript: URL could not run inside the slide
      // frame, but it has no business being stored either.
      let parsed: URL;
      try {
        parsed = new URL(url, window.location.href);
      } catch {
        this.opts.onNotify("That doesn’t look like a link", "error");
        return;
      }
      if (!["http:", "https:", "mailto:", "tel:"].includes(parsed.protocol)) {
        this.opts.onNotify("Links must start with http, https, mailto or tel", "error");
        return;
      }
      this.canvasFrame?.win?.focus();
      this.activeEditableEl.focus();
      if (savedRange && sel) {
        sel.removeAllRanges();
        sel.addRange(savedRange);
      }
      doc.execCommand("createLink", false, url);
      this.markSlideHtmlDirty();
    };

    enhanceModal(backdrop, close);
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
          <h3 class="dm-ui-modal-title">Slide HTML<span>${escapeHtml(slide.title)}</span></h3>
          ${CLOSE_BUTTON}
        </div>
        <div class="dm-ui-modal-body">
          <p class="dm-ui-hint">This is the slide’s inner markup. Reference uploaded files as <span class="dm-ui-mono">assets/&lt;filename&gt;</span>.</p>
          <textarea class="dm-ui-textarea dm-ui-code-textarea" spellcheck="false" aria-label="Slide HTML"></textarea>
        </div>
        <div class="dm-ui-modal-footer">
          <button type="button" class="dm-ui-btn" data-close>Cancel</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--primary" data-save>Save HTML</button>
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
    // A stray click outside must not throw away markup edits.
    enhanceModal(backdrop, close, { dismissOnBackdrop: false });

    saveBtn.addEventListener("click", async () => {
      const normalized = normalizeSlideAssetUrls(textarea.value, this.deck.manifest.slug);
      saveBtn.disabled = true;
      saveBtn.textContent = "Saving…";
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
        saveBtn.textContent = "Save HTML";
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
          <h3 class="dm-ui-modal-title">Add slide</h3>
          ${CLOSE_BUTTON}
        </div>
        <div class="dm-ui-modal-body">
          <div class="dm-ui-field-row dm-ui-field-row--wide">
            <div class="dm-ui-field">
              <label class="dm-ui-label" for="dm-ui-slide-title">Title</label>
              <input class="dm-ui-input" id="dm-ui-slide-title" name="title" type="text" value="${escapeHtml(selectedTpl.defaultTitle)}" />
            </div>
            <div class="dm-ui-field">
              <label class="dm-ui-label" for="dm-ui-slide-section">Section <span class="dm-ui-label-opt">Optional</span></label>
              <input class="dm-ui-input" id="dm-ui-slide-section" name="section" type="text" placeholder="architecture" />
            </div>
          </div>
          <div class="dm-ui-label" id="dm-ui-tpl-label">Layout</div>
          <div class="dm-ui-template-grid" role="radiogroup" aria-labelledby="dm-ui-tpl-label" data-el="tpl-grid"></div>
        </div>
        <div class="dm-ui-modal-footer">
          <button type="button" class="dm-ui-btn" data-close>Cancel</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--primary" data-create>Add slide</button>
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
        card.setAttribute("role", "radio");
        card.setAttribute("aria-checked", String(tpl.id === selectedTpl.id));
        card.innerHTML = `
          <div class="dm-ui-template-name">${escapeHtml(tpl.name)}</div>
          <div class="dm-ui-template-desc">${escapeHtml(tpl.description)}</div>
        `;
        card.addEventListener("click", () => {
          selectedTpl = tpl;
          if (!userEditedTitle) titleInput.value = tpl.defaultTitle;
          renderGrid();
          (grid.querySelector(".is-selected") as HTMLElement | null)?.focus();
        });
        grid.appendChild(card);
      }
    };
    renderGrid();

    const close = () => backdrop.remove();
    enhanceModal(backdrop, close);
    titleInput.focus();
    titleInput.select();

    createBtn.addEventListener("click", async () => {
      const title = titleInput.value.trim() || selectedTpl.defaultTitle;
      const section = sectionInput.value.trim() || undefined;
      const afterId = this.activeSlide?.id;

      createBtn.disabled = true;
      createBtn.textContent = "Adding…";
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
        this.opts.onNotify(`Added “${title}”`, "success");
        close();
      } catch (err) {
        createBtn.disabled = false;
        createBtn.textContent = "Add slide";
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
        title: `${slide.title} copy`,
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
      this.opts.onNotify("A deck needs at least one slide", "error");
      return;
    }

    const ok = await this.confirmAction(
      `Delete slide ${this.activeIndex + 1}?`,
      `“${slide.title}” will be removed from this deck. This can’t be undone.`,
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
        <div class="dm-ui-modal dm-ui-modal--sm">
          <div class="dm-ui-modal-header">
            <h3 class="dm-ui-modal-title">Image uploaded</h3>
            ${CLOSE_BUTTON}
          </div>
          <div class="dm-ui-modal-body">
            <div class="dm-ui-asset-preview">
              <img src="${escapeHtml(resolvedUrl)}" alt="${escapeHtml(uploaded.filename)}" />
            </div>
            <div class="dm-ui-info-banner dm-ui-mono">${escapeHtml(assetRelPath)}</div>
          </div>
          <div class="dm-ui-modal-footer">
            <button type="button" class="dm-ui-btn" data-copy>${icon("copy", 14)}Copy path</button>
            <button type="button" class="dm-ui-btn dm-ui-btn--primary" data-insert>Insert into slide</button>
          </div>
        </div>
      `;
      document.body.appendChild(backdrop);

      const close = () => backdrop.remove();
      enhanceModal(backdrop, close);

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
        // Built in the slide's own document, never in the app's.
        const shot = this.currentSlideEl.ownerDocument.createElement("div");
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
      this.opts.onNotify(err instanceof Error ? err.message : "Image upload failed", "error");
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
      this.inspectorBodyEl.innerHTML = `<p class="dm-ui-hint">No slide selected.</p>`;
      return;
    }

    const sectionEntries = Object.entries(this.deck.manifest.sections || {});

    this.inspectorBodyEl.innerHTML = `
      <form data-form="slide-meta">
        <div class="dm-ui-field">
          <label class="dm-ui-label" for="dm-ui-meta-title">Title</label>
          <input class="dm-ui-input" id="dm-ui-meta-title" name="title" type="text" value="${escapeHtml(slide.title)}" required />
        </div>
        <div class="dm-ui-field">
          <label class="dm-ui-label" for="dm-ui-meta-section">Section</label>
          <input class="dm-ui-input" id="dm-ui-meta-section" name="section" type="text" list="dm-ui-sections-list" value="${escapeHtml(slide.section || "")}" placeholder="pipeline" />
          <datalist id="dm-ui-sections-list">
            ${sectionEntries
              .map(([k, label]) => `<option value="${escapeHtml(k)}">${escapeHtml(label)}</option>`)
              .join("")}
          </datalist>
        </div>
        <label class="dm-ui-checkbox-row">
          <input type="checkbox" name="hidden" ${slide.hidden ? "checked" : ""} />
          <span>Hide from presentation and exports</span>
        </label>

        <div class="dm-ui-section">
          <div class="dm-ui-field">
            <label class="dm-ui-label" for="dm-ui-meta-notes">Speaker notes</label>
            <textarea class="dm-ui-textarea dm-ui-textarea--tall" id="dm-ui-meta-notes" name="notes" placeholder="Talking points. Shown with N while presenting and exported to PowerPoint.">${escapeHtml(slide.notes || "")}</textarea>
          </div>
        </div>

        <div class="dm-ui-section">
          <h4 class="dm-ui-section-title">Live demo link</h4>
          <div class="dm-ui-field">
            <label class="dm-ui-label" for="dm-ui-meta-demo-url">URL</label>
            <input class="dm-ui-input dm-ui-mono" id="dm-ui-meta-demo-url" name="demoUrl" type="text" value="${escapeHtml(slide.demoUrl || "")}" placeholder="/app/demo or https://…" autocomplete="off" spellcheck="false" />
          </div>
          <div class="dm-ui-field">
            <label class="dm-ui-label" for="dm-ui-meta-demo-label">Button label</label>
            <input class="dm-ui-input" id="dm-ui-meta-demo-label" name="demoLabel" type="text" value="${escapeHtml(slide.demoLabel || "")}" placeholder="Open live console" />
          </div>
        </div>

        <div class="dm-ui-inspector-actions">
          <button type="submit" class="dm-ui-btn dm-ui-btn--primary dm-ui-btn--block">Save slide details</button>
        </div>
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
      submitBtn.textContent = "Saving…";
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
        this.opts.onNotify("Slide details saved", "success");
      } catch (err) {
        this.opts.onNotify(
          err instanceof Error ? err.message : "Failed to save slide details",
          "error",
        );
      } finally {
        if (submitBtn.isConnected) {
          submitBtn.disabled = false;
          submitBtn.textContent = "Save slide details";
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
        <label class="dm-ui-label" for="dm-ui-theme-select">Theme</label>
        <select class="dm-ui-select" id="dm-ui-theme-select" data-theme="select">
          ${
            this.themes.length > 0
              ? this.themes
                  .map(
                    (t) =>
                      `<option value="${escapeHtml(t.name)}" ${
                        t.name === this.draftTheme ? "selected" : ""
                      }>${escapeHtml(t.label)} · ${escapeHtml(t.colorScheme)}</option>`,
                  )
                  .join("")
              : `<option value="${escapeHtml(this.draftTheme)}">${escapeHtml(this.draftTheme)}</option>`
          }
        </select>
      </div>

      <div class="dm-ui-section">
        <div class="dm-ui-section-head">
          <h4 class="dm-ui-section-title">Colors</h4>
          <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--ghost" data-theme="reset">Reset to theme</button>
        </div>
        ${THEME_TOKEN_COLORS.map(({ key, label, fallback }) => {
          const val = effectiveToken(key, fallback);
          const hexVal = /^#[0-9a-fA-F]{6}$/.test(val) ? val : fallback;
          return `
            <div class="dm-ui-color-row">
              <div>
                <div class="dm-ui-color-name">${escapeHtml(label)}</div>
                <div class="dm-ui-color-key">${escapeHtml(key)}</div>
              </div>
              <div class="dm-ui-color-input-group">
                <input class="dm-ui-color-swatch" type="color" value="${escapeHtml(hexVal)}" aria-label="${escapeHtml(label)} color" data-token-picker="${escapeHtml(key)}" />
                <input class="dm-ui-input dm-ui-mono" type="text" value="${escapeHtml(val)}" aria-label="${escapeHtml(label)} value" spellcheck="false" data-token-text="${escapeHtml(key)}" />
              </div>
            </div>
          `;
        }).join("")}
        <div class="dm-ui-field dm-ui-field--spaced">
          <label class="dm-ui-label" for="dm-ui-theme-radius">
            <span>Corner radius</span>
            <span class="dm-ui-mono" data-theme="radius-label">${radiusNum}px</span>
          </label>
          <input class="dm-ui-range" id="dm-ui-theme-radius" type="range" min="0" max="44" value="${radiusNum}" data-theme="radius-slider" />
        </div>
      </div>

      <div class="dm-ui-section">
        <h4 class="dm-ui-section-title">Deck</h4>
        <div class="dm-ui-field">
          <label class="dm-ui-label" for="dm-ui-theme-deck-title">Title</label>
          <input class="dm-ui-input" id="dm-ui-theme-deck-title" data-theme="deck-title" value="${escapeHtml(this.deck.manifest.title)}" />
        </div>
        <div class="dm-ui-field-row">
          <div class="dm-ui-field">
            <label class="dm-ui-label" for="dm-ui-theme-brand-name">Brand name</label>
            <input class="dm-ui-input" id="dm-ui-theme-brand-name" data-theme="brand-name" value="${escapeHtml(this.deck.manifest.brand.name)}" />
          </div>
          <div class="dm-ui-field">
            <label class="dm-ui-label" for="dm-ui-theme-brand-sub">Brand sublabel</label>
            <input class="dm-ui-input" id="dm-ui-theme-brand-sub" data-theme="brand-sub" value="${escapeHtml(this.deck.manifest.brand.sublabel)}" />
          </div>
        </div>
        <div class="dm-ui-field">
          <label class="dm-ui-label" for="dm-ui-theme-css">Custom CSS</label>
          <textarea class="dm-ui-textarea dm-ui-mono" id="dm-ui-theme-css" spellcheck="false" data-theme="deck-css" placeholder=".slide .h1 { letter-spacing: -0.04em; }">${escapeHtml(this.draftDeckCss)}</textarea>
        </div>
      </div>

      <div class="dm-ui-inspector-actions">
        <button type="button" class="dm-ui-btn dm-ui-btn--primary dm-ui-btn--block" data-theme="save">Save design</button>
      </div>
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
        setActiveDeckStyles(this.deck.themeCss, this.draftTokens, this.draftDeckCss);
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
        setActiveDeckStyles(this.deck.themeCss, this.draftTokens, this.draftDeckCss);
      });
      textInput.addEventListener("input", () => {
        this.draftTokens[key] = textInput.value.trim();
        if (/^#[0-9a-fA-F]{6}$/.test(textInput.value.trim())) {
          picker.value = textInput.value.trim();
        }
        setActiveDeckStyles(this.deck.themeCss, this.draftTokens, this.draftDeckCss);
      });
    });

    const radiusSlider = this.inspectorBodyEl.querySelector("[data-theme='radius-slider']") as HTMLInputElement;
    const radiusLabel = this.inspectorBodyEl.querySelector("[data-theme='radius-label']") as HTMLElement;
    radiusSlider.addEventListener("input", () => {
      const px = `${radiusSlider.value}px`;
      radiusLabel.textContent = px;
      this.draftTokens["--dm-radius"] = px;
      setActiveDeckStyles(this.deck.themeCss, this.draftTokens, this.draftDeckCss);
    });

    const deckCssInput = this.inspectorBodyEl.querySelector("[data-theme='deck-css']") as HTMLTextAreaElement;
    deckCssInput.addEventListener("input", () => {
      this.draftDeckCss = deckCssInput.value;
      setActiveDeckStyles(this.deck.themeCss, this.draftTokens, this.draftDeckCss);
    });

    this.inspectorBodyEl.querySelector("[data-theme='reset']")?.addEventListener("click", () => {
      this.draftTokens = {};
      setActiveDeckStyles(this.deck.themeCss, this.draftTokens, this.draftDeckCss);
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
      saveBtn.textContent = "Saving…";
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
        setActiveDeckStyles(this.deck.themeCss, this.draftTokens, this.draftDeckCss);
        this.renderAll();
        this.opts.onDeckChanged(this.deck, this.activeIndex);
        this.opts.onNotify("Design saved", "success");
      } catch (err) {
        this.opts.onNotify(
          err instanceof Error ? err.message : "Failed to save the design",
          "error",
        );
      } finally {
        if (saveBtn.isConnected) {
          saveBtn.disabled = false;
          saveBtn.textContent = "Save design";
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
      pinMode: this.pinMode,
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
        <div class="dm-ui-modal dm-ui-modal--sm">
          <div class="dm-ui-modal-header">
            <h3 class="dm-ui-modal-title">${escapeHtml(title)}</h3>
          </div>
          <div class="dm-ui-modal-body">
            <p class="dm-ui-modal-text">${escapeHtml(message)}</p>
          </div>
          <div class="dm-ui-modal-footer">
            <button type="button" class="dm-ui-btn" data-no>Cancel</button>
            <button type="button" class="dm-ui-btn dm-ui-btn--danger" data-yes>Delete</button>
          </div>
        </div>
      `;
      document.body.appendChild(backdrop);
      const finish = (result: boolean) => {
        backdrop.remove();
        resolve(result);
      };
      enhanceModal(backdrop, () => finish(false));
      backdrop.querySelector("[data-no]")?.addEventListener("click", () => finish(false));
      backdrop.querySelector("[data-yes]")?.addEventListener("click", () => finish(true));
      (backdrop.querySelector("[data-no]") as HTMLButtonElement).focus();
    });
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void this.flushSlideHtmlSave(true);
    }
  };
}
