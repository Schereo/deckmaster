import type {
  DeckManifest,
  FullDeckPayload,
  InlineComment,
  PresenceUser,
  SlideWithHtml,
} from "../../shared/schema.js";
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
  applyDeckStylesToDocument,
  AuthStatus,
  clearDeckStylesFromDocument,
  createSlideElement,
  deleteComment,
  getDeck,
  isTextInputTarget,
  resolveDemoUrl,
  updateComment,
  updateDeck,
} from "../api.js";
import {
  DeckCollabClient,
  getInitials,
  openCollaboratorsModal,
} from "../collab.js";
import {
  CommentsOverlayController,
  copyCommentsPrompt,
} from "../editor/comments.js";
import { EditorStudio } from "../editor/editor.js";
import {
  exportDeckToHtml,
  exportDeckToPdf,
  exportDeckToPptx,
} from "../export/exporter.js";
import { bindThemeToggleButton } from "../ui-theme.js";

export interface PlayerViewOptions {
  slug: string;
  token?: string;
  stacked: boolean;
  print: boolean;
  startInEdit: boolean;
  getAuthStatus: () => Promise<AuthStatus>;
  onRequireAuth: () => Promise<boolean>;
  onNavigate: (path: string) => void;
  onNotify: (msg: string, kind?: "info" | "success" | "error") => void;
}

export class PlayerView {
  private readonly mountEl: HTMLElement;
  private readonly opts: PlayerViewOptions;

  private deck: FullDeckPayload | null = null;
  private currentVisibleIndex = 0;
  private currentStep = 0;
  private editMode = false;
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
  private modalEl: HTMLElement | null = null;
  private slideElements: HTMLElement[] = [];

  private commentsOverlay: CommentsOverlayController;
  private editorStudio: EditorStudio | null = null;
  private collabClient: DeckCollabClient | null = null;
  private presenceUsers: PresenceUser[] = [];
  private collabConnected = false;
  private closeInviteModalFn: (() => void) | null = null;
  private themeUnsubs: Array<() => void> = [];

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

    this.clearThemeUnsubs();
    this.slideElements.forEach(resetSlideAnimations);
    this.closeInviteModalFn?.();
    this.closeInviteModalFn = null;
    if (this.collabClient) {
      this.collabClient.destroy();
      this.collabClient = null;
    }
    if (this.editorStudio) {
      await this.editorStudio.flushAndDestroy();
      this.editorStudio = null;
    }
    this.commentsOverlay.destroy();
    this.closeModal();
    this.closePopover();
    clearDeckStylesFromDocument();
    document.body.classList.remove("dm-deck", "dm-stacked");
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

  private async init(): Promise<void> {
    this.mountEl.innerHTML = `
      <div class="dm-ui-shell" style="display:grid;place-items:center;min-height:100vh">
        <div class="dm-ui-hint">Loading presentation...</div>
      </div>
    `;

    try {
      const payload = await getDeck(this.opts.slug, this.opts.token);
      if (this.destroyed) return;
      this.deck = payload;
      document.title = `${payload.manifest.title} · DeckMaster`;
      applyDeckStylesToDocument(
        payload.themeCss,
        payload.manifest.tokens,
        payload.deckCss,
      );

      if (this.opts.stacked || this.opts.print) {
        this.renderStackedMode();
      } else {
        this.renderPlayerMode();
        if (this.opts.startInEdit && this.deck.accessRole !== "reviewer") {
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
      <div class="dm-ui-shell" style="display:grid;place-items:center;min-height:100vh;padding:24px">
        <div class="dm-ui-empty" style="max-width:460px;width:100%">
          <h3>${isAuthErr ? "Sign in required" : "Unable to open presentation"}</h3>
          <p>${escapeHtml(msg)}</p>
          <div style="display:flex;gap:10px;justify-content:center">
            <button type="button" class="dm-ui-btn dm-ui-btn--sm" data-back>Back to Dashboard</button>
            ${
              isAuthErr
                ? `<button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--primary" data-signin>Sign In</button>`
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
    document.body.classList.remove("dm-deck");
    document.body.classList.add("dm-stacked");
    this.mountEl.innerHTML = "";

    const slides = this.visibleSlides;
    const stage = document.createElement("div");
    stage.className = "dm-stage stage";
    this.stageEl = stage;

    slides.forEach((slide, idx) => {
      const frame = document.createElement("div");
      frame.className = "dm-frame";
      const slideEl = createSlideElement(
        slide,
        idx,
        slides.length,
        this.deck!.manifest,
        this.effectiveToken(),
        { active: true, interactiveLive: true },
      );
      frame.appendChild(slideEl);
      stage.appendChild(frame);
    });

    this.mountEl.appendChild(stage);

    if (!this.opts.print) {
      this.clearThemeUnsubs();
      const bar = document.createElement("div");
      bar.className = "dm-ui-stacked-bar";
      bar.innerHTML = `
        <button type="button" class="dm-ui-btn dm-ui-btn--xs" data-act="home">Dashboard</button>
        <button type="button" class="dm-ui-btn dm-ui-btn--xs" data-act="present">Present View</button>
        <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--primary" data-act="print">Print / Save PDF</button>
        <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--icon" data-act="theme"></button>
      `;
      bar.querySelector("[data-act='home']")?.addEventListener("click", () => {
        this.opts.onNavigate("/");
      });
      bar.querySelector("[data-act='present']")?.addEventListener("click", () => {
        const tokenQ = this.opts.token ? `?token=${encodeURIComponent(this.opts.token)}` : "";
        this.opts.onNavigate(`/${encodeURIComponent(this.opts.slug)}${tokenQ}`);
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
    if (document.fonts?.ready) {
      await Promise.race([
        document.fonts.ready.catch(() => undefined),
        new Promise<void>((r) => setTimeout(r, 2500)),
      ]);
    }
    const imgs = Array.from(this.mountEl.querySelectorAll("img"));
    if (imgs.length > 0) {
      await Promise.race([
        Promise.all(
          imgs.map((img) => {
            const ready = img.complete
              ? Promise.resolve()
              : new Promise<void>((resolve) => {
                  const done = () => {
                    img.removeEventListener("load", done);
                    img.removeEventListener("error", done);
                    resolve();
                  };
                  img.addEventListener("load", done);
                  img.addEventListener("error", done);
                });
            return ready.then(() => img.decode?.().catch(() => undefined));
          }),
        ),
        new Promise<void>((r) => setTimeout(r, 4000)),
      ]);
    }
    if (!this.destroyed) {
      requestAnimationFrame(() => requestAnimationFrame(() => window.print()));
    }
  }

  // ---------- Normal Presenter Player Mode ----------

  private renderPlayerMode(): void {
    if (!this.deck) return;
    this.slideElements.forEach(resetSlideAnimations);
    document.body.classList.remove("dm-stacked");
    document.body.classList.add("dm-deck");
    this.mountEl.innerHTML = "";

    const slides = this.visibleSlides;
    const hashIdx = (parseInt(location.hash.slice(1), 10) || 1) - 1;
    this.currentVisibleIndex = Math.max(0, Math.min(Math.max(0, slides.length - 1), hashIdx));

    const stage = document.createElement("div");
    stage.className = "dm-stage stage";
    this.stageEl = stage;
    this.slideElements = [];

    if (slides.length === 0) {
      const emptyWrap = document.createElement("div");
      emptyWrap.style.cssText =
        "position:fixed;inset:0;display:grid;place-items:center;padding:24px;";
      emptyWrap.innerHTML = `
        <div class="dm-ui-empty" style="max-width:440px">
          <h3>All slides are hidden</h3>
          <p>Open Edit Studio to unhide or add slides to this deck.</p>
          <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--primary" data-edit>Open Edit Studio (E)</button>
        </div>
      `;
      emptyWrap.querySelector("[data-edit]")?.addEventListener("click", () => {
        void this.enterEditMode();
      });
      this.mountEl.appendChild(emptyWrap);
    } else {
      slides.forEach((slide, index) => {
        const slideEl = createSlideElement(
          slide,
          index,
          slides.length,
          this.deck!.manifest,
          this.effectiveToken(),
          {
            active: index === this.currentVisibleIndex,
            interactiveLive: true,
          },
        );
        prepareSlideAnimations(slideEl);
        stage.appendChild(slideEl);
        this.slideElements.push(slideEl);
      });
      this.mountEl.appendChild(stage);

      stage.addEventListener("click", (e) => {
        if (this.editMode || this.pinMode) return;
        const target = e.target as Element | null;
        if (target?.closest(".dm-live, a, button, input, textarea, video, audio")) return;
        if (e.clientX > window.innerWidth / 3) {
          this.stepForward();
        } else {
          this.stepBackward();
        }
      });
    }

    this.buildNotesDrawer();
    this.buildHud();

    window.removeEventListener("resize", this.handleResize);
    window.removeEventListener("keydown", this.handleKeyDown);
    window.removeEventListener("mousemove", this.bumpHudActivity);
    window.removeEventListener("click", this.handleDocumentClick);
    window.addEventListener("resize", this.handleResize);
    window.addEventListener("keydown", this.handleKeyDown);
    window.addEventListener("mousemove", this.bumpHudActivity);
    window.addEventListener("click", this.handleDocumentClick);

    this.fitStage();
    this.showSlide(this.currentVisibleIndex);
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

    const scale = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
    this.stageEl.style.transform = `scale(${scale})`;
    this.stageEl.style.left = `${(window.innerWidth - 1920 * scale) / 2}px`;
    this.stageEl.style.top = `${(window.innerHeight - 1080 * scale) / 2}px`;
  }

  private handleResize = (): void => {
    this.fitStage();
    this.syncCommentsOverlay();
  };

  private showSlide(index: number, options: { revealAllSteps?: boolean } = {}): void {
    const slides = this.visibleSlides;
    if (slides.length === 0) return;

    const prevIndex = this.currentVisibleIndex;
    const nextIndex = Math.max(0, Math.min(slides.length - 1, index));
    const prevEl = this.slideElements[prevIndex];

    this.currentVisibleIndex = nextIndex;
    this.slideElements.forEach((el, idx) => {
      el.classList.toggle("active", idx === nextIndex);
    });

    const activeEl = this.slideElements[nextIndex];
    if (prevEl && prevEl !== activeEl) {
      resetSlideAnimations(prevEl);
    }
    if (activeEl) {
      this.currentStep = playSlideAnimations(activeEl, options);
    } else {
      this.currentStep = 0;
    }

    const slide = slides[this.currentVisibleIndex];
    this.collabClient?.updateState(slide?.id ?? null, "viewing");
    this.updateNotesDrawer(slide, this.currentVisibleIndex, slides.length);
    this.updateHudState();
    this.syncCommentsOverlay();

    const search = window.location.search || "";
    history.replaceState(
      null,
      "",
      `${window.location.pathname}${search}#${this.currentVisibleIndex + 1}`,
    );
  }

  private stepForward(): void {
    const activeEl = this.slideElements[this.currentVisibleIndex];
    if (activeEl) {
      const maxStep = getSlideStepCount(activeEl);
      if (this.currentStep < maxStep) {
        this.currentStep++;
        applySlideStep(activeEl, this.currentStep);
        return;
      }
    }
    this.showSlide(this.currentVisibleIndex + 1);
  }

  private stepBackward(): void {
    const activeEl = this.slideElements[this.currentVisibleIndex];
    if (activeEl && this.currentStep > 0) {
      this.currentStep--;
      applySlideStep(activeEl, this.currentStep);
      return;
    }
    if (this.currentVisibleIndex > 0) {
      this.showSlide(this.currentVisibleIndex - 1, { revealAllSteps: true });
    }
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

    this.notesEl.innerHTML = `
      <div class="dm-ui-notes-head">
        <span>Speaker Notes · ${index + 1} / ${total} · ${escapeHtml(slide.title)}</span>
        <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--ghost" data-close-notes>✕</button>
      </div>
      <div class="dm-ui-notes-body">${
        slide.notes?.trim()
          ? escapeHtml(slide.notes)
          : `<span style="color:var(--dm-ui-text-subtle)">No speaker notes on this slide. Press E to edit notes.</span>`
      }</div>
      <div class="dm-ui-notes-foot">
        <span>←/→ Navigate · G Grid · C Comments · E Edit · F Fullscreen · S Demo Base</span>
        ${
          demoUrl
            ? `<button type="button" class="dm-ui-btn dm-ui-btn--xs" data-open-demo>Open Demo (D)</button>`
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
      if (demoUrl) window.open(demoUrl, "deckmaster-demo");
    });
  }

  private buildHud(): void {
    this.clearThemeUnsubs();
    const isReviewer = this.deck?.accessRole === "reviewer";
    const hud = document.createElement("div");
    hud.className = "dm-ui-hud";
    hud.innerHTML = `
      <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--ghost" data-hud="home" title="Back to Dashboard">Home</button>
      <span class="dm-ui-hud-sep"></span>
      <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--icon dm-ui-btn--ghost" data-hud="prev" title="Previous Slide (←)">‹</button>
      <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--ghost dm-ui-counter" data-hud="grid" title="Grid Overview (G)">01 / 01</button>
      <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--icon dm-ui-btn--ghost" data-hud="next" title="Next Slide (→)">›</button>
      <span class="dm-ui-hud-sep"></span>
      <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--ghost" data-hud="notes" title="Speaker Notes (N)">Notes</button>
      <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--ghost" data-hud="comments" title="Comment Pin Mode (C)">
        Pins <span class="dm-ui-hud-badge" data-hud="comment-count" style="display:none">0</span>
      </button>
      ${
        !isReviewer
          ? `<button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--ghost" data-hud="edit" title="Edit Studio (E)">Edit</button>`
          : ""
      }
      <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--ghost" data-hud="share" title="Share &amp; Collaborators">Share</button>
      <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--ghost" data-hud="export" title="Export PDF / PPTX / HTML">Export</button>
      <span class="dm-ui-hud-sep" data-hud="collab-sep" style="display:none"></span>
      <div class="dm-ui-avatar-stack dm-ui-avatar-stack--hud" data-hud="avatars" style="display:none"></div>
      <span class="dm-ui-hud-sep"></span>
      <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--icon dm-ui-btn--ghost" data-hud="theme"></button>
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
    hud.querySelector("[data-hud='comments']")?.addEventListener("click", () => {
      this.togglePinMode();
    });
    hud.querySelector("[data-hud='edit']")?.addEventListener("click", () => {
      void this.enterEditMode();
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
    const counter = this.hudEl.querySelector("[data-hud='grid']") as HTMLElement;
    counter.textContent = `${String(total > 0 ? this.currentVisibleIndex + 1 : 0).padStart(
      2,
      "0",
    )} / ${String(total).padStart(2, "0")}`;

    this.hudEl
      .querySelector("[data-hud='notes']")
      ?.classList.toggle("is-active", this.notesOpen);
    this.hudEl
      .querySelector("[data-hud='comments']")
      ?.classList.toggle("is-active", this.pinMode);
    this.hudEl
      .querySelector("[data-hud='share']")
      ?.classList.toggle("is-active", this.activePopover === "share");
    this.hudEl
      .querySelector("[data-hud='export']")
      ?.classList.toggle("is-active", this.activePopover === "export");

    const openCount = this.deck.comments.filter((c) => c.status === "open").length;
    const badge = this.hudEl.querySelector("[data-hud='comment-count']") as HTMLElement;
    badge.style.display = openCount > 0 ? "inline-flex" : "none";
    badge.textContent = String(openCount);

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
    const others = this.collabClient
      ? this.presenceUsers.filter((u) => u.sessionId !== this.collabClient?.sessionId)
      : [];
    if (others.length === 0) {
      sepEl.style.display = "none";
      stackEl.style.display = "none";
      stackEl.innerHTML = "";
      return;
    }
    sepEl.style.display = "";
    stackEl.style.display = "inline-flex";
    const visible = others.slice(0, 4);
    const extra = others.length - visible.length;
    stackEl.innerHTML =
      visible
        .map((u) => {
          const slideIdx = u.slideId
            ? (this.deck?.slides.findIndex((s) => s.id === u.slideId) ?? -1) + 1
            : 0;
          const tip = `${u.name} (${u.role})${slideIdx > 0 ? ` · Slide ${slideIdx}` : ""}`;
          return `<span class="dm-ui-avatar dm-ui-avatar--sm" style="background:${escapeHtml(
            u.color,
          )}" title="${escapeHtml(tip)}">${escapeHtml(getInitials(u.name || u.email || u.role))}</span>`;
        })
        .join("") +
      (extra > 0
        ? `<span class="dm-ui-avatar dm-ui-avatar--sm dm-ui-avatar--more" title="${extra} more">+${extra}</span>`
        : "");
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
      this.opts.onNotify("Comment Pin Mode active — click any slide element to comment", "info");
    }
  }

  private syncCommentsOverlay(): void {
    if (!this.deck || this.editMode) return;
    const slide = this.visibleSlides[this.currentVisibleIndex];
    const slideEl = this.slideElements[this.currentVisibleIndex] || null;
    this.commentsOverlay.setStandaloneThreadPopover(true);
    this.commentsOverlay.setState({
      slideEl,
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

    const pop = document.createElement("div");
    pop.className = "dm-ui-popover";
    document.body.appendChild(pop);
    this.popoverEl = pop;

    if (kind === "share") {
      this.renderSharePopover(pop);
    } else {
      this.renderExportPopover(pop);
    }

    const rect = anchorEl.getBoundingClientRect();
    const popRect = pop.getBoundingClientRect();
    const left = Math.max(12, Math.min(window.innerWidth - popRect.width - 12, rect.right - popRect.width));
    const top = Math.max(12, rect.top - popRect.height - 10);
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
      <div class="dm-ui-popover-title">Share &amp; Visibility</div>
      <div class="dm-ui-field" style="margin-bottom:10px">
        <label class="dm-ui-label">Visibility</label>
        <select class="dm-ui-select" data-share="vis" ${isAdmin ? "" : "disabled"}>
          <option value="private" ${m.visibility === "private" ? "selected" : ""}>Private (Authenticated only)</option>
          <option value="unlisted" ${m.visibility === "unlisted" ? "selected" : ""}>Unlisted (Anyone with token link)</option>
          <option value="public" ${m.visibility === "public" ? "selected" : ""}>Public (Anyone can view)</option>
        </select>
      </div>
      <div class="dm-ui-field" style="margin-bottom:10px">
        <label class="dm-ui-label">Share URL</label>
        <div style="display:flex;gap:6px">
          <input class="dm-ui-input dm-ui-mono" style="font-size:11.5px" type="text" readonly value="${escapeHtml(buildShareUrl())}" data-share="url" />
          <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--primary" data-share="copy">Copy</button>
        </div>
      </div>
      ${
        isAdmin && m.visibility === "unlisted"
          ? `<button type="button" class="dm-ui-btn dm-ui-btn--xs" style="width:100%" data-share="regen">Regenerate Share Token</button>`
          : `<div class="dm-ui-hint" style="font-size:11.5px">${
              !isAdmin
                ? "Managed by deck admin."
                : m.visibility === "private"
                  ? "Only signed-in admins or invited collaborators can view this presentation."
                  : "Anyone with the URL can view and leave review pins."
            }</div>`
      }
      ${
        isAdmin
          ? `<button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--primary" style="width:100%;margin-top:10px" data-share="invite">Invite Collaborators (Email / Link)</button>`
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
        this.opts.onNotify(`Visibility set to ${res.manifest.visibility}`, "success");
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
      await navigator.clipboard.writeText(urlInput.value);
      this.opts.onNotify("Share link copied to clipboard", "success");
    });

    pop.querySelector("[data-share='regen']")?.addEventListener("click", async () => {
      try {
        const res = await updateDeck(m.slug, { regenerateShareToken: true });
        this.deck!.manifest = res.manifest;
        this.renderSharePopover(pop);
        this.opts.onNotify("New share token generated", "success");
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
      onSlideUpdated: ({ slide, manifest }) => {
        if (!this.deck) return;
        const idx = this.deck.slides.findIndex((s) => s.id === slide.id);
        if (idx >= 0) {
          this.deck.slides[idx] = slide;
        }
        if (manifest) this.deck.manifest = manifest;
        if (this.editMode && this.editorStudio) {
          this.editorStudio.applyRemoteSlideUpdate(slide, manifest);
        } else if (!this.opts.print) {
          this.renderPlayerMode();
        }
      },
      onSlideCreated: () => {
        void this.reloadDeckFromRemote();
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
        document.title = `${manifest.title} · DeckMaster`;
        applyDeckStylesToDocument(
          this.deck.themeCss,
          this.deck.manifest.tokens,
          this.deck.deckCss,
        );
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
      const fresh = await getDeck(this.opts.slug, this.opts.token);
      if (this.destroyed) return null;
      this.deck = fresh;
      document.title = `${fresh.manifest.title} · DeckMaster`;
      applyDeckStylesToDocument(fresh.themeCss, fresh.manifest.tokens, fresh.deckCss);
      if (this.editMode && this.editorStudio) {
        this.editorStudio.applyRemoteDeckState(fresh);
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

  private renderExportPopover(pop: HTMLElement): void {
    pop.innerHTML = `
      <div class="dm-ui-popover-title">Export Presentation</div>
      <div class="dm-ui-menu-list">
        <button type="button" class="dm-ui-menu-item" data-exp="pdf">
          <div>
            <div>PDF (16:9 Print)</div>
            <span class="dm-ui-menu-sub">Opens crisp 1920×1080 print layout</span>
          </div>
          <span>↗</span>
        </button>
        <button type="button" class="dm-ui-menu-item" data-exp="pptx">
          <div>
            <div>Editable PPTX</div>
            <span class="dm-ui-menu-sub">Client-side PowerPoint with speaker notes</span>
          </div>
          <span>↓</span>
        </button>
        <button type="button" class="dm-ui-menu-item" data-exp="html">
          <div>
            <div>Standalone HTML</div>
            <span class="dm-ui-menu-sub">Self-contained single-file deck with assets</span>
          </div>
          <span>↓</span>
        </button>
        <button type="button" class="dm-ui-menu-item" data-exp="all">
          <div>
            <div>Stacked All-Slides View</div>
            <span class="dm-ui-menu-sub">Review all slides vertically (?all)</span>
          </div>
          <span>▤</span>
        </button>
      </div>
    `;

    pop.querySelector("[data-exp='pdf']")?.addEventListener("click", () => {
      this.closePopover();
      this.handleExportPdf();
    });
    pop.querySelector("[data-exp='pptx']")?.addEventListener("click", () => {
      this.closePopover();
      void this.handleExportPptx();
    });
    pop.querySelector("[data-exp='html']")?.addEventListener("click", () => {
      this.closePopover();
      this.handleExportHtml();
    });
    pop.querySelector("[data-exp='all']")?.addEventListener("click", () => {
      this.closePopover();
      if (!this.deck) return;
      const token = this.opts.token;
      const q = token ? `?all&token=${encodeURIComponent(token)}` : "?all";
      this.opts.onNavigate(`/${encodeURIComponent(this.deck.manifest.slug)}${q}`);
    });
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
          <h3 class="dm-ui-modal-title">${escapeHtml(this.deck.manifest.title)} · All Slides (${slides.length})</h3>
          <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--ghost" data-close>✕</button>
        </div>
        <div class="dm-ui-modal-body">
          <div class="dm-ui-overview-grid" data-grid></div>
        </div>
      </div>
    `;

    const grid = backdrop.querySelector("[data-grid]") as HTMLElement;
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
      miniStage.appendChild(
        createSlideElement(
          slide,
          index,
          slides.length,
          this.deck!.manifest,
          this.effectiveToken(),
          { active: true, namespaceSvgIds: true },
        ),
      );
      box.appendChild(miniStage);

      const foot = document.createElement("div");
      foot.className = "dm-ui-thumb-foot";
      foot.innerHTML = `
        <span class="dm-ui-thumb-num">${String(index + 1).padStart(2, "0")}</span>
        <span class="dm-ui-thumb-title">${escapeHtml(slide.title)}</span>
      `;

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

    backdrop.querySelector("[data-close]")?.addEventListener("click", () => this.closeModal());
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) this.closeModal();
    });

    document.body.appendChild(backdrop);
    this.modalEl = backdrop;
  }

  private openDemoBaseModal(): void {
    if (!this.deck) return;
    this.closeModal();
    const current =
      localStorage.getItem("dm-demo-base") || this.deck.manifest.demoBaseUrl || "";

    const backdrop = document.createElement("div");
    backdrop.className = "dm-ui-modal-backdrop";
    backdrop.innerHTML = `
      <div class="dm-ui-modal" style="width:min(440px,100%)">
        <div class="dm-ui-modal-header">
          <h3 class="dm-ui-modal-title">Live Demo Base URL (S)</h3>
          <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--ghost" data-close>✕</button>
        </div>
        <form class="dm-ui-modal-body">
          <p class="dm-ui-hint" style="margin-top:0">Relative <code class="dm-ui-mono">demoUrl</code> links on slides resolve against this base URL in your browser (<code class="dm-ui-mono">localStorage["dm-demo-base"]</code>).</p>
          <div class="dm-ui-field" style="margin-bottom:0">
            <label class="dm-ui-label">Demo Base URL</label>
            <input class="dm-ui-input dm-ui-mono" name="base" type="text" placeholder="http://127.0.0.1:8080" value="${escapeHtml(current)}" />
          </div>
        </form>
        <div class="dm-ui-modal-footer">
          <button type="button" class="dm-ui-btn dm-ui-btn--sm" data-reset>Reset</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--primary" data-save>Save</button>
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
      this.opts.onNotify("Demo base URL updated", "success");
    };

    backdrop.querySelector("[data-close]")?.addEventListener("click", () => this.closeModal());
    backdrop.querySelector("[data-reset]")?.addEventListener("click", () => {
      localStorage.removeItem("dm-demo-base");
      this.closeModal();
      this.opts.onNotify("Cleared local demo base override", "info");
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

    const currentVisible = this.visibleSlides[this.currentVisibleIndex];
    const fullIndex = currentVisible
      ? Math.max(
          0,
          this.deck.slides.findIndex((s) => s.id === currentVisible.id),
        )
      : 0;
    this.collabClient?.updateState(currentVisible?.id ?? null, "editing");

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
        this.collabClient?.updateState(slideId, "editing");
      },
      onOpenInvite: () => {
        void this.openInviteModal();
      },
      onPinModeToggle: () => this.togglePinMode(),
      onExitEdit: () => {
        void this.exitEditMode();
      },
      onDeckChanged: (updatedDeck, idx) => {
        this.deck = updatedDeck;
        const slide = updatedDeck.slides[idx];
        const visIdx = this.visibleSlides.findIndex((s) => s.id === slide?.id);
        if (visIdx >= 0) this.currentVisibleIndex = visIdx;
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
    this.opts.onNotify("Copied AI review prompt to clipboard", "success");
  }

  private handleExportPdf(): void {
    if (!this.deck) return;
    exportDeckToPdf(this.deck.manifest.slug, this.effectiveToken());
  }

  private handleExportHtml(): void {
    if (!this.deck) return;
    exportDeckToHtml(this.deck.manifest.slug, this.effectiveToken());
  }

  private async handleExportPptx(): Promise<void> {
    if (!this.deck) return;
    try {
      await exportDeckToPptx(this.deck, this.effectiveToken(), (msg) => {
        this.opts.onNotify(msg, "info");
      });
      this.opts.onNotify(`Exported ${this.deck.manifest.slug}.pptx`, "success");
    } catch (err) {
      this.opts.onNotify(
        err instanceof Error ? err.message : "PPTX export failed",
        "error",
      );
    }
  }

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

    if (e.key === "c" || e.key === "C") {
      e.preventDefault();
      this.togglePinMode();
      return;
    }

    if (this.editMode) return;

    if (e.key === "e" || e.key === "E") {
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
    } else if (e.key === "n" || e.key === "N") {
      e.preventDefault();
      this.toggleNotes();
    } else if (e.key === "f" || e.key === "F") {
      e.preventDefault();
      if (document.fullscreenElement) {
        void document.exitFullscreen();
      } else {
        void document.documentElement.requestFullscreen?.();
      }
    } else if (e.key === "g" || e.key === "G") {
      e.preventDefault();
      this.toggleGridOverview();
    } else if (e.key === "d" || e.key === "D") {
      const slide = this.visibleSlides[this.currentVisibleIndex];
      const url = slide ? resolveDemoUrl(slide.demoUrl, this.deck?.manifest.demoBaseUrl) : null;
      if (url) {
        e.preventDefault();
        window.open(url, "deckmaster-demo");
      }
    } else if (e.key === "s" || e.key === "S") {
      e.preventDefault();
      this.openDemoBaseModal();
    }
  };
}
