import type {
  DeckManifest,
  FullDeckPayload,
  InlineComment,
  PresenceUser,
  SlideWithHtml,
} from "../../shared/schema.js";
import { formatNotesHtml } from "../../shared/notes.js";
import { escapeHtml } from "../../shared/utils.js";
import {
  applySlideStep,
  getSlideStepCount,
  playSlideAnimations,
  prepareSlideAnimations,
  resetSlideAnimations,
} from "../animations.js";
import {
  addComment,
  ApiError,
  AuthStatus,
  deckQuery,
  deleteComment,
  getDeck,
  isTextInputTarget,
  resolveDemoUrl,
  updateComment,
  updateDeck,
} from "../api.js";
import { openAgentConnectModal } from "../agent-connect.js";
import type { Notify } from "../ui/notify.js";
import { DeckCollabClient, openCollaboratorsModal } from "../collab.js";
import {
  CommentsOverlayController,
  copyCommentsPrompt,
} from "../editor/comments.js";
import { EditorStudio } from "../editor/editor.js";
import {
  exportDeckToHtml,
  exportDeckToPdf,
  exportDeckToPdfFile,
  exportDeckToPptx,
} from "../export/exporter.js";
import {
  clearActiveDeckStyles,
  createSlideFrame,
  holeClipPath,
  openSlideLink,
  setActiveDeckStyles,
  type SlideFrame,
  waitForFrameAssets,
} from "../slide-frame.js";
import { bindThemeToggleButton } from "../ui-theme.js";
import { icon } from "../ui/icons.js";
import { openMenu } from "../ui/menu.js";
import { enhanceModal } from "../ui/modal.js";
import { PresenceStack } from "../ui/presence-stack.js";
import {
  isPresentSessionId,
  newPresentSessionId,
  PresentLink,
  type PresentMessage,
  type PresentRole,
  type PresentStep,
} from "../present-link.js";
import { type AudienceState, PresenterConsole } from "./presenter.js";

const CLOSE_BUTTON = `<button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--icon dm-ui-btn--ghost" aria-label="Close" data-close>${icon("x")}</button>`;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export interface PlayerViewOptions {
  slug: string;
  token?: string;
  stacked: boolean;
  print: boolean;
  /** `?variant=share`: read-only share version without private content and notes. */
  shareVariant: boolean;
  startInEdit: boolean;
  /** `?presenter=<id>`: this window shows notes and previews; the slides run in the audience window. */
  presenter?: string | null;
  /** `?audience=<id>`: the slides for the projector, driven together with the presenter window. */
  audience?: string | null;
  getAuthStatus: () => Promise<AuthStatus>;
  onRequireAuth: () => Promise<boolean>;
  onNavigate: (path: string) => void;
  onNotify: Notify;
}

export class PlayerView {
  private readonly mountEl: HTMLElement;
  private readonly opts: PlayerViewOptions;

  private deck: FullDeckPayload | null = null;
  private currentVisibleIndex = 0;
  private currentStep = 0;
  private editMode = false;
  /** The slide open in the editor; kept in the URL so a reload returns to it. */
  private editSlideId: string | null = null;
  /** Slide from the URL to open the editor on at load (read before the player rewrites the hash). */
  private startSlideId: string | null = null;
  private pinMode = false;
  private notesOpen = false;
  private gridOpen = false;
  private activePopover: "share" | "export" | null = null;
  private idleTimer: number | null = null;
  private destroyed = false;

  private stageEl: HTMLElement | null = null;
  private hudEl: HTMLElement | null = null;
  private notesEl: HTMLElement | null = null;
  private popoverEl: HTMLElement | null = null;
  private closeExportMenu: (() => void) | null = null;
  private modalEl: HTMLElement | null = null;
  /** One sandboxed frame per visible slide, in order. */
  private slideFrames: SlideFrame[] = [];
  /** Catches clicks over the slide; see buildStageGuard. */
  private guardEl: HTMLElement | null = null;
  private mediaObserver: ResizeObserver | null = null;

  private commentsOverlay: CommentsOverlayController;
  private editorStudio: EditorStudio | null = null;
  private stackedObserver: IntersectionObserver | null = null;
  private collabClient: DeckCollabClient | null = null;
  private presenceUsers: PresenceUser[] = [];
  /** The avatars in the bar, with a card per person on hover. */
  private hudPresence: { el: HTMLElement; stack: PresenceStack } | null = null;
  private collabConnected = false;
  private closeInviteModalFn: (() => void) | null = null;
  private closeAgentModalFn: (() => void) | null = null;
  private themeUnsubs: Array<() => void> = [];

  /** Presenting with two windows (see present-link.ts): this window's part, or null. */
  private present: PresentLink | null = null;
  private presenterConsole: PresenterConsole | null = null;
  private audienceState: AudienceState = "closed";
  /** While the other window's state is applied here, nothing is sent back. */
  private applyingRemote = false;
  private laserOn = false;
  private laserEl: HTMLElement | null = null;
  private laserFrame = 0;
  private pendingLaser: { x: number; y: number } | null = null;
  private blackOn = false;
  private blackoutEl: HTMLElement | null = null;
  private fullscreenHintEl: HTMLElement | null = null;
  private fullscreenHintDone = false;

  constructor(mountEl: HTMLElement, opts: PlayerViewOptions) {
    this.mountEl = mountEl;
    this.opts = opts;

    this.commentsOverlay = new CommentsOverlayController({
      onCreateComment: async (draft) => {
        if (!this.deck) return;
        const payloadDraft = {
          ...draft,
          author:
            draft.author?.trim() ||
            this.deck.currentActor?.name ||
            this.deck.currentActor?.email,
        };
        let created: InlineComment;
        try {
          created = await addComment(
            this.deck.manifest.slug,
            payloadDraft,
            this.effectiveToken(),
          );
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) {
            const ok = await this.opts.onRequireAuth();
            if (!ok) throw err;
            created = await addComment(
              this.deck.manifest.slug,
              payloadDraft,
              this.effectiveToken(),
            );
          } else {
            throw err;
          }
        }
        if (!this.deck.comments.some((c) => c.id === created.id)) {
          this.deck.comments.push(created);
        }
        this.commentsOverlay.highlightElementTemporarily(created);
        this.editorStudio?.refreshComments(this.deck.comments, created.id);
        this.syncCommentsOverlay();
        this.updateHudState();
        this.opts.onNotify("Comment pinned", "success");
      },
      onSelectComment: (comment) => {
        if (this.editMode && this.editorStudio) {
          this.editorStudio.selectComment(comment);
        }
      },
      onResolveToggle: async (comment) => {
        await this.handleResolveToggle(comment);
      },
      onDeleteComment: async (comment) => {
        await this.handleDeleteComment(comment);
      },
      onCopyAiPrompt: async () => {
        await this.handleCopyAiPrompt();
      },
      onNotify: this.opts.onNotify,
      lockedAuthor: () => {
        const role = this.deck?.accessRole;
        if (!role || role === "admin" || role === "viewer") return null;
        return this.deck?.currentActor?.name || this.deck?.currentActor?.email || null;
      },
    });

    void this.init();
  }

  async destroy(): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.idleTimer !== null) {
      window.clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    window.removeEventListener("resize", this.handleResize);
    window.removeEventListener("keydown", this.handleKeyDown);
    window.removeEventListener("mousemove", this.bumpHudActivity);
    window.removeEventListener("click", this.handleDocumentClick);
    window.removeEventListener("pagehide", this.handlePresentPageHide);
    document.removeEventListener("fullscreenchange", this.handleFullscreenChange);
    if (this.laserFrame) cancelAnimationFrame(this.laserFrame);
    this.present?.post({ type: "bye" });
    this.present?.close();
    this.present = null;
    this.presenterConsole?.destroy();
    this.presenterConsole = null;
    document.body.classList.remove("dm-presenting");

    this.clearThemeUnsubs();
    this.resetAllAnimations();
    this.mediaObserver?.disconnect();
    this.mediaObserver = null;
    this.stackedObserver?.disconnect();
    this.stackedObserver = null;
    this.closeInviteModalFn?.();
    this.closeInviteModalFn = null;
    this.closeAgentModalFn?.();
    this.closeAgentModalFn = null;
    if (this.collabClient) {
      this.collabClient.destroy();
      this.collabClient = null;
    }
    this.hudPresence?.stack.destroy();
    this.hudPresence = null;
    if (this.editorStudio) {
      await this.editorStudio.flushAndDestroy();
      this.editorStudio = null;
    }
    this.commentsOverlay.destroy();
    this.closeModal();
    this.closePopover();
    clearActiveDeckStyles();
    document.body.classList.remove("dm-deck", "dm-stacked", "dm-printing");
    this.mountEl.innerHTML = "";
  }

  private clearThemeUnsubs(): void {
    for (const unsub of this.themeUnsubs) {
      unsub();
    }
    this.themeUnsubs = [];
  }

  private effectiveToken(): string | undefined {
    return this.opts.token || this.deck?.manifest.shareToken;
  }

  private get visibleSlides(): SlideWithHtml[] {
    return (this.deck?.slides || []).filter((s) => !s.hidden);
  }

  /**
   * The slide named in the URL hash: "#3" is the third visible slide,
   * "#slide-<id>" any slide by id (the editor uses it for hidden slides).
   */
  private slideIdFromHash(): string | null {
    const hash = window.location.hash.slice(1);
    if (hash.startsWith("slide-")) {
      let id = hash.slice(6);
      try {
        id = decodeURIComponent(id);
      } catch {
        return null;
      }
      return this.deck?.slides.some((s) => s.id === id) ? id : null;
    }
    const n = parseInt(hash, 10);
    return Number.isFinite(n) ? (this.visibleSlides[n - 1]?.id ?? null) : null;
  }

  /**
   * Keeps mode and slide in the address, so a reload or a shared link opens
   * the same view: "?edit=1" while editing, the slide in the hash.
   */
  private syncUrl(): void {
    if (this.opts.print || this.opts.stacked) return;
    const params = new URLSearchParams(window.location.search);
    if (this.editMode) params.set("edit", "1");
    else params.delete("edit");
    let hash = "";
    if (this.editMode) {
      const id = this.editSlideId;
      const visible = id ? this.visibleSlides.findIndex((s) => s.id === id) : -1;
      if (visible >= 0) hash = `#${visible + 1}`;
      else if (id) hash = `#slide-${encodeURIComponent(id)}`;
    } else if (this.visibleSlides.length) {
      hash = `#${this.currentVisibleIndex + 1}`;
    }
    const search = params.toString();
    const next = `${window.location.pathname}${search ? `?${search}` : ""}${hash}`;
    if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
      history.replaceState(null, "", next);
    }
  }

  private async init(): Promise<void> {
    this.mountEl.innerHTML = `
      <div class="dm-ui-shell dm-ui-center-screen" aria-busy="true">
        <div class="dm-ui-loading">
          <div class="dm-ui-skel-box dm-ui-loading-frame"></div>
          <span>Loading presentation…</span>
        </div>
      </div>
    `;

    try {
      const payload = await getDeck(this.opts.slug, this.opts.token, this.opts.shareVariant);
      if (this.destroyed) return;
      this.deck = payload;
      document.title = `${payload.manifest.title} · Decktron`;
      setActiveDeckStyles(payload.themeCss, payload.manifest.tokens, payload.deckCss);

      if (this.opts.stacked || this.opts.print) {
        this.renderStackedMode();
      } else {
        this.startSlideId = this.opts.startInEdit ? this.slideIdFromHash() : null;
        // Notes are left out of the share version; there is nothing to present from.
        if (isPresentSessionId(this.opts.presenter) && !this.opts.shareVariant) {
          this.joinPresentation("presenter", this.opts.presenter);
        } else if (isPresentSessionId(this.opts.audience)) {
          this.joinPresentation("audience", this.opts.audience);
        }
        this.renderPlayerMode();
        if (this.opts.startInEdit && this.opts.shareVariant) {
          this.opts.onNotify("The share version is read-only. Open the normal view to edit.", "info");
        } else if (this.present) {
          // Presenting: the editor stays closed.
        } else if (this.opts.startInEdit && this.deck.accessRole !== "reviewer") {
          await this.enterEditMode();
        } else if (this.opts.startInEdit && this.deck.accessRole === "reviewer") {
          this.opts.onNotify(
            "Reviewer access: view slides and pin comments. Admin can grant Editor access.",
            "info",
          );
        }
      }
      if (!this.opts.print && this.deck.accessRole && this.deck.accessRole !== "viewer") {
        this.startCollabClient();
      }
    } catch (err) {
      if (this.destroyed) return;
      this.renderLoadError(err);
    }
  }

  private renderLoadError(err: unknown): void {
    const isAuthErr = err instanceof ApiError && (err.status === 401 || err.status === 403);
    const msg = err instanceof Error ? err.message : "Failed to load deck";

    this.mountEl.innerHTML = `
      <div class="dm-ui-shell dm-ui-center-screen">
        <div class="dm-ui-empty dm-ui-empty--panel">
          <div class="dm-ui-empty-icon">${icon(isAuthErr ? "lock" : "alert", 20)}</div>
          <h2 class="dm-ui-empty-title">${isAuthErr ? "Sign in to open this deck" : "Couldn’t open this deck"}</h2>
          <p class="dm-ui-empty-text">${escapeHtml(msg)}</p>
          <div class="dm-ui-empty-actions">
            <button type="button" class="dm-ui-btn" data-back>Back to decks</button>
            ${
              isAuthErr
                ? `<button type="button" class="dm-ui-btn dm-ui-btn--primary" data-signin>Sign in</button>`
                : ""
            }
          </div>
        </div>
      </div>
    `;

    this.mountEl.querySelector("[data-back]")?.addEventListener("click", () => {
      this.opts.onNavigate("/");
    });
    this.mountEl.querySelector("[data-signin]")?.addEventListener("click", async () => {
      const ok = await this.opts.onRequireAuth();
      if (ok) void this.init();
    });
  }

  // ---------- Stacked / Print Mode (?all / ?print) ----------

  private renderStackedMode(): void {
    if (!this.deck) return;
    this.stackedObserver?.disconnect();
    this.stackedObserver = null;
    this.resetAllAnimations();
    document.body.classList.remove("dm-deck");
    document.body.classList.add("dm-stacked");
    document.body.classList.toggle("dm-printing", this.opts.print);
    this.mountEl.innerHTML = "";

    const slides = this.visibleSlides;
    const stage = document.createElement("div");
    stage.className = "dm-stage stage";
    this.stageEl = stage;

    this.slideFrames = [];
    const frameByPage = new Map<Element, SlideFrame>();
    slides.forEach((slide, idx) => {
      const page = document.createElement("div");
      page.className = "dm-frame";
      const slideFrame = createSlideFrame(
        slide,
        idx,
        slides.length,
        this.deck!.manifest,
        this.effectiveToken(),
        { mode: this.opts.print ? "print" : "stacked", active: true },
      );
      if (!this.opts.print) {
        slideFrame.onContent(() => {
          const root = slideFrame.root;
          if (root) prepareSlideAnimations(root);
        });
      }
      page.appendChild(slideFrame.el);
      stage.appendChild(page);
      this.slideFrames.push(slideFrame);
      frameByPage.set(page, slideFrame);
    });

    this.mountEl.appendChild(stage);
    this.slideFrames.forEach((f) => f.ensureWritten());

    if (!this.opts.print) {
      // Each slide plays its entrance once, when it scrolls into view.
      const play = (frame: SlideFrame): void => {
        frame.whenReady(() => {
          const root = frame.root;
          if (root && !root.classList.contains("dm-anim-play")) {
            playSlideAnimations(root, { revealAllSteps: true });
          }
        });
      };
      if (typeof IntersectionObserver !== "undefined") {
        this.stackedObserver = new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              if (!entry.isIntersecting) continue;
              const frame = frameByPage.get(entry.target);
              if (frame) play(frame);
              this.stackedObserver?.unobserve(entry.target);
            }
          },
          { threshold: 0.18 },
        );
        frameByPage.forEach((_frame, page) => this.stackedObserver?.observe(page));
      } else {
        this.slideFrames.forEach(play);
      }
    }

    if (!this.opts.print) {
      this.clearThemeUnsubs();
      const bar = document.createElement("div");
      bar.className = "dm-ui-stacked-bar";
      bar.setAttribute("role", "toolbar");
      bar.setAttribute("aria-label", "All slides");
      bar.dataset.menuBoundary = "";
      bar.innerHTML = `
        <button type="button" class="dm-ui-btn dm-ui-btn--icon dm-ui-btn--ghost" aria-label="All decks" data-tip="All decks" data-tip-pos="bottom" data-act="home">${icon("home")}</button>
        <button type="button" class="dm-ui-btn dm-ui-btn--ghost" data-act="present">${icon("play", 14)}Present</button>
        <button type="button" class="dm-ui-btn dm-ui-btn--primary" data-act="print">Print or save PDF</button>
        <button type="button" class="dm-ui-btn dm-ui-btn--icon dm-ui-btn--ghost" data-tip-pos="bottom" data-tip-align="end" data-act="theme"></button>
      `;
      bar.querySelector("[data-act='home']")?.addEventListener("click", () => {
        this.opts.onNavigate("/");
      });
      bar.querySelector("[data-act='present']")?.addEventListener("click", () => {
        this.opts.onNavigate(
          `/${encodeURIComponent(this.opts.slug)}${deckQuery(this.opts.token, this.opts.shareVariant)}`,
        );
      });
      bar.querySelector("[data-act='print']")?.addEventListener("click", () => {
        window.print();
      });
      const themeBtn = bar.querySelector("[data-act='theme']") as HTMLButtonElement | null;
      if (themeBtn) {
        this.themeUnsubs.push(bindThemeToggleButton(themeBtn));
      }
      this.mountEl.appendChild(bar);
    }

    const fitFrames = () => {
      document.querySelectorAll<HTMLElement>(".dm-frame").forEach((frame) => {
        const child = frame.firstElementChild as HTMLElement | null;
        if (child) child.style.transform = `scale(${frame.clientWidth / 1920})`;
      });
    };

    window.addEventListener("resize", this.handleResize);
    fitFrames();

    if (this.opts.print) {
      void this.triggerAutoPrint();
    }
  }

  private async triggerAutoPrint(): Promise<void> {
    // Fonts and images now load inside the slide frames, not in this document.
    await waitForFrameAssets(this.slideFrames, 4000);
    if (!this.destroyed) {
      requestAnimationFrame(() => requestAnimationFrame(() => window.print()));
    }
  }

  // ---------- Normal Presenter Player Mode ----------

  private renderPlayerMode(): void {
    if (!this.deck) return;
    this.resetAllAnimations();
    this.mediaObserver?.disconnect();
    this.guardEl = null;
    this.stackedObserver?.disconnect();
    this.stackedObserver = null;
    document.body.classList.remove("dm-stacked", "dm-printing");
    document.body.classList.add("dm-deck");
    this.presenterConsole?.destroy();
    this.presenterConsole = null;
    this.mountEl.innerHTML = "";
    this.hudEl = null;
    this.notesEl = null;
    this.laserEl = null;
    this.blackoutEl = null;
    this.fullscreenHintEl = null;

    const presenting = this.present?.role === "presenter";
    document.body.classList.toggle("dm-presenting", presenting);
    if (presenting && this.present) {
      this.presenterConsole = new PresenterConsole(
        this.mountEl,
        {
          prev: () => this.stepBackward(),
          next: () => this.stepForward(),
          toggleLaser: () => this.toggleLaser(),
          toggleBlack: () => this.setBlack(!this.blackOn, true),
          openAudience: () => this.openAudienceWindow(),
          exit: () => this.endPresenting(),
          relayout: () => {
            this.fitStage();
            this.syncStageGuard(false);
          },
        },
        this.present.sessionId,
      );
    }
    // The presenter sees the live slide small, next to the notes.
    const stageHost = this.presenterConsole?.currentBox ?? this.mountEl;

    const slides = this.visibleSlides;
    // A hidden slide (open in the editor before) shows the nearest visible one before it.
    const hashId = this.slideIdFromHash();
    let hashIdx = 0;
    if (hashId) {
      const all = this.deck?.slides ?? [];
      const at = all.findIndex((s) => s.id === hashId);
      const before = all.slice(0, at + 1).filter((s) => !s.hidden);
      hashIdx = Math.max(0, before.length - 1);
    }
    this.currentVisibleIndex = Math.max(0, Math.min(Math.max(0, slides.length - 1), hashIdx));

    const stage = document.createElement("div");
    stage.className = "dm-stage stage";
    this.stageEl = stage;
    this.slideFrames = [];

    if (slides.length === 0) {
      const emptyWrap = document.createElement("div");
      emptyWrap.className = "dm-ui-shell dm-ui-center-screen dm-ui-center-screen--fixed";
      emptyWrap.innerHTML = `
        <div class="dm-ui-empty dm-ui-empty--panel">
          <div class="dm-ui-empty-icon">${icon("eye-off", 20)}</div>
          <h2 class="dm-ui-empty-title">Nothing to present yet</h2>
          <p class="dm-ui-empty-text">${
            this.deck.slides.length === 0
              ? "This deck has no slides. Open the editor to add the first one."
              : "Every slide in this deck is hidden. Open the editor to unhide or add slides."
          }</p>
          <div class="dm-ui-empty-actions">
            <button type="button" class="dm-ui-btn dm-ui-btn--primary" data-edit>${icon("pencil", 15)}Open editor</button>
          </div>
        </div>
      `;
      emptyWrap.querySelector("[data-edit]")?.addEventListener("click", () => {
        void this.enterEditMode();
      });
      this.mountEl.appendChild(emptyWrap);
    } else {
      slides.forEach((slide, index) => {
        const frame = createSlideFrame(
          slide,
          index,
          slides.length,
          this.deck!.manifest,
          this.effectiveToken(),
          { mode: "present", active: index === this.currentVisibleIndex },
        );
        frame.el.classList.add("dm-slide--live");
        frame.onContent(() => {
          const root = frame.root;
          if (!root) return;
          prepareSlideAnimations(root);
          // Where the browser allows it, keys pressed while a slide's video
          // has focus still drive the presentation. Elsewhere the guard takes
          // focus back as soon as the pointer leaves the video.
          frame.doc?.addEventListener("keydown", this.handleKeyDown);
        });
        stage.appendChild(frame.el);
        this.slideFrames.push(frame);
      });
      this.buildStageGuard(stage);
      const laser = document.createElement("div");
      laser.className = "dm-ui-laser";
      laser.hidden = true;
      stage.appendChild(laser);
      this.laserEl = laser;
      stageHost.appendChild(stage);
      this.slideFrames.forEach((f) => f.ensureWritten());

      stage.addEventListener("click", (e) => {
        if (this.editMode || this.pinMode) return;
        // The click landed on the guard. Ask the slide what is underneath.
        const hit = this.slideFrames[this.currentVisibleIndex]?.elementFromPoint(e.clientX, e.clientY);
        if (hit && this.handleSlideElementClick(hit)) return;
        if (e.clientX > window.innerWidth / 3) {
          this.stepForward();
        } else {
          this.stepBackward();
        }
      });
    }

    // The presenter window has the notes and controls in its console; the
    // audience window shows no notes.
    if (!this.present) this.buildNotesDrawer();
    if (!presenting) this.buildHud();
    const blackout = document.createElement("div");
    blackout.className = "dm-ui-blackout";
    blackout.innerHTML = presenting ? "<span>Black screen · B</span>" : "";
    blackout.hidden = !this.blackOn;
    stageHost.appendChild(blackout);
    this.blackoutEl = blackout;
    if (this.present?.role === "audience") this.showFullscreenHint();

    window.removeEventListener("resize", this.handleResize);
    window.removeEventListener("keydown", this.handleKeyDown);
    window.removeEventListener("mousemove", this.bumpHudActivity);
    window.removeEventListener("click", this.handleDocumentClick);
    window.addEventListener("resize", this.handleResize);
    window.addEventListener("keydown", this.handleKeyDown);
    window.addEventListener("mousemove", this.bumpHudActivity);
    window.addEventListener("click", this.handleDocumentClick);

    this.fitStage();
    // A redraw (first load, live update) is no move: the other window keeps its place.
    this.showSlide(this.currentVisibleIndex, { silent: true });
    this.bumpHudActivity();
  }

  private fitStage(): void {
    if (!this.stageEl || this.editMode) return;
    if (this.opts.stacked || this.opts.print) {
      document.querySelectorAll<HTMLElement>(".dm-frame").forEach((frame) => {
        const child = frame.firstElementChild as HTMLElement | null;
        if (child) child.style.transform = `scale(${frame.clientWidth / 1920})`;
      });
      return;
    }

    if (this.presenterConsole) {
      const fit = this.presenterConsole.currentFit();
      this.stageEl.style.transform = `scale(${fit.scale})`;
      this.stageEl.style.left = `${fit.left}px`;
      this.stageEl.style.top = `${fit.top}px`;
      return;
    }
    const scale = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
    this.stageEl.style.transform = `scale(${scale})`;
    this.stageEl.style.left = `${(window.innerWidth - 1920 * scale) / 2}px`;
    this.stageEl.style.top = `${(window.innerHeight - 1080 * scale) / 2}px`;
  }

  private handleResize = (): void => {
    this.fitStage();
    this.syncCommentsOverlay();
  };

  /**
   * `step`: open the slide at this click (the other presentation window's).
   * `silent`: a redraw, not a move; the other presentation window is not told.
   */
  private showSlide(index: number, options: { revealAllSteps?: boolean; step?: number; silent?: boolean } = {}): void {
    const slides = this.visibleSlides;
    if (slides.length === 0) return;

    const prevIndex = this.currentVisibleIndex;
    const nextIndex = Math.max(0, Math.min(slides.length - 1, index));
    const prevFrame = this.slideFrames[prevIndex];

    this.currentVisibleIndex = nextIndex;
    this.slideFrames.forEach((frame, idx) => {
      frame.el.classList.toggle("active", idx === nextIndex);
    });

    const activeFrame = this.slideFrames[nextIndex];
    if (prevFrame && prevFrame !== activeFrame && prevFrame.root) {
      resetSlideAnimations(prevFrame.root);
    }
    this.currentStep = 0;
    // A frame gets its content the moment it is attached in most browsers, a
    // tick later in others. Either way the animations start once it is there.
    activeFrame?.whenReady(() => {
      if (this.destroyed || this.slideFrames[this.currentVisibleIndex] !== activeFrame) return;
      const root = activeFrame.root;
      if (root) {
        this.currentStep = playSlideAnimations(root, options);
        if (options.step !== undefined && options.step > 0 && !options.revealAllSteps) {
          const target = Math.min(options.step, getSlideStepCount(root));
          applySlideStep(root, target);
          this.currentStep = target;
        }
      }
      this.syncStageGuard();
      this.syncCommentsOverlay();
      this.updatePresenter();
    });

    const slide = slides[this.currentVisibleIndex];
    this.collabClient?.updateState(slide?.id ?? null, "viewing");
    this.updateNotesDrawer(slide, this.currentVisibleIndex, slides.length);
    this.updateHudState();
    this.syncCommentsOverlay();
    if (!options.silent && slide) this.sendState(slide.id, options.revealAllSteps ? "end" : (options.step ?? 0));
    this.updatePresenter();

    this.syncUrl();
  }

  private stepForward(): void {
    const root = this.slideFrames[this.currentVisibleIndex]?.root;
    if (root) {
      const maxStep = getSlideStepCount(root);
      if (this.currentStep < maxStep) {
        this.currentStep++;
        applySlideStep(root, this.currentStep);
        this.afterStep();
        return;
      }
    }
    this.showSlide(this.currentVisibleIndex + 1);
  }

  private stepBackward(): void {
    const root = this.slideFrames[this.currentVisibleIndex]?.root;
    if (root && this.currentStep > 0) {
      this.currentStep--;
      applySlideStep(root, this.currentStep);
      this.afterStep();
      return;
    }
    if (this.currentVisibleIndex > 0) {
      this.showSlide(this.currentVisibleIndex - 1, { revealAllSteps: true });
    }
  }

  private resetAllAnimations(): void {
    for (const frame of this.slideFrames) {
      const root = frame.root;
      if (root) resetSlideAnimations(root);
    }
  }

  /**
   * A transparent layer over the slide. Slides render in frames that cannot run
   * scripts, and input that lands in a frame never reaches this document. The
   * guard takes the clicks instead, so a click can turn the page, follow a link
   * or open the demo. It leaves holes over videos and audio players with
   * controls, which stay usable natively.
   */
  private buildStageGuard(stage: HTMLElement): void {
    const guard = document.createElement("div");
    guard.className = `dm-ui-stage-guard${this.laserOn ? " is-laser" : ""}`;
    guard.addEventListener("pointermove", (e) => {
      // Using a video's controls moves keyboard focus into its frame. Back over
      // the slide itself, the presentation takes the keyboard again.
      if (document.activeElement instanceof HTMLIFrameElement) {
        document.activeElement.blur();
        window.focus();
      }
      if (this.laserOn) {
        const rect = guard.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          this.pointLaser((e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height);
        }
        return;
      }
      const hit = this.slideFrames[this.currentVisibleIndex]?.elementFromPoint(e.clientX, e.clientY);
      guard.style.cursor = hit?.closest("a[href], .dm-live, summary, video, audio") ? "pointer" : "";
    });
    guard.addEventListener("pointerleave", () => {
      if (this.laserOn) this.liftLaser();
    });
    stage.appendChild(guard);
    this.guardEl = guard;
    this.mediaObserver = new ResizeObserver(() => this.syncStageGuard(false));
  }

  private syncStageGuard(observe = true): void {
    if (!this.guardEl) return;
    const root = this.slideFrames[this.currentVisibleIndex]?.root;
    const media = root
      ? Array.from(root.querySelectorAll("video[controls], audio[controls]"))
      : [];
    this.guardEl.style.clipPath = holeClipPath(media.map((el) => el.getBoundingClientRect()));
    if (observe && this.mediaObserver) {
      // A video's box can change once its dimensions are known.
      this.mediaObserver.disconnect();
      media.forEach((el) => this.mediaObserver!.observe(el));
    }
  }

  /** Acts on a click that landed on something interactive. Returns false to turn the page. */
  private handleSlideElementClick(hit: Element): boolean {
    if (hit.closest(".dm-live")) {
      const slide = this.visibleSlides[this.currentVisibleIndex];
      const url = slide ? resolveDemoUrl(slide.demoUrl, this.deck?.manifest.demoBaseUrl) : null;
      if (url) window.open(url, "decktron-demo");
      return true;
    }
    const link = hit.closest("a[href]");
    if (link) {
      openSlideLink(link);
      return true;
    }
    const media = hit.closest("video, audio") as HTMLMediaElement | null;
    if (media) {
      // Media with controls sit in a hole and never get here.
      if (media.paused) void media.play().catch(() => undefined);
      else media.pause();
      return true;
    }
    const summary = hit.closest("summary");
    if (summary?.parentElement && summary.parentElement.tagName === "DETAILS") {
      const details = summary.parentElement as HTMLDetailsElement;
      details.open = !details.open;
      return true;
    }
    return Boolean(hit.closest("button, input, textarea, select, label"));
  }

  private buildNotesDrawer(): void {
    const drawer = document.createElement("div");
    drawer.className = "dm-ui-notes-drawer";
    drawer.style.display = "none";
    this.mountEl.appendChild(drawer);
    this.notesEl = drawer;
  }

  private updateNotesDrawer(slide: SlideWithHtml, index: number, total: number): void {
    if (!this.notesEl || !this.deck) return;
    this.notesEl.style.display = this.notesOpen && !this.editMode ? "block" : "none";
    const demoUrl = resolveDemoUrl(slide.demoUrl, this.deck.manifest.demoBaseUrl);

    const key = (keys: string[], label: string): string =>
      `<span>${keys.map((k) => `<kbd class="dm-ui-kbd">${k}</kbd>`).join("")}${label}</span>`;

    this.notesEl.innerHTML = `
      <div class="dm-ui-notes-head">
        <div class="dm-ui-notes-title">Speaker notes <span>${index + 1} / ${total} · ${escapeHtml(slide.title)}</span></div>
        <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--icon dm-ui-btn--ghost" aria-label="Close speaker notes" data-close-notes>${icon("x")}</button>
      </div>
      <div class="dm-ui-notes-body${slide.notes?.trim() ? "" : " is-empty"}">${
        slide.notes?.trim()
          ? formatNotesHtml(slide.notes)
          : "No notes for this slide. Press E to open the editor and add some."
      }</div>
      <div class="dm-ui-notes-foot">
        <div class="dm-ui-keys">
          ${key(["←", "→"], "Navigate")}
          ${key(["P"], "Presenter view")}
          ${key(["L"], "Laser")}
          ${key(["B"], "Black screen")}
          ${key(["G"], "Grid")}
          ${key(["C"], "Comment")}
          ${key(["E"], "Edit")}
          ${key(["F"], "Fullscreen")}
          ${key(["S"], "Demo URL")}
        </div>
        ${
          demoUrl
            ? `<button type="button" class="dm-ui-btn dm-ui-btn--sm" data-open-demo>${icon("external", 14)}Open demo <kbd class="dm-ui-kbd">D</kbd></button>`
            : ""
        }
      </div>
    `;

    this.notesEl.querySelector("[data-close-notes]")?.addEventListener("click", () => {
      this.notesOpen = false;
      this.updateNotesDrawer(slide, index, total);
      this.updateHudState();
    });
    this.notesEl.querySelector("[data-open-demo]")?.addEventListener("click", () => {
      if (demoUrl) window.open(demoUrl, "decktron-demo");
    });
  }

  private buildHud(): void {
    this.clearThemeUnsubs();
    const isReviewer = this.deck?.accessRole === "reviewer";
    const audience = this.present?.role === "audience";
    const hud = document.createElement("div");
    hud.className = "dm-ui-hud";
    hud.setAttribute("role", "toolbar");
    hud.setAttribute("aria-label", "Presentation controls");
    hud.dataset.menuBoundary = "";
    const hudButton = (id: string, iconHtml: string, tip: string, extra = ""): string =>
      `<button type="button" class="dm-ui-btn dm-ui-btn--icon dm-ui-btn--ghost" data-hud="${id}" data-tip="${tip}" aria-label="${tip}">${iconHtml}${extra}</button>`;
    hud.innerHTML = `
      ${hudButton("home", icon("home"), "All decks")}
      <span class="dm-ui-hud-sep"></span>
      ${hudButton("prev", icon("chevron-left"), "Previous · ←")}
      <button type="button" class="dm-ui-btn dm-ui-btn--ghost dm-ui-counter" data-hud="grid" data-tip="All slides · G" aria-label="Show all slides"></button>
      ${hudButton("next", icon("chevron-right"), "Next · →")}
      <span class="dm-ui-hud-sep"></span>
      ${audience ? "" : hudButton("notes", icon("notes"), "Speaker notes · N")}
      ${audience || this.opts.shareVariant ? "" : hudButton("presenter", icon("presenter"), "Presenter view: notes on your screen, slides in a second window · P")}
      ${hudButton("laser", icon("laser"), "Laser pointer · L")}
      ${hudButton("comments", icon("comment"), "Comment · C", `<span class="dm-ui-hud-badge" data-hud="comment-count" hidden>0</span>`)}
      ${isReviewer || this.opts.shareVariant || audience ? "" : hudButton("edit", icon("pencil"), "Edit · E")}
      ${
        this.opts.shareVariant
          ? hudButton("full-version", icon("eye-off"), "Share version: private content and notes left out · open normal view")
          : ""
      }
      <span class="dm-ui-hud-sep"></span>
      ${hudButton("share", icon("share"), "Share")}
      ${hudButton("export", icon("download"), "Export")}
      ${hudButton("fullscreen", icon("expand"), "Fullscreen · F")}
      <button type="button" class="dm-ui-btn dm-ui-btn--icon dm-ui-btn--ghost" data-hud="theme"></button>
      <span class="dm-ui-hud-sep" data-hud="collab-sep" style="display:none"></span>
      <div class="dm-ui-avatar-stack" data-hud="avatars" style="display:none"></div>
      <div class="dm-ui-hud-progress" aria-hidden="true"><i data-hud="progress"></i></div>
    `;

    const themeBtn = hud.querySelector("[data-hud='theme']") as HTMLButtonElement | null;
    if (themeBtn) {
      this.themeUnsubs.push(bindThemeToggleButton(themeBtn));
    }

    hud.querySelector("[data-hud='home']")?.addEventListener("click", () => {
      this.opts.onNavigate("/");
    });
    hud.querySelector("[data-hud='prev']")?.addEventListener("click", () => {
      this.stepBackward();
    });
    hud.querySelector("[data-hud='next']")?.addEventListener("click", () => {
      this.stepForward();
    });
    hud.querySelector("[data-hud='grid']")?.addEventListener("click", () => {
      this.toggleGridOverview();
    });
    hud.querySelector("[data-hud='notes']")?.addEventListener("click", () => {
      this.toggleNotes();
    });
    hud.querySelector("[data-hud='presenter']")?.addEventListener("click", () => {
      this.startPresenting();
    });
    hud.querySelector("[data-hud='laser']")?.addEventListener("click", () => {
      this.toggleLaser();
    });
    hud.querySelector("[data-hud='comments']")?.addEventListener("click", () => {
      this.togglePinMode();
    });
    hud.querySelector("[data-hud='edit']")?.addEventListener("click", () => {
      void this.enterEditMode();
    });
    hud.querySelector("[data-hud='full-version']")?.addEventListener("click", () => {
      this.opts.onNavigate(`/${encodeURIComponent(this.opts.slug)}${deckQuery(this.opts.token)}`);
    });
    hud.querySelector("[data-hud='fullscreen']")?.addEventListener("click", () => {
      this.toggleFullscreen();
    });
    hud.querySelector("[data-hud='share']")?.addEventListener("click", (e) => {
      e.stopPropagation();
      this.togglePopover("share", e.currentTarget as HTMLElement);
    });
    hud.querySelector("[data-hud='export']")?.addEventListener("click", (e) => {
      e.stopPropagation();
      this.togglePopover("export", e.currentTarget as HTMLElement);
    });

    this.mountEl.appendChild(hud);
    this.hudEl = hud;
    this.updateHudState();
  }

  private updateHudState(): void {
    if (!this.hudEl || !this.deck) return;
    const total = this.visibleSlides.length;
    const current = total > 0 ? this.currentVisibleIndex + 1 : 0;
    const counter = this.hudEl.querySelector("[data-hud='grid']") as HTMLElement;
    counter.innerHTML = `<span>${pad2(current)}</span><span class="dm-ui-counter-total">/ ${pad2(total)}</span>`;
    const progress = this.hudEl.querySelector("[data-hud='progress']") as HTMLElement;
    progress.style.transform = `scaleX(${total > 0 ? current / total : 0})`;

    this.hudEl
      .querySelector("[data-hud='notes']")
      ?.classList.toggle("is-active", this.notesOpen);
    this.hudEl
      .querySelector("[data-hud='comments']")
      ?.classList.toggle("is-active", this.pinMode);
    this.hudEl
      .querySelector("[data-hud='laser']")
      ?.classList.toggle("is-active", this.laserOn);
    this.hudEl
      .querySelector("[data-hud='share']")
      ?.classList.toggle("is-active", this.activePopover === "share");
    this.hudEl
      .querySelector("[data-hud='export']")
      ?.classList.toggle("is-active", this.activePopover === "export");

    const openCount = this.deck.comments.filter((c) => c.status === "open").length;
    const badge = this.hudEl.querySelector("[data-hud='comment-count']") as HTMLElement;
    badge.hidden = openCount === 0;
    badge.textContent = openCount > 99 ? "99+" : String(openCount);

    const pinned = this.pinMode || this.notesOpen || this.activePopover !== null || this.gridOpen;
    this.hudEl.classList.toggle("is-pinned", pinned);
    if (pinned) this.hudEl.classList.remove("is-idle");
    this.renderHudAvatars();
  }

  private renderHudAvatars(): void {
    if (!this.hudEl) return;
    const sepEl = this.hudEl.querySelector("[data-hud='collab-sep']") as HTMLElement | null;
    const stackEl = this.hudEl.querySelector("[data-hud='avatars']") as HTMLElement | null;
    if (!sepEl || !stackEl) return;
    if (this.hudPresence?.el !== stackEl) {
      this.hudPresence?.stack.destroy();
      this.hudPresence = {
        el: stackEl,
        stack: new PresenceStack(stackEl, {
          users: () => (this.collabClient ? this.presenceUsers : []),
          selfSessionId: () => this.collabClient?.sessionId ?? null,
          max: 4,
          slideInfo: (slideId) => {
            const idx = this.deck?.slides.findIndex((s) => s.id === slideId) ?? -1;
            return idx >= 0 && this.deck ? { number: idx + 1, title: this.deck.slides[idx].title } : null;
          },
        }),
      };
    }
    this.hudPresence.stack.render();
    const any = this.hudPresence.stack.count > 0;
    sepEl.style.display = any ? "" : "none";
    stackEl.style.display = any ? "inline-flex" : "none";
  }

  private bumpHudActivity = (): void => {
    if (!this.hudEl || this.editMode) return;
    this.hudEl.classList.remove("is-idle");
    if (this.idleTimer !== null) window.clearTimeout(this.idleTimer);
    this.idleTimer = window.setTimeout(() => {
      if (!this.destroyed && this.hudEl && !this.hudEl.classList.contains("is-pinned")) {
        this.hudEl.classList.add("is-idle");
      }
    }, 2600);
  };

  private toggleNotes(): void {
    this.notesOpen = !this.notesOpen;
    const slides = this.visibleSlides;
    if (slides[this.currentVisibleIndex]) {
      this.updateNotesDrawer(
        slides[this.currentVisibleIndex],
        this.currentVisibleIndex,
        slides.length,
      );
    }
    this.updateHudState();
  }

  private togglePinMode(): void {
    this.pinMode = !this.pinMode;
    this.commentsOverlay.setStandaloneThreadPopover(!this.editMode);
    this.syncCommentsOverlay();
    this.editorStudio?.setPinMode(this.pinMode);
    this.updateHudState();
    if (this.pinMode) {
      this.opts.onNotify("Comment mode: click any element on the slide to pin feedback", "info");
    }
  }

  private syncCommentsOverlay(): void {
    if (!this.deck || this.editMode) return;
    const slide = this.visibleSlides[this.currentVisibleIndex];
    this.commentsOverlay.setStandaloneThreadPopover(true);
    this.commentsOverlay.setState({
      surface: this.slideFrames[this.currentVisibleIndex] ?? null,
      slideId: slide?.id || "",
      comments: this.deck.comments,
      pinMode: this.pinMode,
      showPins: this.pinMode,
    });
  }

  // ---------- Popovers (Share & Export) ----------

  private closePopover(): void {
    if (this.popoverEl) {
      this.popoverEl.remove();
      this.popoverEl = null;
    }
    this.closeExportMenu?.();
    this.closeExportMenu = null;
    this.activePopover = null;
    this.updateHudState();
  }

  private togglePopover(kind: "share" | "export", anchorEl: HTMLElement): void {
    if (this.activePopover === kind) {
      this.closePopover();
      return;
    }
    this.closePopover();
    this.activePopover = kind;
    this.updateHudState();

    if (kind === "export") {
      this.openExportMenu(anchorEl);
      return;
    }

    const pop = document.createElement("div");
    pop.className = "dm-ui-popover";
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", "Share");
    document.body.appendChild(pop);
    this.popoverEl = pop;
    this.renderSharePopover(pop);

    // offsetWidth/Height ignore the entry animation's scale, unlike the bounding rect.
    const rect = anchorEl.getBoundingClientRect();
    const left = Math.max(
      12,
      Math.min(
        window.innerWidth - pop.offsetWidth - 12,
        rect.left + rect.width / 2 - pop.offsetWidth / 2,
      ),
    );
    const barTop = (this.hudEl ?? anchorEl).getBoundingClientRect().top;
    const top = Math.max(12, barTop - pop.offsetHeight - 6);
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  }

  private renderSharePopover(pop: HTMLElement): void {
    if (!this.deck) return;
    const m = this.deck.manifest;
    const isAdmin = this.deck.accessRole === "admin" || !this.deck.accessRole;
    const buildShareUrl = (): string => {
      const origin = window.location.origin;
      const base = `${origin}/${encodeURIComponent(m.slug)}`;
      if (m.visibility === "unlisted" && m.shareToken) {
        return `${base}?token=${encodeURIComponent(m.shareToken)}`;
      }
      return base;
    };

    pop.innerHTML = `
      <h3 class="dm-ui-popover-title">Share</h3>
      <div class="dm-ui-field">
        <label class="dm-ui-label" for="dm-ui-share-vis">Who can view</label>
        <select class="dm-ui-select" id="dm-ui-share-vis" data-share="vis" ${isAdmin ? "" : "disabled"}>
          <option value="private" ${m.visibility === "private" ? "selected" : ""}>Private · signed-in or invited</option>
          <option value="unlisted" ${m.visibility === "unlisted" ? "selected" : ""}>Unlisted · anyone with the link</option>
          <option value="public" ${m.visibility === "public" ? "selected" : ""}>Public · anyone</option>
        </select>
      </div>
      <div class="dm-ui-field">
        <label class="dm-ui-label" for="dm-ui-share-url">Link</label>
        <div class="dm-ui-inline-field">
          <input class="dm-ui-input dm-ui-mono" id="dm-ui-share-url" type="text" readonly value="${escapeHtml(buildShareUrl())}" data-share="url" />
          <button type="button" class="dm-ui-btn dm-ui-btn--primary" data-share="copy">${icon("copy", 14)}Copy</button>
        </div>
      </div>
      ${
        isAdmin && m.visibility === "unlisted"
          ? `<button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--block" data-share="regen">Generate a new link</button>
             <p class="dm-ui-hint">A new link stops the current one from working.</p>`
          : `<p class="dm-ui-hint">${
              !isAdmin
                ? "Only the deck admin can change who can view."
                : m.visibility === "private"
                  ? "Only signed-in admins and invited collaborators can open this deck."
                  : "Anyone with the link can view the deck and pin review comments."
            }</p>`
      }
      ${
        isAdmin || this.canConnectAgent()
          ? `<div class="dm-ui-popover-sep"></div>
             ${isAdmin ? `<button type="button" class="dm-ui-btn dm-ui-btn--block" data-share="invite">${icon("plus", 15)}Invite people</button>` : ""}
             ${
               this.canConnectAgent()
                 ? `<button type="button" class="dm-ui-btn dm-ui-btn--block" data-share="agent">${icon("sparkle", 15)}Connect your AI agent</button>`
                 : ""
             }`
          : ""
      }
    `;

    const visSelect = pop.querySelector("[data-share='vis']") as HTMLSelectElement;
    visSelect.addEventListener("change", async () => {
      try {
        const res = await updateDeck(m.slug, {
          visibility: visSelect.value as typeof m.visibility,
        });
        this.deck!.manifest = res.manifest;
        this.renderSharePopover(pop);
        this.opts.onNotify(`This deck is now ${res.manifest.visibility}`, "success");
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          const ok = await this.opts.onRequireAuth();
          if (ok) {
            visSelect.dispatchEvent(new Event("change"));
            return;
          }
        }
        visSelect.value = m.visibility;
        this.opts.onNotify(
          err instanceof Error ? err.message : "Failed to update visibility",
          "error",
        );
      }
    });

    pop.querySelector("[data-share='copy']")?.addEventListener("click", async () => {
      const urlInput = pop.querySelector("[data-share='url']") as HTMLInputElement;
      try {
        await navigator.clipboard.writeText(urlInput.value);
        this.opts.onNotify("Link copied", "success");
      } catch {
        urlInput.select();
        this.opts.onNotify("Couldn’t copy. The link is selected, press ⌘/Ctrl+C.", "error");
      }
    });

    pop.querySelector("[data-share='regen']")?.addEventListener("click", async () => {
      try {
        const res = await updateDeck(m.slug, { regenerateShareToken: true });
        this.deck!.manifest = res.manifest;
        this.renderSharePopover(pop);
        this.opts.onNotify("New link generated. The old one no longer works.", "success");
      } catch (err) {
        this.opts.onNotify(
          err instanceof Error ? err.message : "Failed to regenerate token",
          "error",
        );
      }
    });

    pop.querySelector("[data-share='invite']")?.addEventListener("click", () => {
      this.closePopover();
      void this.openInviteModal();
    });

    pop.querySelector("[data-share='agent']")?.addEventListener("click", () => {
      this.closePopover();
      this.openAgentModal();
    });
  }

  /** The admin and invited people can connect an AI agent; anonymous viewers cannot. */
  private canConnectAgent(): boolean {
    const role = this.deck?.accessRole;
    return !this.opts.shareVariant && (role === undefined || role === "admin" || role === "editor" || role === "reviewer");
  }

  private openAgentModal(): void {
    if (!this.deck || !this.canConnectAgent()) return;
    this.closeAgentModalFn?.();
    this.closeAgentModalFn = openAgentConnectModal({
      slug: this.deck.manifest.slug,
      deckTitle: this.deck.manifest.title,
      role: this.deck.accessRole ?? "admin",
      personName: this.deck.currentActor?.name,
      onNotify: this.opts.onNotify,
    });
  }

  private startCollabClient(): void {
    if (!this.deck || this.collabClient || this.destroyed) return;
    this.collabClient = new DeckCollabClient(this.deck.manifest.slug, {
      onConnectionChange: (connected) => {
        this.collabConnected = connected;
        this.editorStudio?.setCollabConnected(connected);
      },
      onPresence: (users) => {
        this.presenceUsers = users;
        this.renderHudAvatars();
        this.editorStudio?.setPresenceUsers(users, this.collabClient?.sessionId ?? null);
      },
      onSlideUpdated: ({ slide, manifest, source, agent }) => {
        if (!this.deck) return;
        const idx = this.deck.slides.findIndex((s) => s.id === slide.id);
        // The editor shares this deck object; it needs the old version to show what changed.
        const old = idx >= 0 ? this.deck.slides[idx] : undefined;
        const previous = old ? { html: old.html, title: old.title } : undefined;
        if (idx >= 0) {
          this.deck.slides[idx] = slide;
        }
        if (manifest) this.deck.manifest = manifest;
        if (this.editMode && this.editorStudio) {
          this.editorStudio.applyRemoteSlideUpdate(slide, manifest, { source, agent, previous });
          // Hiding or showing the open slide changes how the URL names it.
          this.syncUrl();
        } else if (!this.opts.print) {
          this.renderPlayerMode();
        }
      },
      onSlideCreated: ({ slide, source, agent }) => {
        void this.reloadDeckFromRemote().then((fresh) => {
          if (fresh && this.editMode) this.editorStudio?.noteRemoteSlideCreated(slide.id, source, agent);
        });
      },
      onSlideDeleted: () => {
        void this.reloadDeckFromRemote();
      },
      onSlidesReordered: () => {
        void this.reloadDeckFromRemote();
      },
      onDeckUpdated: ({ manifest, deckCss, themeCss }) => {
        if (!this.deck) return;
        this.deck.manifest = manifest;
        if (deckCss !== undefined) this.deck.deckCss = deckCss;
        if (themeCss !== undefined) this.deck.themeCss = themeCss;
        document.title = `${manifest.title} · Decktron`;
        setActiveDeckStyles(this.deck.themeCss, this.deck.manifest.tokens, this.deck.deckCss);
        if (this.editMode && this.editorStudio) {
          this.editorStudio.applyRemoteDeckState(this.deck);
        } else if (!this.opts.print) {
          this.renderPlayerMode();
        }
      },
      onCommentAdded: ({ comment }) => {
        if (!this.deck) return;
        if (!this.deck.comments.some((c) => c.id === comment.id)) {
          this.deck.comments.push(comment);
        }
        this.editorStudio?.refreshComments(this.deck.comments);
        this.syncCommentsOverlay();
        this.updateHudState();
      },
      onCommentUpdated: ({ comment }) => {
        if (!this.deck) return;
        const exists = this.deck.comments.some((c) => c.id === comment.id);
        this.deck.comments = exists
          ? this.deck.comments.map((c) => (c.id === comment.id ? comment : c))
          : [...this.deck.comments, comment];
        this.editorStudio?.refreshComments(this.deck.comments);
        this.syncCommentsOverlay();
        this.updateHudState();
      },
      onCommentDeleted: ({ id }) => {
        if (!this.deck) return;
        this.deck.comments = this.deck.comments.filter((c) => c.id !== id);
        this.editorStudio?.refreshComments(this.deck.comments);
        this.syncCommentsOverlay();
        this.updateHudState();
      },
      onSyncImported: () => {
        void this.reloadDeckFromRemote().then((fresh) => {
          if (fresh) {
            this.opts.onNotify("Presentation updated live", "info");
          }
        });
      },
      onCollaboratorRevoked: ({ collaboratorId }) => {
        if (this.deck?.currentActor?.actorId === collaboratorId) {
          this.opts.onNotify("Your collaborator access to this deck was revoked.", "error");
          this.opts.onNavigate("/");
        }
      },
    });
    this.collabClient.start();
    const initialSlide = this.visibleSlides[this.currentVisibleIndex];
    this.collabClient.updateState(
      initialSlide?.id ?? null,
      this.editMode ? "editing" : "viewing",
    );
  }

  private async reloadDeckFromRemote(): Promise<FullDeckPayload | null> {
    if (!this.deck || this.destroyed) return null;
    try {
      const fresh = await getDeck(this.opts.slug, this.opts.token, this.opts.shareVariant);
      if (this.destroyed) return null;
      this.deck = fresh;
      document.title = `${fresh.manifest.title} · Decktron`;
      setActiveDeckStyles(fresh.themeCss, fresh.manifest.tokens, fresh.deckCss);
      if (this.editMode && this.editorStudio) {
        this.editorStudio.applyRemoteDeckState(fresh);
        this.syncUrl();
      } else if (!this.opts.print) {
        this.renderPlayerMode();
      }
      return fresh;
    } catch {
      return null;
    }
  }

  private async openInviteModal(): Promise<void> {
    if (!this.deck) return;
    if (this.deck.accessRole !== "admin") {
      const auth = await this.opts.getAuthStatus();
      if (!auth.authenticated && auth.authConfigured && !auth.allowInsecureDev) {
        const ok = await this.opts.onRequireAuth();
        if (!ok) return;
        await this.reloadDeckFromRemote();
      }
    }
    if (!this.deck || this.deck.accessRole !== "admin") {
      this.opts.onNotify("Admin access required to manage collaborators.", "info");
      return;
    }
    this.closeInviteModalFn?.();
    this.closeInviteModalFn = openCollaboratorsModal({
      slug: this.deck.manifest.slug,
      deckTitle: this.deck.manifest.title,
      slides: this.deck.manifest.slides,
      presenceUsers: this.presenceUsers,
      onNotify: this.opts.onNotify,
    });
  }

  private openExportMenu(anchorEl: HTMLElement): void {
    this.closeExportMenu = openMenu(
      anchorEl,
      [
        ...(this.opts.shareVariant
          ? []
          : [
              {
                label: "Share version",
                description: "Without private content and speaker notes; export from there",
                icon: "eye-off" as const,
                onSelect: () => {
                  if (!this.deck) return;
                  this.opts.onNavigate(
                    `/${encodeURIComponent(this.deck.manifest.slug)}${deckQuery(this.opts.token, true)}`,
                  );
                },
              },
              { separator: true as const },
            ]),
        {
          label: "PDF",
          description: "16:9 pages without margins, straight to Downloads",
          icon: "file",
          onSelect: () => void this.handleExportPdf(),
        },
        {
          label: "Print layout",
          description: "Browser print dialog, with selectable text",
          icon: "file",
          onSelect: () => this.handlePrintLayout(),
        },
        {
          label: "PowerPoint",
          description: "Editable .pptx with speaker notes",
          icon: "download",
          onSelect: () => void this.handleExportPptx(),
        },
        {
          label: "Standalone HTML",
          description: "One self-contained file with assets",
          icon: "code",
          onSelect: () => this.handleExportHtml(),
        },
        { separator: true },
        {
          label: "All slides on one page",
          description: "Scroll through the whole deck",
          icon: "stack",
          onSelect: () => {
            if (!this.deck) return;
            const q = deckQuery(this.opts.token, this.opts.shareVariant, ["all"]);
            this.opts.onNavigate(`/${encodeURIComponent(this.deck.manifest.slug)}${q}`);
          },
        },
      ],
      {
        placement: "top",
        align: "end",
        minWidth: 260,
        onClose: () => {
          this.closeExportMenu = null;
          if (this.activePopover === "export") {
            this.activePopover = null;
            this.updateHudState();
          }
        },
      },
    );
  }

  // ---------- Grid Overview & Demo Settings Modals ----------

  private closeModal(): void {
    if (this.modalEl) {
      this.modalEl.remove();
      this.modalEl = null;
    }
    this.gridOpen = false;
    this.updateHudState();
  }

  private toggleGridOverview(): void {
    if (this.gridOpen) {
      this.closeModal();
      return;
    }
    if (!this.deck) return;
    this.closePopover();
    this.gridOpen = true;
    this.updateHudState();

    const slides = this.visibleSlides;
    const backdrop = document.createElement("div");
    backdrop.className = "dm-ui-modal-backdrop";
    backdrop.innerHTML = `
      <div class="dm-ui-modal dm-ui-modal--xl">
        <div class="dm-ui-modal-header">
          <h3 class="dm-ui-modal-title">${escapeHtml(this.deck.manifest.title)}<span>${slides.length} slide${slides.length === 1 ? "" : "s"}</span></h3>
          ${CLOSE_BUTTON}
        </div>
        <div class="dm-ui-modal-body">
          <div class="dm-ui-overview-grid" data-grid></div>
        </div>
      </div>
    `;

    const grid = backdrop.querySelector("[data-grid]") as HTMLElement;
    const thumbs: SlideFrame[] = [];
    slides.forEach((slide, index) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = `dm-ui-overview-card${
        index === this.currentVisibleIndex ? " is-current" : ""
      }`;

      const box = document.createElement("div");
      box.className = "dm-ui-thumb-box";
      const miniStage = document.createElement("div");
      miniStage.className = "dm-ui-thumb-stage";
      const thumb = createSlideFrame(
        slide,
        index,
        slides.length,
        this.deck!.manifest,
        this.effectiveToken(),
        { mode: "overview", active: true },
      );
      thumbs.push(thumb);
      miniStage.appendChild(thumb.el);
      box.appendChild(miniStage);

      const foot = document.createElement("div");
      foot.className = "dm-ui-thumb-foot";
      foot.innerHTML = `
        <span class="dm-ui-thumb-num">${pad2(index + 1)}</span>
        <span class="dm-ui-thumb-title">${escapeHtml(slide.title)}</span>
      `;
      if (index === this.currentVisibleIndex) card.setAttribute("aria-current", "true");

      card.appendChild(box);
      card.appendChild(foot);
      card.addEventListener("click", () => {
        this.closeModal();
        this.showSlide(index);
      });
      grid.appendChild(card);

      requestAnimationFrame(() => {
        if (box.clientWidth > 0) {
          miniStage.style.transform = `scale(${box.clientWidth / 1920})`;
        }
      });
    });

    document.body.appendChild(backdrop);
    this.modalEl = backdrop;
    thumbs.forEach((thumb) => thumb.ensureWritten());
    // G still toggles the overview while it is open, so page shortcuts stay live.
    enhanceModal(backdrop, () => this.closeModal(), { allowGlobalKeys: true });
    (grid.querySelector(".is-current") as HTMLElement | null)?.focus();
  }

  private openDemoBaseModal(): void {
    if (!this.deck) return;
    this.closeModal();
    const current =
      localStorage.getItem("dm-demo-base") || this.deck.manifest.demoBaseUrl || "";

    const backdrop = document.createElement("div");
    backdrop.className = "dm-ui-modal-backdrop";
    backdrop.innerHTML = `
      <div class="dm-ui-modal dm-ui-modal--sm">
        <div class="dm-ui-modal-header">
          <h3 class="dm-ui-modal-title">Demo base URL</h3>
          ${CLOSE_BUTTON}
        </div>
        <form class="dm-ui-modal-body">
          <p class="dm-ui-hint">Slides with a relative demo link open against this address. It is stored in this browser only.</p>
          <div class="dm-ui-field">
            <label class="dm-ui-label" for="dm-ui-demo-base">Base URL</label>
            <input class="dm-ui-input dm-ui-mono" id="dm-ui-demo-base" name="base" type="text" placeholder="http://127.0.0.1:8080" value="${escapeHtml(current)}" autocomplete="off" spellcheck="false" />
          </div>
        </form>
        <div class="dm-ui-modal-footer">
          <button type="button" class="dm-ui-btn" data-reset>Reset</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--primary" data-save>Save</button>
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);
    this.modalEl = backdrop;
    const input = backdrop.querySelector("input[name='base']") as HTMLInputElement;
    input.focus();

    const save = () => {
      const val = input.value.trim().replace(/\/$/, "");
      if (val) localStorage.setItem("dm-demo-base", val);
      else localStorage.removeItem("dm-demo-base");
      this.closeModal();
      this.opts.onNotify("Demo base URL saved", "success");
    };

    enhanceModal(backdrop, () => this.closeModal());
    backdrop.querySelector("[data-reset]")?.addEventListener("click", () => {
      localStorage.removeItem("dm-demo-base");
      this.closeModal();
      this.opts.onNotify("Demo base URL reset to the deck default", "info");
    });
    backdrop.querySelector("[data-save]")?.addEventListener("click", save);
    backdrop.querySelector("form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      save();
    });
  }

  // ---------- Edit Studio Transition ----------

  private async enterEditMode(): Promise<void> {
    if (!this.deck || this.editMode) return;
    if (this.opts.shareVariant) {
      // Saving from here would overwrite slides with their redacted copies.
      this.opts.onNotify("The share version is read-only. Open the normal view to edit.", "info");
      return;
    }
    const role = this.deck.accessRole;
    if (role === "reviewer") {
      this.opts.onNotify(
        "Reviewer access: view slides and pin comments. Ask an admin for Editor access to edit.",
        "info",
      );
      return;
    }
    if (role !== "admin" && role !== "editor") {
      const auth = await this.opts.getAuthStatus();
      if (!auth.authenticated && auth.authConfigured && !auth.allowInsecureDev) {
        const loggedIn = await this.opts.onRequireAuth();
        if (!loggedIn) return;
        await this.reloadDeckFromRemote();
        if (!this.deck) return;
      }
    }

    this.closeModal();
    this.closePopover();
    this.notesOpen = false;
    this.editMode = true;

    // At load, the slide from the URL (it may be hidden, so the player could not show it).
    const fromUrl = this.startSlideId;
    this.startSlideId = null;
    const startId =
      fromUrl && this.deck.slides.some((s) => s.id === fromUrl)
        ? fromUrl
        : this.visibleSlides[this.currentVisibleIndex]?.id ?? null;
    const fullIndex = Math.max(0, startId ? this.deck.slides.findIndex((s) => s.id === startId) : 0);
    this.editSlideId = this.deck.slides[fullIndex]?.id ?? null;
    this.syncUrl();
    this.collabClient?.updateState(this.editSlideId, "editing");

    if (this.hudEl) this.hudEl.style.display = "none";
    if (this.notesEl) this.notesEl.style.display = "none";
    if (this.stageEl) this.stageEl.style.display = "none";
    document.body.classList.remove("dm-deck");

    this.commentsOverlay.setStandaloneThreadPopover(false);
    this.editorStudio = new EditorStudio(this.mountEl, {
      deck: this.deck,
      token: this.effectiveToken(),
      initialSlideIndex: fullIndex,
      commentsOverlay: this.commentsOverlay,
      pinMode: this.pinMode,
      isAdmin: this.deck.accessRole === "admin",
      presenceUsers: this.presenceUsers,
      collabSessionId: this.collabClient?.sessionId ?? null,
      collabConnected: this.collabConnected,
      onActiveSlideChange: (slideId) => {
        this.editSlideId = slideId;
        this.syncUrl();
        this.collabClient?.updateState(slideId, "editing");
      },
      onOpenInvite: () => {
        void this.openInviteModal();
      },
      onConnectAgent: () => this.openAgentModal(),
      onPinModeToggle: () => this.togglePinMode(),
      onExitEdit: () => {
        void this.exitEditMode();
      },
      onExitToDashboard: () => this.opts.onNavigate("/"),
      onDeckChanged: (updatedDeck, idx) => {
        this.deck = updatedDeck;
        const slide = updatedDeck.slides[idx];
        const visIdx = this.visibleSlides.findIndex((s) => s.id === slide?.id);
        if (visIdx >= 0) this.currentVisibleIndex = visIdx;
        this.editSlideId = slide?.id ?? this.editSlideId;
        this.syncUrl();
        this.collabClient?.updateState(slide?.id ?? null, "editing");
      },
      onExportPptx: () => this.handleExportPptx(),
      onExportPdf: () => this.handleExportPdf(),
      onExportHtml: () => this.handleExportHtml(),
      onNotify: this.opts.onNotify,
      onRequireAuth: this.opts.onRequireAuth,
    });

    this.editorStudio.onCommentAction({
      onResolveToggle: (c) => this.handleResolveToggle(c),
      onDeleteComment: (c) => this.handleDeleteComment(c),
      onCopyAiPrompt: () => this.handleCopyAiPrompt(),
    });
  }

  private async exitEditMode(): Promise<void> {
    if (!this.editMode) return;
    if (this.editorStudio) {
      await this.editorStudio.flushAndDestroy();
      this.editorStudio = null;
    }
    this.editMode = false;
    this.editSlideId = null;
    this.renderPlayerMode();
  }

  // ---------- Comment Mutations & Exports ----------

  private async handleResolveToggle(comment: InlineComment): Promise<void> {
    if (!this.deck) return;
    const nextStatus = comment.status === "open" ? "resolved" : "open";
    try {
      const updated = await updateComment(
        this.deck.manifest.slug,
        comment.id,
        { status: nextStatus },
        this.effectiveToken(),
      );
      this.deck.comments = this.deck.comments.map((c) => (c.id === updated.id ? updated : c));
      this.editorStudio?.refreshComments(this.deck.comments, updated.id);
      this.syncCommentsOverlay();
      this.updateHudState();
      this.opts.onNotify(
        nextStatus === "resolved" ? "Comment resolved" : "Comment reopened",
        "success",
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        const ok = await this.opts.onRequireAuth();
        if (ok) await this.handleResolveToggle(comment);
        return;
      }
      this.opts.onNotify(err instanceof Error ? err.message : "Failed to update comment", "error");
    }
  }

  private async handleDeleteComment(comment: InlineComment): Promise<void> {
    if (!this.deck) return;
    try {
      await deleteComment(this.deck.manifest.slug, comment.id, this.effectiveToken());
      this.deck.comments = this.deck.comments.filter((c) => c.id !== comment.id);
      this.editorStudio?.refreshComments(this.deck.comments, null);
      this.syncCommentsOverlay();
      this.updateHudState();
      this.opts.onNotify("Comment deleted", "info");
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        const ok = await this.opts.onRequireAuth();
        if (ok) await this.handleDeleteComment(comment);
        return;
      }
      this.opts.onNotify(err instanceof Error ? err.message : "Failed to delete comment", "error");
    }
  }

  private async handleCopyAiPrompt(): Promise<void> {
    if (!this.deck) return;
    await copyCommentsPrompt(
      this.deck.manifest.slug,
      this.deck.comments,
      this.deck.slides,
    );
    this.opts.onNotify("Review prompt copied", "success");
  }

  private async handleExportPdf(): Promise<void> {
    if (!this.deck) return;
    const slug = this.deck.manifest.slug;
    const fileName = this.opts.shareVariant ? `${slug}-share.pdf` : `${slug}.pdf`;
    // One toast that counts up, not one per step.
    const id = `export-pdf-${slug}`;
    try {
      await exportDeckToPdfFile(this.deck, this.effectiveToken(), {
        fileName,
        onProgress: (msg, progress) => this.opts.onNotify(msg, "info", { id, progress }),
      });
      this.opts.onNotify(`Exported ${fileName}`, "success", { id });
    } catch (err) {
      this.opts.onNotify(err instanceof Error ? err.message : "PDF export failed", "error", { id });
    }
  }

  private handlePrintLayout(): void {
    if (!this.deck) return;
    exportDeckToPdf(this.deck.manifest.slug, this.effectiveToken(), this.opts.shareVariant);
  }

  private handleExportHtml(): void {
    if (!this.deck) return;
    exportDeckToHtml(this.deck.manifest.slug, this.effectiveToken(), this.opts.shareVariant);
  }

  private async handleExportPptx(): Promise<void> {
    if (!this.deck) return;
    const id = `export-pptx-${this.deck.manifest.slug}`;
    try {
      await exportDeckToPptx(this.deck, this.effectiveToken(), (msg, progress) => {
        this.opts.onNotify(msg, "info", { id, progress });
      });
      this.opts.onNotify(`Exported ${this.deck.manifest.slug}.pptx`, "success", { id });
    } catch (err) {
      this.opts.onNotify(err instanceof Error ? err.message : "PPTX export failed", "error", { id });
    }
  }

  private toggleFullscreen(): void {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void document.documentElement.requestFullscreen?.();
    }
  }

  // ---------- Presenting with two windows ----------

  /** This window takes part in a presentation: as presenter (notes) or audience (slides). */
  private joinPresentation(role: PresentRole, sessionId: string): void {
    if (!this.deck) return;
    this.present?.close();
    this.present = new PresentLink(this.deck.manifest.slug, sessionId, role, (msg, from) => this.handlePresentMessage(msg, from));
    window.removeEventListener("pagehide", this.handlePresentPageHide);
    window.addEventListener("pagehide", this.handlePresentPageHide);
    // A window that (re)joins asks the other one where the presentation is.
    this.present.post({ type: "hello" });
  }

  private handlePresentPageHide = (): void => {
    this.present?.post({ type: "bye" });
  };

  private handlePresentMessage(msg: PresentMessage, from: PresentRole): void {
    if (!this.deck || this.editMode) return;
    if (this.present?.role === "presenter" && from === "audience" && msg.type !== "bye") {
      this.setAudienceState("connected");
    }
    switch (msg.type) {
      case "hello": {
        const slide = this.visibleSlides[this.currentVisibleIndex];
        if (slide) this.present?.post({ type: "state", slideId: slide.id, step: this.currentStep });
        this.present?.post({ type: "black", on: this.blackOn });
        return;
      }
      case "state":
        this.applyRemoteState(msg.slideId, msg.step);
        return;
      case "laser":
        this.showLaser(msg.x, msg.y);
        return;
      case "laser-off":
        this.hideLaser();
        return;
      case "black":
        this.setBlack(msg.on, false);
        return;
      case "bye":
        if (this.present?.role === "presenter") this.setAudienceState("closed");
        this.hideLaser();
        return;
      case "end":
        if (this.present?.role === "audience") this.leaveAsAudience();
        return;
    }
  }

  /** The other window moved: show the same slide at the same click. */
  private applyRemoteState(slideId: string, step: PresentStep): void {
    const index = this.visibleSlides.findIndex((s) => s.id === slideId);
    if (index < 0) return;
    this.applyingRemote = true;
    try {
      if (this.gridOpen) this.closeModal();
      if (index !== this.currentVisibleIndex) {
        this.showSlide(index, step === "end" ? { revealAllSteps: true } : { step });
        return;
      }
      const root = this.slideFrames[index]?.root;
      if (!root) return;
      const max = getSlideStepCount(root);
      const target = step === "end" ? max : Math.min(step, max);
      if (target !== this.currentStep) {
        this.currentStep = target;
        applySlideStep(root, target);
      }
      this.updatePresenter();
    } finally {
      this.applyingRemote = false;
    }
  }

  private sendState(slideId: string, step: PresentStep): void {
    if (!this.present || this.applyingRemote) return;
    this.present.post({ type: "state", slideId, step });
  }

  /** A click within the slide. */
  private afterStep(): void {
    const slide = this.visibleSlides[this.currentVisibleIndex];
    if (slide) this.sendState(slide.id, this.currentStep);
    this.updatePresenter();
  }

  private updatePresenter(): void {
    if (!this.presenterConsole || !this.deck) return;
    const root = this.slideFrames[this.currentVisibleIndex]?.root;
    this.presenterConsole.update(
      {
        slides: this.visibleSlides,
        index: this.currentVisibleIndex,
        step: this.currentStep,
        stepCount: root ? getSlideStepCount(root) : 0,
        laser: this.laserOn,
        black: this.blackOn,
        audience: this.audienceState,
      },
      this.deck.manifest,
      this.effectiveToken(),
    );
  }

  private setAudienceState(state: AudienceState): void {
    if (this.audienceState === state) return;
    this.audienceState = state;
    this.updatePresenter();
  }

  /**
   * Turns this window into the presenter's (notes, previews, timer) and opens
   * the slides in a second window for the projector.
   */
  private startPresenting(): void {
    if (!this.deck || this.editMode || this.present || this.opts.shareVariant) return;
    const sessionId = newPresentSessionId();
    this.closeModal();
    this.closePopover();
    this.notesOpen = false;
    if (this.pinMode) this.togglePinMode();
    const params = new URLSearchParams(window.location.search);
    params.set("presenter", sessionId);
    history.replaceState(null, "", `${window.location.pathname}?${params.toString()}${window.location.hash}`);
    this.joinPresentation("presenter", sessionId);
    this.openAudienceWindow();
    this.renderPlayerMode();
  }

  private audienceUrl(sessionId: string): string {
    const params = new URLSearchParams(window.location.search);
    params.delete("presenter");
    params.delete("edit");
    params.set("audience", sessionId);
    const slide = this.visibleSlides[this.currentVisibleIndex];
    return `${window.location.pathname}?${params.toString()}${slide ? `#${this.currentVisibleIndex + 1}` : ""}`;
  }

  /** Must run in a click or key press: browsers block pop-ups otherwise. */
  private openAudienceWindow(): void {
    if (!this.present || this.present.role !== "presenter") return;
    const opened = window.open(
      this.audienceUrl(this.present.sessionId),
      `decktron-audience-${this.present.sessionId}`,
      "popup=yes,width=1280,height=720",
    );
    if (opened) {
      this.setAudienceState("waiting");
    } else {
      this.setAudienceState("closed");
      this.opts.onNotify("The browser blocked the audience window. Allow pop-ups for this site, then click Open.", "error");
    }
  }

  /** Ends the presentation: the audience window closes, this one shows the slides again. */
  private endPresenting(): void {
    if (!this.present || this.present.role !== "presenter") return;
    this.present.post({ type: "end" });
    this.present.close();
    this.present = null;
    this.presenterConsole?.clearTimer();
    window.removeEventListener("pagehide", this.handlePresentPageHide);
    this.laserOn = false;
    this.blackOn = false;
    this.audienceState = "closed";
    const params = new URLSearchParams(window.location.search);
    params.delete("presenter");
    const search = params.toString();
    history.replaceState(null, "", `${window.location.pathname}${search ? `?${search}` : ""}${window.location.hash}`);
    this.renderPlayerMode();
  }

  /** The presenter ended: close this window, or stay as an ordinary presentation. */
  private leaveAsAudience(): void {
    this.present?.close();
    this.present = null;
    window.removeEventListener("pagehide", this.handlePresentPageHide);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    window.close();
    // Still here: the window was not opened by the presenter window (a reload keeps that, a new tab does not).
    const params = new URLSearchParams(window.location.search);
    params.delete("audience");
    const search = params.toString();
    history.replaceState(null, "", `${window.location.pathname}${search ? `?${search}` : ""}${window.location.hash}`);
    this.laserOn = false;
    this.setBlack(false, false);
    this.renderPlayerMode();
    this.opts.onNotify("The presenter ended the presentation.", "info");
  }

  // ---------- Laser pointer and black screen ----------

  private toggleLaser(): void {
    this.laserOn = !this.laserOn;
    this.guardEl?.classList.toggle("is-laser", this.laserOn);
    if (!this.laserOn) this.liftLaser();
    this.updateHudState();
    this.updatePresenter();
  }

  /** The pointer is over the slide here (fractions of its size): show it, and in the other window. */
  private pointLaser(x: number, y: number): void {
    this.showLaser(x, y);
    if (!this.present) return;
    this.pendingLaser = { x, y };
    if (this.laserFrame) return;
    // At most one message per frame.
    this.laserFrame = requestAnimationFrame(() => {
      this.laserFrame = 0;
      if (this.pendingLaser) this.present?.post({ type: "laser", ...this.pendingLaser });
      this.pendingLaser = null;
    });
  }

  private liftLaser(): void {
    this.hideLaser();
    this.pendingLaser = null;
    this.present?.post({ type: "laser-off" });
  }

  private showLaser(x: number, y: number): void {
    if (!this.laserEl) return;
    this.laserEl.hidden = false;
    this.laserEl.style.left = `${x * 1920}px`;
    this.laserEl.style.top = `${y * 1080}px`;
  }

  private hideLaser(): void {
    if (this.laserEl) this.laserEl.hidden = true;
  }

  /** Blacks out the slides (the audience's, and here). `share`: tell the other window. */
  private setBlack(on: boolean, share: boolean): void {
    this.blackOn = on;
    if (this.blackoutEl) this.blackoutEl.hidden = !on;
    if (share) this.present?.post({ type: "black", on });
    this.updatePresenter();
  }

  // ---------- Audience window: full screen ----------

  /** A window opened by script cannot go full screen on its own: one click or F does it. */
  private showFullscreenHint(): void {
    if (this.fullscreenHintDone || document.fullscreenElement) return;
    const hint = document.createElement("div");
    hint.className = "dm-ui-fullscreen-hint";
    hint.innerHTML = `
      <div><b>Audience window</b><span>Move it to the projector screen, then go full screen. The presenter window controls it.</span></div>
      <button type="button" class="dm-ui-btn dm-ui-btn--primary" data-fs="go">${icon("expand", 15)}Full screen <kbd class="dm-ui-kbd">F</kbd></button>
      <button type="button" class="dm-ui-btn dm-ui-btn--icon dm-ui-btn--ghost" data-fs="close" aria-label="Hide">${icon("x")}</button>
    `;
    hint.addEventListener("click", (e) => {
      e.stopPropagation();
      const action = (e.target as HTMLElement).closest<HTMLElement>("[data-fs]")?.dataset.fs;
      if (action === "go") this.toggleFullscreen();
      if (action) this.hideFullscreenHint();
    });
    this.mountEl.appendChild(hint);
    this.fullscreenHintEl = hint;
    document.removeEventListener("fullscreenchange", this.handleFullscreenChange);
    document.addEventListener("fullscreenchange", this.handleFullscreenChange);
  }

  private hideFullscreenHint(): void {
    this.fullscreenHintDone = true;
    this.fullscreenHintEl?.remove();
    this.fullscreenHintEl = null;
  }

  private handleFullscreenChange = (): void => {
    if (document.fullscreenElement) this.hideFullscreenHint();
  };

  // ---------- Event Listeners ----------

  private handleDocumentClick = (e: MouseEvent): void => {
    if (this.popoverEl && !this.popoverEl.contains(e.target as Node)) {
      this.closePopover();
    }
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (isTextInputTarget(e.target)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.key === "Escape") {
      if (this.modalEl) {
        this.closeModal();
        return;
      }
      if (this.popoverEl) {
        this.closePopover();
        return;
      }
      if (this.laserOn) {
        this.toggleLaser();
        return;
      }
      if (this.blackOn) {
        this.setBlack(false, true);
        return;
      }
      if (this.pinMode) {
        this.togglePinMode();
        return;
      }
      if (this.notesOpen) {
        this.toggleNotes();
        return;
      }
      return;
    }

    if ((e.key === "c" || e.key === "C") && this.present?.role !== "presenter") {
      e.preventDefault();
      this.togglePinMode();
      return;
    }

    if (this.editMode) return;

    if ((e.key === "e" || e.key === "E") && !this.present) {
      e.preventDefault();
      void this.enterEditMode();
      return;
    }

    if (this.gridOpen) {
      if (e.key === "g" || e.key === "G") {
        e.preventDefault();
        this.toggleGridOverview();
      }
      return;
    }

    if (["ArrowRight", "PageDown", " "].includes(e.key) || (e.key === "Enter" && !(e.target instanceof HTMLButtonElement || e.target instanceof HTMLAnchorElement))) {
      e.preventDefault();
      this.stepForward();
    } else if (["ArrowLeft", "PageUp", "Backspace"].includes(e.key)) {
      e.preventDefault();
      this.stepBackward();
    } else if (e.key === "Home") {
      e.preventDefault();
      this.showSlide(0);
    } else if (e.key === "End") {
      e.preventDefault();
      this.showSlide(this.visibleSlides.length - 1);
    } else if ((e.key === "n" || e.key === "N") && !this.present) {
      e.preventDefault();
      this.toggleNotes();
    } else if ((e.key === "p" || e.key === "P") && !this.present && !this.opts.shareVariant) {
      e.preventDefault();
      this.startPresenting();
    } else if (e.key === "l" || e.key === "L") {
      e.preventDefault();
      this.toggleLaser();
    } else if (e.key === "b" || e.key === "B" || e.key === ".") {
      // Clickers send "." or "B" for their black-screen button.
      e.preventDefault();
      this.setBlack(!this.blackOn, true);
    } else if (e.key === "f" || e.key === "F") {
      e.preventDefault();
      this.toggleFullscreen();
    } else if (e.key === "g" || e.key === "G") {
      e.preventDefault();
      this.toggleGridOverview();
    } else if (e.key === "d" || e.key === "D") {
      const slide = this.visibleSlides[this.currentVisibleIndex];
      const url = slide ? resolveDemoUrl(slide.demoUrl, this.deck?.manifest.demoBaseUrl) : null;
      if (url) {
        e.preventDefault();
        window.open(url, "decktron-demo");
      }
    } else if (e.key === "s" || e.key === "S") {
      e.preventDefault();
      this.openDemoBaseModal();
    }
  };
}
