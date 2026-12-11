import type { DeckManifest, SlideWithHtml } from "../../shared/schema.js";
import { formatNotesHtml } from "../../shared/notes.js";
import { escapeHtml } from "../../shared/utils.js";
import { createSlideFrame, SLIDE_HEIGHT, SLIDE_WIDTH, type SlideFrame, updateSlideFrame } from "../slide-frame.js";
import { icon } from "../ui/icons.js";

/**
 * The presenter's own window while presenting: the notes large, the slide as
 * the audience sees it (small, with the laser pointer), the next slide, a
 * timer and the clock. The slides alone run in a second window on the
 * projector (see present-link.ts).
 */

export interface PresenterConsoleHost {
  prev(): void;
  next(): void;
  toggleLaser(): void;
  toggleBlack(): void;
  openAudience(): void;
  exit(): void;
}

export type AudienceState = "connected" | "waiting" | "closed";

export interface PresenterState {
  slides: SlideWithHtml[];
  index: number;
  step: number;
  /** Clicks on the current slide; 0 when it has none. */
  stepCount: number;
  laser: boolean;
  black: boolean;
  audience: AudienceState;
}

const NOTES_SIZE_KEY = "decktron.presenterNotesSize";
const NOTES_SIZES = [20, 24, 28, 32, 38, 44, 52];
const DEFAULT_NOTES_SIZE = 32;

function readNotesSize(): number {
  try {
    const n = Number(window.localStorage.getItem(NOTES_SIZE_KEY));
    return NOTES_SIZES.includes(n) ? n : DEFAULT_NOTES_SIZE;
  } catch {
    return DEFAULT_NOTES_SIZE;
  }
}

function writeNotesSize(n: number): void {
  try {
    window.localStorage.setItem(NOTES_SIZE_KEY, String(n));
  } catch {
    // Not remembered in private windows; the size still changes for now.
  }
}

/** The timer survives a reload of the presenter window, per presentation. */
interface TimerState {
  startedAt: number;
  /** Set while paused. */
  pausedAt: number | null;
}

function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${String(m).padStart(2, "0")}:${sec}`;
}

export class PresenterConsole {
  readonly el: HTMLElement;
  /** Holds the live stage: the slide as the audience sees it. */
  readonly currentBox: HTMLElement;
  private readonly host: PresenterConsoleHost;
  private readonly timerKey: string;
  private readonly nextBox: HTMLElement;
  private readonly nextStage: HTMLElement;
  private nextFrame: SlideFrame | null = null;
  private nextSlideId: string | null = null;
  private notesSize = readNotesSize();
  private timer: TimerState;
  private tick: number;
  private resizeObserver: ResizeObserver;
  private lastNotesSlideId: string | null = null;

  constructor(mountEl: HTMLElement, host: PresenterConsoleHost, sessionId: string) {
    this.host = host;
    this.timerKey = `decktron.presenterTimer:${sessionId}`;
    this.timer = this.readTimer();

    const el = document.createElement("div");
    el.className = "dm-ui-presenter";
    el.innerHTML = `
      <header class="dm-ui-presenter-bar">
        <div class="dm-ui-presenter-where">
          <b data-p="count"></b>
          <span data-p="title"></span>
          <span class="dm-ui-presenter-steps" data-p="steps"></span>
        </div>
        <div class="dm-ui-presenter-time">
          <button type="button" class="dm-ui-presenter-timer" data-p="timer" data-tip="Pause or resume the timer" data-tip-pos="bottom"></button>
          <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--ghost" data-p="reset" data-tip="Start the timer from zero" data-tip-pos="bottom">Reset</button>
          <span class="dm-ui-presenter-clock" data-p="clock"></span>
        </div>
        <div class="dm-ui-presenter-tools">
          <span class="dm-ui-presenter-audience" data-p="audience"></span>
          <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--ghost" data-p="laser" data-tip="Laser pointer: point at the small slide · L" data-tip-pos="bottom">${icon("laser", 15)}Laser</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--ghost" data-p="black" data-tip="Black screen for the audience · B" data-tip-pos="bottom">Black</button>
          <span class="dm-ui-hud-sep"></span>
          <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--icon dm-ui-btn--ghost" data-p="smaller" aria-label="Smaller notes" data-tip="Smaller notes" data-tip-pos="bottom">A−</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--icon dm-ui-btn--ghost" data-p="larger" aria-label="Larger notes" data-tip="Larger notes" data-tip-pos="bottom">A+</button>
          <span class="dm-ui-hud-sep"></span>
          <button type="button" class="dm-ui-btn dm-ui-btn--sm" data-p="exit" data-tip="End the presentation and close the audience window" data-tip-pos="bottom" data-tip-align="end">End</button>
        </div>
      </header>
      <main class="dm-ui-presenter-main">
        <section class="dm-ui-presenter-notes" data-p="notes" aria-live="polite"></section>
        <aside class="dm-ui-presenter-side">
          <div class="dm-ui-presenter-label"><span>Now</span><span data-p="now-hint"></span></div>
          <div class="dm-ui-presenter-current" data-p="current"></div>
          <div class="dm-ui-presenter-nav">
            <button type="button" class="dm-ui-btn dm-ui-btn--ghost" data-p="prev" aria-label="Back">${icon("chevron-left", 18)}Back</button>
            <button type="button" class="dm-ui-btn dm-ui-btn--primary" data-p="next" aria-label="Next">Next${icon("chevron-right", 18)}</button>
          </div>
          <div class="dm-ui-presenter-label"><span data-p="next-label">Next slide</span></div>
          <div class="dm-ui-presenter-next" data-p="next-box"><div class="dm-ui-presenter-next-stage" data-p="next-stage"></div><div class="dm-ui-presenter-end" data-p="end">End of the presentation</div></div>
        </aside>
      </main>
    `;
    mountEl.appendChild(el);
    this.el = el;
    this.currentBox = el.querySelector("[data-p='current']") as HTMLElement;
    this.nextBox = el.querySelector("[data-p='next-box']") as HTMLElement;
    this.nextStage = el.querySelector("[data-p='next-stage']") as HTMLElement;
    this.applyNotesSize();

    const on = (name: string, fn: () => void): void => {
      el.querySelector(`[data-p='${name}']`)?.addEventListener("click", (e) => {
        e.stopPropagation();
        fn();
      });
    };
    on("prev", () => host.prev());
    on("next", () => host.next());
    on("laser", () => host.toggleLaser());
    on("black", () => host.toggleBlack());
    on("exit", () => host.exit());
    on("smaller", () => this.stepNotesSize(-1));
    on("larger", () => this.stepNotesSize(1));
    on("timer", () => this.toggleTimer());
    on("reset", () => this.resetTimer());
    el.querySelector("[data-p='audience']")?.addEventListener("click", (e) => {
      if ((e.target as HTMLElement).closest("[data-p-open]")) {
        e.stopPropagation();
        host.openAudience();
      }
    });

    this.renderTime();
    this.tick = window.setInterval(() => this.renderTime(), 1000);
    this.resizeObserver = new ResizeObserver(() => this.fitNext());
    this.resizeObserver.observe(this.nextBox);
  }

  destroy(): void {
    window.clearInterval(this.tick);
    this.resizeObserver.disconnect();
    this.el.remove();
  }

  /** Forgets the timer of this presentation (it ended). */
  clearTimer(): void {
    try {
      window.sessionStorage.removeItem(this.timerKey);
    } catch {
      // Nothing stored.
    }
  }

  update(state: PresenterState, manifest: DeckManifest, token: string | undefined): void {
    const { slides, index, step, stepCount } = state;
    const slide = slides[index];
    const q = (name: string): HTMLElement => this.el.querySelector(`[data-p='${name}']`) as HTMLElement;

    q("count").textContent = `${index + 1} / ${slides.length}`;
    q("title").textContent = slide?.title ?? "";
    const left = Math.max(0, stepCount - step);
    q("steps").textContent = stepCount > 0 ? `Click ${step} of ${stepCount}` : "";
    q("now-hint").textContent = left > 0 ? `${left} more click${left === 1 ? "" : "s"} on this slide` : "";

    // Rewritten only when the slide changes, so the reading position holds through clicks.
    const notesEl = q("notes");
    if (slide && (slide.id !== this.lastNotesSlideId || notesEl.dataset.src !== (slide.notes ?? ""))) {
      this.lastNotesSlideId = slide.id;
      notesEl.dataset.src = slide.notes ?? "";
      const html = formatNotesHtml(slide.notes);
      notesEl.innerHTML = html
        ? `<div class="dm-ui-presenter-notes-body">${html}</div>`
        : `<div class="dm-ui-presenter-notes-empty">No notes for this slide.</div>`;
      notesEl.scrollTop = 0;
    }

    q("laser").classList.toggle("is-active", state.laser);
    q("laser").setAttribute("aria-pressed", String(state.laser));
    q("black").classList.toggle("is-active", state.black);
    q("black").setAttribute("aria-pressed", String(state.black));
    this.el.classList.toggle("is-laser", state.laser);

    const audience = q("audience");
    audience.dataset.state = state.audience;
    audience.innerHTML =
      state.audience === "connected"
        ? `<i></i>Audience window open`
        : state.audience === "waiting"
          ? `<i></i>Opening the audience window…`
          : `<i></i>Audience window closed <button type="button" class="dm-ui-btn dm-ui-btn--sm" data-p-open>Open</button>`;

    // The next slide, as it looks once complete.
    const next = slides[index + 1];
    q("next-label").textContent = next ? `Next slide · ${index + 2}` : "Next slide";
    q("end").hidden = Boolean(next);
    this.nextStage.hidden = !next;
    if (next && next.id !== this.nextSlideId) {
      this.nextSlideId = next.id;
      if (this.nextFrame) {
        updateSlideFrame(this.nextFrame, next, index + 1, slides.length, manifest, token, {}, true);
      } else {
        this.nextFrame = createSlideFrame(next, index + 1, slides.length, manifest, token, { mode: "thumb", active: true });
        this.nextStage.appendChild(this.nextFrame.el);
        this.nextFrame.ensureWritten();
      }
      this.fitNext();
    } else if (!next) {
      this.nextSlideId = null;
    }
  }

  /** Scale for the live slide in the "Now" box, and where it sits. */
  currentFit(): { scale: number; left: number; top: number } {
    const w = this.currentBox.clientWidth;
    const h = this.currentBox.clientHeight;
    const scale = Math.min(w / SLIDE_WIDTH, h / SLIDE_HEIGHT) || 0.1;
    return { scale, left: (w - SLIDE_WIDTH * scale) / 2, top: (h - SLIDE_HEIGHT * scale) / 2 };
  }

  private fitNext(): void {
    const scale = this.nextBox.clientWidth / SLIDE_WIDTH;
    if (scale > 0) this.nextStage.style.transform = `scale(${scale})`;
  }

  private applyNotesSize(): void {
    this.el.style.setProperty("--dm-presenter-notes-size", `${this.notesSize}px`);
  }

  private stepNotesSize(dir: 1 | -1): void {
    const i = NOTES_SIZES.indexOf(this.notesSize);
    const next = NOTES_SIZES[Math.max(0, Math.min(NOTES_SIZES.length - 1, (i < 0 ? 3 : i) + dir))];
    this.notesSize = next;
    writeNotesSize(next);
    this.applyNotesSize();
  }

  // ---------- Timer and clock ----------

  private readTimer(): TimerState {
    try {
      const raw = window.sessionStorage.getItem(this.timerKey);
      const parsed = raw ? (JSON.parse(raw) as Partial<TimerState>) : null;
      if (parsed && Number.isFinite(parsed.startedAt)) {
        return { startedAt: Number(parsed.startedAt), pausedAt: Number.isFinite(parsed.pausedAt) ? Number(parsed.pausedAt) : null };
      }
    } catch {
      // Start fresh.
    }
    const fresh = { startedAt: Date.now(), pausedAt: null };
    this.timer = fresh;
    this.saveTimer();
    return fresh;
  }

  private saveTimer(): void {
    try {
      window.sessionStorage.setItem(this.timerKey, JSON.stringify(this.timer));
    } catch {
      // Kept for this page only.
    }
  }

  private toggleTimer(): void {
    const now = Date.now();
    if (this.timer.pausedAt !== null) {
      this.timer = { startedAt: this.timer.startedAt + (now - this.timer.pausedAt), pausedAt: null };
    } else {
      this.timer = { ...this.timer, pausedAt: now };
    }
    this.saveTimer();
    this.renderTime();
  }

  private resetTimer(): void {
    const now = Date.now();
    this.timer = { startedAt: now, pausedAt: this.timer.pausedAt !== null ? now : null };
    this.saveTimer();
    this.renderTime();
  }

  private renderTime(): void {
    const now = Date.now();
    const elapsed = (this.timer.pausedAt ?? now) - this.timer.startedAt;
    const timerEl = this.el.querySelector("[data-p='timer']") as HTMLElement;
    timerEl.innerHTML = `${escapeHtml(formatElapsed(elapsed))}${this.timer.pausedAt !== null ? "<small>paused</small>" : ""}`;
    timerEl.classList.toggle("is-paused", this.timer.pausedAt !== null);
    (this.el.querySelector("[data-p='clock']") as HTMLElement).textContent = new Date(now).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  }
}
