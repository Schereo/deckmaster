import type { InlineComment, SlideEntry } from "../../shared/schema.js";
import { escapeHtml, formatCommentsAsMarkdown } from "../../shared/utils.js";
import { formatRelativeTime } from "../api.js";
import type { SlideFrame } from "../slide-frame.js";
import { icon } from "../ui/icons.js";

export interface CommentAnchorDraft {
  slideId: string;
  selector: string;
  textSnippet: string;
  computedStyles: Record<string, string>;
  xPct: number;
  yPct: number;
}

export interface CommentsOverlayCallbacks {
  onCreateComment: (draft: CommentAnchorDraft & { author: string; body: string }) => Promise<void>;
  onSelectComment: (comment: InlineComment) => void;
  onResolveToggle: (comment: InlineComment) => Promise<void>;
  onDeleteComment: (comment: InlineComment) => Promise<void>;
  onCopyAiPrompt: () => Promise<void>;
  onJumpToSlide?: (slideId: string) => void;
  onNotify?: (msg: string, kind?: "info" | "success" | "error") => void;
  defaultAuthor?: string;
  /**
   * Name the server will record for the current user's comments, when it is not
   * theirs to choose (invited collaborators). The composer then shows it instead
   * of a name field.
   */
  lockedAuthor?: () => string | null | undefined;
}

const TRANSIENT_CLASS_PREFIX = "dm-ui-";

function isStableClass(cls: string): boolean {
  return Boolean(cls) && !cls.startsWith(TRANSIENT_CLASS_PREFIX) && cls !== "active";
}

/**
 * Build a deterministic CSS selector for `target` scoped within `slideRoot`.
 */
export function buildSlideRelativeSelector(target: Element, slideRoot: Element): string {
  if (target === slideRoot || !slideRoot.contains(target)) {
    return ".slide";
  }

  const segments: string[] = [];
  let cursor: Element | null = target;

  while (cursor && cursor !== slideRoot) {
    if (cursor.id && !cursor.id.startsWith(TRANSIENT_CLASS_PREFIX)) {
      const idSel = `#${CSS.escape(cursor.id)}`;
      if (slideRoot.querySelectorAll(idSel).length === 1) {
        segments.unshift(idSel);
        const full = segments.join(" > ");
        if (slideRoot.querySelectorAll(full).length === 1) {
          return full;
        }
      }
    }

    const tag = cursor.tagName.toLowerCase();
    const classes = Array.from(cursor.classList).filter(isStableClass).slice(0, 2);
    const classPart = classes.map((c) => `.${CSS.escape(c)}`).join("");
    let step = `${tag}${classPart}`;

    const parent = cursor.parentElement;
    if (parent) {
      const sameTagSiblings = Array.from(parent.children).filter(
        (child) => child.tagName === cursor!.tagName,
      );
      if (sameTagSiblings.length > 1) {
        const index = sameTagSiblings.indexOf(cursor) + 1;
        step += `:nth-of-type(${index})`;
      }
    }

    segments.unshift(step);
    const candidate = segments.join(" > ");
    try {
      if (slideRoot.querySelectorAll(candidate).length === 1) {
        return candidate;
      }
    } catch {
      // Continue building path if selector query fails
    }

    cursor = cursor.parentElement;
  }

  return segments.join(" > ") || ".slide";
}

/**
 * `slideRect` is the slide's box on screen (app viewport coordinates), the same
 * space `clientX`/`clientY` are in. The target itself lives in the slide frame.
 */
export function captureCommentAnchor(
  target: Element,
  slideRoot: Element,
  slideRect: DOMRect,
  clientX: number,
  clientY: number,
  slideId: string,
): CommentAnchorDraft {
  const rect = slideRect;
  const xPct =
    rect.width > 0 ? Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100)) : 50;
  const yPct =
    rect.height > 0 ? Math.max(0, Math.min(100, ((clientY - rect.top) / rect.height) * 100)) : 50;

  const selector = buildSlideRelativeSelector(target, slideRoot);
  const textSnippet = (target.textContent || "").replace(/\s+/g, " ").trim().slice(0, 180);
  const cs = (target.ownerDocument.defaultView ?? window).getComputedStyle(target);

  return {
    slideId,
    selector,
    textSnippet,
    computedStyles: {
      fontSize: cs.fontSize,
      fontWeight: cs.fontWeight,
      color: cs.color,
      backgroundColor: cs.backgroundColor,
      padding: cs.padding,
    },
    xPct: Number(xPct.toFixed(2)),
    yPct: Number(yPct.toFixed(2)),
  };
}

export async function copyCommentsPrompt(
  slug: string,
  comments: InlineComment[],
  slides: SlideEntry[],
): Promise<string> {
  const markdown = formatCommentsAsMarkdown(slug, comments, slides);
  await navigator.clipboard.writeText(markdown);
  return markdown;
}

export class CommentsOverlayController {
  private readonly callbacks: CommentsOverlayCallbacks;
  private overlayEl: HTMLDivElement;
  private highlightEl: HTMLDivElement;
  private highlightTagEl: HTMLSpanElement;
  private pinsLayerEl: HTMLDivElement;
  private popoverEl: HTMLDivElement | null = null;

  private surface: SlideFrame | null = null;
  private slideId = "";
  private comments: InlineComment[] = [];
  private pinMode = false;
  private showPins = false;
  private selectedCommentId: string | null = null;
  private hoveredEl: Element | null = null;
  private standaloneThreadMode = false;

  constructor(callbacks: CommentsOverlayCallbacks) {
    this.callbacks = callbacks;

    this.overlayEl = document.createElement("div");
    this.overlayEl.className = "dm-ui-pins-overlay";
    this.overlayEl.style.display = "none";

    this.highlightEl = document.createElement("div");
    this.highlightEl.className = "dm-ui-comment-highlight";
    this.highlightEl.style.display = "none";
    this.highlightTagEl = document.createElement("span");
    this.highlightTagEl.className = "dm-ui-comment-highlight-tag";
    this.highlightEl.appendChild(this.highlightTagEl);

    this.pinsLayerEl = document.createElement("div");
    this.pinsLayerEl.className = "dm-ui-pins-layer";

    this.overlayEl.appendChild(this.pinsLayerEl);
    this.overlayEl.appendChild(this.highlightEl);
    document.body.appendChild(this.overlayEl);

    this.overlayEl.addEventListener("mousemove", this.handleMouseMove);
    this.overlayEl.addEventListener("mouseleave", this.clearHover);
    this.overlayEl.addEventListener("click", this.handleOverlayClick);
    window.addEventListener("resize", this.syncBounds);
  }

  setStandaloneThreadPopover(enabled: boolean): void {
    this.standaloneThreadMode = enabled;
  }

  setState(params: {
    /** The frame of the slide being commented on. */
    surface: SlideFrame | null;
    slideId: string;
    comments: InlineComment[];
    pinMode: boolean;
    showPins: boolean;
    selectedCommentId?: string | null;
  }): void {
    this.surface = params.surface;
    this.slideId = params.slideId;
    this.comments = params.comments;
    this.pinMode = params.pinMode;
    this.showPins = params.showPins;
    if (params.selectedCommentId !== undefined) {
      this.selectedCommentId = params.selectedCommentId;
    }

    if (!this.pinMode) {
      this.clearHover();
      if (this.popoverEl?.dataset.kind === "composer") {
        this.closePopover();
      }
    }

    this.renderPins();
    this.syncBounds();
  }

  syncBounds = (): void => {
    const root = this.surface?.root ?? null;
    const active = Boolean(root && (this.pinMode || this.showPins));
    if (!active || !this.surface || !root) {
      this.overlayEl.style.display = "none";
      return;
    }

    const rect = this.surface.clientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      this.overlayEl.style.display = "none";
      return;
    }

    this.overlayEl.style.display = "block";
    this.overlayEl.classList.toggle("is-pinning", this.pinMode);
    Object.assign(this.overlayEl.style, {
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    });

    if (this.hoveredEl && root.contains(this.hoveredEl)) {
      this.positionHighlight(this.hoveredEl, rect);
    } else if (this.selectedCommentId) {
      const selected = this.comments.find((c) => c.id === this.selectedCommentId);
      if (selected && selected.slideId === this.slideId && selected.selector) {
        try {
          const matched = root.querySelector(selected.selector);
          if (matched) {
            this.positionHighlight(matched, rect, `#${this.getOpenIndex(selected) ?? "•"} ${selected.selector}`);
            return;
          }
        } catch {
          // Ignore invalid selector
        }
      }
      this.highlightEl.style.display = "none";
    } else {
      this.highlightEl.style.display = "none";
    }
  };

  highlightElementTemporarily(comment: InlineComment): void {
    this.selectedCommentId = comment.id;
    this.renderPins();
    this.syncBounds();
  }

  closePopover(): void {
    if (this.popoverEl) {
      this.popoverEl.remove();
      this.popoverEl = null;
    }
  }

  destroy(): void {
    this.closePopover();
    this.overlayEl.removeEventListener("mousemove", this.handleMouseMove);
    this.overlayEl.removeEventListener("mouseleave", this.clearHover);
    this.overlayEl.removeEventListener("click", this.handleOverlayClick);
    window.removeEventListener("resize", this.syncBounds);
    this.overlayEl.remove();
  }

  private getOpenIndex(comment: InlineComment): number | null {
    const openForSlide = this.comments.filter(
      (c) => c.slideId === this.slideId && c.status === "open",
    );
    const idx = openForSlide.findIndex((c) => c.id === comment.id);
    return idx >= 0 ? idx + 1 : null;
  }

  private renderPins(): void {
    this.pinsLayerEl.innerHTML = "";
    if (!this.slideId) return;

    const openForSlide = this.comments.filter(
      (c) => c.slideId === this.slideId && c.status === "open",
    );

    openForSlide.forEach((comment, index) => {
      const pin = document.createElement("button");
      pin.type = "button";
      pin.className = `dm-ui-pin${comment.id === this.selectedCommentId ? " is-selected" : ""}`;
      pin.style.left = `${comment.xPct}%`;
      pin.style.top = `${comment.yPct}%`;
      pin.textContent = String(index + 1);
      pin.title = `${comment.author}: ${comment.body}`;
      pin.setAttribute("aria-label", `Comment ${index + 1} by ${comment.author}`);
      pin.addEventListener("click", (event) => {
        event.stopPropagation();
        this.selectedCommentId = comment.id;
        this.renderPins();
        this.syncBounds();
        this.callbacks.onSelectComment(comment);
        if (this.standaloneThreadMode) {
          this.openThreadPopover(comment, index + 1, event.clientX, event.clientY);
        }
      });
      this.pinsLayerEl.appendChild(pin);
    });
  }

  private resolveHitTarget(clientX: number, clientY: number): Element | null {
    const root = this.surface?.root;
    if (!this.surface || !root) return null;
    // The overlay sits in the app document; the slide is in its own frame, so
    // the hit test is asked of the frame directly.
    const hit = this.surface.elementFromPoint(clientX, clientY);

    if (!hit || !root.contains(hit)) return null;
    if (hit.closest(".dm-brand, .dm-secchip, .dm-pageno, .dm-live")) return null;
    return hit;
  }

  private positionHighlight(target: Element, slideRect: DOMRect, labelOverride?: string): void {
    if (!this.surface) return;
    const elRect = this.surface.clientRectOf(target);
    if (elRect.width <= 0 || elRect.height <= 0) {
      this.highlightEl.style.display = "none";
      return;
    }

    this.highlightEl.style.display = "block";
    Object.assign(this.highlightEl.style, {
      left: `${Math.max(0, elRect.left - slideRect.left)}px`,
      top: `${Math.max(0, elRect.top - slideRect.top)}px`,
      width: `${Math.min(slideRect.width, elRect.width)}px`,
      height: `${Math.min(slideRect.height, elRect.height)}px`,
    });

    if (labelOverride) {
      this.highlightTagEl.textContent = labelOverride;
    } else if (this.surface?.root) {
      this.highlightTagEl.textContent = buildSlideRelativeSelector(target, this.surface.root);
    }
  }

  private handleMouseMove = (event: MouseEvent): void => {
    if (!this.pinMode || !this.surface) return;
    if ((event.target as Element | null)?.closest(".dm-ui-pin")) {
      this.clearHover();
      return;
    }
    const target = this.resolveHitTarget(event.clientX, event.clientY);
    this.hoveredEl = target;
    if (target) {
      this.positionHighlight(target, this.surface.clientRect());
    } else {
      this.highlightEl.style.display = "none";
    }
  };

  private clearHover = (): void => {
    this.hoveredEl = null;
    if (!this.selectedCommentId) {
      this.highlightEl.style.display = "none";
    } else {
      this.syncBounds();
    }
  };

  private handleOverlayClick = (event: MouseEvent): void => {
    const root = this.surface?.root;
    if (!this.pinMode || !this.surface || !root || !this.slideId) return;
    if ((event.target as Element | null)?.closest(".dm-ui-pin")) return;

    const target = this.resolveHitTarget(event.clientX, event.clientY) || root;
    const draft = captureCommentAnchor(
      target,
      root,
      this.surface.clientRect(),
      event.clientX,
      event.clientY,
      this.slideId,
    );
    this.openComposerPopover(draft, event.clientX, event.clientY);
  };

  private positionPopoverNear(popover: HTMLElement, clientX: number, clientY: number): void {
    const width = 320;
    const estHeight = 250;
    const left = Math.max(14, Math.min(window.innerWidth - width - 14, clientX + 14));
    const top = Math.max(14, Math.min(window.innerHeight - estHeight - 14, clientY + 14));
    popover.style.left = `${left}px`;
    popover.style.top = `${top}px`;
  }

  private openComposerPopover(draft: CommentAnchorDraft, clientX: number, clientY: number): void {
    this.closePopover();
    const pop = document.createElement("div");
    pop.className = "dm-ui-comment-popover";
    pop.dataset.kind = "composer";

    const lockedAuthor = this.callbacks.lockedAuthor?.() || null;
    const storedAuthor =
      (typeof localStorage !== "undefined" ? localStorage.getItem("dm-comment-author") : "") ||
      this.callbacks.defaultAuthor ||
      "Admin";
    const authorField = lockedAuthor
      ? `<span class="dm-ui-hint">Commenting as ${escapeHtml(lockedAuthor)}</span>`
      : `<input class="dm-ui-input" name="author" type="text" aria-label="Your name" placeholder="Your name" value="${escapeHtml(storedAuthor)}" maxlength="120" />`;

    pop.innerHTML = `
      <div class="dm-ui-comment-target-chip" title="${escapeHtml(draft.selector)}">${escapeHtml(draft.selector)}</div>
      ${
        draft.textSnippet
          ? `<div class="dm-ui-comment-snippet">${escapeHtml(draft.textSnippet)}</div>`
          : ""
      }
      <form class="dm-ui-comment-form">
        <div class="dm-ui-field">
          <textarea class="dm-ui-textarea" name="body" aria-label="Comment" placeholder="What should change here?" required></textarea>
        </div>
        <div class="dm-ui-field">
          ${authorField}
        </div>
        <div class="dm-ui-form-foot">
          <span class="dm-ui-hint">⌘/Ctrl + Enter</span>
          <div>
            <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--ghost" data-action="cancel">Cancel</button>
            <button type="submit" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--primary">Comment</button>
          </div>
        </div>
      </form>
    `;

    document.body.appendChild(pop);
    this.positionPopoverNear(pop, clientX, clientY);
    this.popoverEl = pop;

    const form = pop.querySelector("form") as HTMLFormElement;
    const authorInput = form.elements.namedItem("author") as HTMLInputElement | null;
    const bodyInput = form.elements.namedItem("body") as HTMLTextAreaElement;
    const submitBtn = form.querySelector("button[type='submit']") as HTMLButtonElement;

    pop.querySelector("[data-action='cancel']")?.addEventListener("click", () => {
      this.closePopover();
    });

    const submit = async () => {
      const body = bodyInput.value.trim();
      if (!body) {
        bodyInput.focus();
        return;
      }
      const author = lockedAuthor || authorInput?.value.trim() || "Reviewer";
      if (!lockedAuthor) {
        try {
          localStorage.setItem("dm-comment-author", author);
        } catch {
          // Ignore storage restrictions
        }
      }
      submitBtn.disabled = true;
      submitBtn.textContent = "Posting…";
      try {
        await this.callbacks.onCreateComment({ ...draft, author, body });
        this.closePopover();
      } catch (err) {
        submitBtn.disabled = false;
        submitBtn.textContent = "Comment";
        this.callbacks.onNotify?.(
          err instanceof Error ? err.message : "Failed to save comment",
          "error",
        );
      }
    };

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      void submit();
    });

    bodyInput.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        this.closePopover();
      } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        void submit();
      }
    });

    requestAnimationFrame(() => bodyInput.focus());
  }

  private openThreadPopover(
    comment: InlineComment,
    pinNum: number,
    clientX: number,
    clientY: number,
  ): void {
    this.closePopover();
    const pop = document.createElement("div");
    pop.className = "dm-ui-comment-popover";
    pop.dataset.kind = "thread";

    pop.innerHTML = `
      <div class="dm-ui-comment-card-head">
        <span class="dm-ui-num">${pinNum}</span>
        <span class="dm-ui-comment-meta"><b>${escapeHtml(comment.author)}</b></span>
        <span class="dm-ui-comment-time">${escapeHtml(formatRelativeTime(comment.createdAt))}</span>
        <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--icon dm-ui-btn--ghost" aria-label="Close" data-action="close">${icon("x", 14)}</button>
      </div>
      ${
        comment.selector
          ? `<div class="dm-ui-comment-target-chip" title="${escapeHtml(comment.selector)}">${escapeHtml(comment.selector)}</div>`
          : ""
      }
      <div class="dm-ui-comment-card-body">${escapeHtml(comment.body)}</div>
      <div class="dm-ui-form-foot">
        <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--ghost" data-action="copy-ai">${icon("sparkle", 13)}Copy prompt</button>
        <div>
          <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--ghost dm-ui-btn--danger" data-action="delete">Delete</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--xs" data-action="resolve">${icon("check", 13)}${
            comment.status === "open" ? "Resolve" : "Reopen"
          }</button>
        </div>
      </div>
    `;

    document.body.appendChild(pop);
    this.positionPopoverNear(pop, clientX, clientY);
    this.popoverEl = pop;

    pop.querySelector("[data-action='close']")?.addEventListener("click", () => this.closePopover());
    pop.querySelector("[data-action='copy-ai']")?.addEventListener("click", () => {
      void this.callbacks.onCopyAiPrompt();
    });
    pop.querySelector("[data-action='resolve']")?.addEventListener("click", async () => {
      await this.callbacks.onResolveToggle(comment);
      this.closePopover();
    });
    pop.querySelector("[data-action='delete']")?.addEventListener("click", async () => {
      await this.callbacks.onDeleteComment(comment);
      this.closePopover();
    });
  }
}

export function renderCommentsInspectorPanel(params: {
  container: HTMLElement;
  comments: InlineComment[];
  slides: SlideEntry[];
  currentSlideId: string;
  selectedCommentId: string | null;
  filter: "all" | "open" | "resolved";
  pinMode: boolean;
  showPins: boolean;
  onFilterChange: (filter: "all" | "open" | "resolved") => void;
  onTogglePinMode: () => void;
  onToggleShowPins: () => void;
  onSelectComment: (comment: InlineComment) => void;
  onResolveToggle: (comment: InlineComment) => Promise<void>;
  onDeleteComment: (comment: InlineComment) => Promise<void>;
  onCopyAiPrompt: () => Promise<void>;
}): void {
  const {
    container,
    comments,
    slides,
    currentSlideId,
    selectedCommentId,
    filter,
    pinMode,
    showPins,
  } = params;

  const openCount = comments.filter((c) => c.status === "open").length;
  const resolvedCount = comments.length - openCount;
  const slideIndexMap = new Map(slides.map((s, idx) => [s.id, idx + 1]));

  const openIndexPerSlide = new Map<string, number>();
  const pinNumberById = new Map<string, number>();
  for (const c of comments) {
    if (c.status === "open") {
      const next = (openIndexPerSlide.get(c.slideId) ?? 0) + 1;
      openIndexPerSlide.set(c.slideId, next);
      pinNumberById.set(c.id, next);
    }
  }

  const filtered = comments.filter((c) => {
    if (filter === "open") return c.status === "open";
    if (filter === "resolved") return c.status === "resolved";
    return true;
  });

  container.innerHTML = "";

  const filterButton = (value: "open" | "resolved" | "all", label: string, count: number): string =>
    `<button type="button" class="dm-ui-seg-item${filter === value ? " is-active" : ""}" aria-pressed="${filter === value}" data-filter="${value}">${label}<span class="dm-ui-seg-count">${count}</span></button>`;

  const actionsBar = document.createElement("div");
  actionsBar.className = "dm-ui-comment-toolbar";
  actionsBar.innerHTML = `
    <div class="dm-ui-comment-toolbar-row">
      <button type="button" class="dm-ui-btn dm-ui-btn--sm ${pinMode ? "is-active" : "dm-ui-btn--accent"}" aria-pressed="${pinMode}" data-act="pin-mode">
        ${icon("comment", 14)}${pinMode ? "Click the slide to comment" : "Add comment"}
      </button>
      <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--ghost" title="Copies all open comments as a prompt for your AI agent" data-act="copy-ai">
        ${icon("sparkle", 14)}<span data-copy-label>Copy prompt</span>
      </button>
    </div>
    <div class="dm-ui-comment-toolbar-row">
      <div class="dm-ui-seg" role="group" aria-label="Filter comments">
        ${filterButton("open", "Open", openCount)}
        ${filterButton("resolved", "Resolved", resolvedCount)}
        ${filterButton("all", "All", comments.length)}
      </div>
      <label class="dm-ui-checkbox-row">
        <input type="checkbox" data-act="toggle-pins" ${showPins ? "checked" : ""} />
        Pins
      </label>
    </div>
  `;

  actionsBar.querySelector("[data-act='pin-mode']")?.addEventListener("click", () => {
    params.onTogglePinMode();
  });

  const copyBtn = actionsBar.querySelector("[data-act='copy-ai']") as HTMLButtonElement | null;
  copyBtn?.addEventListener("click", async () => {
    await params.onCopyAiPrompt();
    const label = copyBtn.querySelector("[data-copy-label]");
    if (!label) return;
    label.textContent = "Copied";
    setTimeout(() => {
      if (label.isConnected) label.textContent = "Copy prompt";
    }, 1500);
  });

  actionsBar.querySelectorAll<HTMLButtonElement>("[data-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const f = btn.dataset.filter as "all" | "open" | "resolved";
      params.onFilterChange(f);
    });
  });

  actionsBar.querySelector("[data-act='toggle-pins']")?.addEventListener("change", () => {
    params.onToggleShowPins();
  });

  container.appendChild(actionsBar);

  if (filtered.length === 0) {
    const empty = document.createElement("div");
    empty.className = "dm-ui-empty dm-ui-empty--compact";
    empty.innerHTML = `
      <div class="dm-ui-empty-icon">${icon("comment", 20)}</div>
      <h4 class="dm-ui-empty-title">${
        filter === "resolved" ? "Nothing resolved yet" : filter === "open" ? "No open comments" : "No comments yet"
      }</h4>
      <p class="dm-ui-empty-text">Press <kbd class="dm-ui-kbd">C</kbd>, then click any element on the slide to pin feedback to it.</p>
    `;
    container.appendChild(empty);
    return;
  }

  const list = document.createElement("div");
  list.className = "dm-ui-comment-list";

  for (const comment of filtered) {
    const slideNum = slideIndexMap.get(comment.slideId);
    const pinNum = pinNumberById.get(comment.id);
    const isCurrentSlide = comment.slideId === currentSlideId;

    const card = document.createElement("div");
    card.className = `dm-ui-comment-card${
      comment.id === selectedCommentId ? " is-selected" : ""
    }${comment.status === "resolved" ? " is-resolved" : ""}`;

    card.innerHTML = `
      <div class="dm-ui-comment-card-head">
        ${
          pinNum
            ? `<span class="dm-ui-num">${pinNum}</span>`
            : `<span class="dm-ui-num dm-ui-num--done" title="Resolved">${icon("check", 11)}</span>`
        }
        <span class="dm-ui-comment-meta"><b>${slideNum ? `Slide ${slideNum}` : escapeHtml(comment.slideId)}</b> · ${escapeHtml(comment.author)}</span>
        <span class="dm-ui-comment-time">${escapeHtml(formatRelativeTime(comment.createdAt))}</span>
      </div>
      ${
        comment.selector
          ? `<div class="dm-ui-comment-target-chip" title="${escapeHtml(comment.selector)}">${escapeHtml(comment.selector)}</div>`
          : ""
      }
      <div class="dm-ui-comment-card-body">${escapeHtml(comment.body)}</div>
      <div class="dm-ui-comment-actions">
        <span class="dm-ui-comment-where">${isCurrentSlide ? "On this slide" : "Click to jump"}</span>
        <div>
          <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--ghost dm-ui-btn--danger" data-act="delete">Delete</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--ghost" data-act="resolve">${
            comment.status === "open" ? "Resolve" : "Reopen"
          }</button>
        </div>
      </div>
    `;

    card.addEventListener("click", (e) => {
      if ((e.target as Element).closest("button")) return;
      params.onSelectComment(comment);
    });

    card.querySelector("[data-act='resolve']")?.addEventListener("click", async (e) => {
      e.stopPropagation();
      await params.onResolveToggle(comment);
    });

    card.querySelector("[data-act='delete']")?.addEventListener("click", async (e) => {
      e.stopPropagation();
      await params.onDeleteComment(comment);
    });

    list.appendChild(card);
  }

  container.appendChild(list);
}
