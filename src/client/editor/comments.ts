import type { InlineComment, SlideEntry } from "../../shared/schema.js";
import { escapeHtml, formatCommentsAsMarkdown } from "../../shared/utils.js";
import { formatRelativeTime } from "../api.js";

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

export function captureCommentAnchor(
  target: Element,
  slideRoot: Element,
  clientX: number,
  clientY: number,
  slideId: string,
): CommentAnchorDraft {
  const rect = slideRoot.getBoundingClientRect();
  const xPct =
    rect.width > 0 ? Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100)) : 50;
  const yPct =
    rect.height > 0 ? Math.max(0, Math.min(100, ((clientY - rect.top) / rect.height) * 100)) : 50;

  const selector = buildSlideRelativeSelector(target, slideRoot);
  const textSnippet = (target.textContent || "").replace(/\s+/g, " ").trim().slice(0, 180);
  const cs = window.getComputedStyle(target);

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

  private slideEl: HTMLElement | null = null;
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
    this.pinsLayerEl.style.position = "relative";
    this.pinsLayerEl.style.width = "100%";
    this.pinsLayerEl.style.height = "100%";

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
    slideEl: HTMLElement | null;
    slideId: string;
    comments: InlineComment[];
    pinMode: boolean;
    showPins: boolean;
    selectedCommentId?: string | null;
  }): void {
    this.slideEl = params.slideEl;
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
    const active = Boolean(this.slideEl && (this.pinMode || this.showPins));
    if (!active || !this.slideEl) {
      this.overlayEl.style.display = "none";
      return;
    }

    const rect = this.slideEl.getBoundingClientRect();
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

    if (this.hoveredEl && this.slideEl.contains(this.hoveredEl)) {
      this.positionHighlight(this.hoveredEl, rect);
    } else if (this.selectedCommentId) {
      const selected = this.comments.find((c) => c.id === this.selectedCommentId);
      if (selected && selected.slideId === this.slideId && selected.selector) {
        try {
          const matched = this.slideEl.querySelector(selected.selector);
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
    if (!this.slideEl) return null;
    const prevPointer = this.overlayEl.style.pointerEvents;
    this.overlayEl.style.pointerEvents = "none";
    const hit = document.elementFromPoint(clientX, clientY);
    this.overlayEl.style.pointerEvents = prevPointer;

    if (!hit || !this.slideEl.contains(hit)) return null;
    if (hit.closest(".dm-brand, .dm-secchip, .dm-pageno, .dm-live")) return null;
    return hit;
  }

  private positionHighlight(target: Element, slideRect: DOMRect, labelOverride?: string): void {
    const elRect = target.getBoundingClientRect();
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
    } else if (this.slideEl) {
      this.highlightTagEl.textContent = buildSlideRelativeSelector(target, this.slideEl);
    }
  }

  private handleMouseMove = (event: MouseEvent): void => {
    if (!this.pinMode || !this.slideEl) return;
    if ((event.target as Element | null)?.closest(".dm-ui-pin")) {
      this.clearHover();
      return;
    }
    const target = this.resolveHitTarget(event.clientX, event.clientY);
    this.hoveredEl = target;
    if (target) {
      this.positionHighlight(target, this.slideEl.getBoundingClientRect());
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
    if (!this.pinMode || !this.slideEl || !this.slideId) return;
    if ((event.target as Element | null)?.closest(".dm-ui-pin")) return;

    const target = this.resolveHitTarget(event.clientX, event.clientY) || this.slideEl;
    const draft = captureCommentAnchor(
      target,
      this.slideEl,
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

    const storedAuthor =
      (typeof localStorage !== "undefined" ? localStorage.getItem("dm-comment-author") : "") ||
      this.callbacks.defaultAuthor ||
      "Tim";

    pop.innerHTML = `
      <div class="dm-ui-comment-target-chip" title="${escapeHtml(draft.selector)}">${escapeHtml(draft.selector)}</div>
      ${
        draft.textSnippet
          ? `<div class="dm-ui-comment-snippet">"${escapeHtml(draft.textSnippet)}"</div>`
          : ""
      }
      <form class="dm-ui-comment-form">
        <div class="dm-ui-field" style="margin-bottom:8px">
          <input class="dm-ui-input" name="author" type="text" placeholder="Author" value="${escapeHtml(storedAuthor)}" maxlength="120" />
        </div>
        <div class="dm-ui-field" style="margin-bottom:10px">
          <textarea class="dm-ui-textarea" name="body" placeholder="Describe what to refine..." style="min-height:74px" required></textarea>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
          <span class="dm-ui-hint" style="font-size:11px">⌘/Ctrl+Enter to post</span>
          <div style="display:flex;gap:6px">
            <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--ghost" data-action="cancel">Cancel</button>
            <button type="submit" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--primary">Submit</button>
          </div>
        </div>
      </form>
    `;

    document.body.appendChild(pop);
    this.positionPopoverNear(pop, clientX, clientY);
    this.popoverEl = pop;

    const form = pop.querySelector("form") as HTMLFormElement;
    const authorInput = form.elements.namedItem("author") as HTMLInputElement;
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
      const author = authorInput.value.trim() || "Reviewer";
      try {
        localStorage.setItem("dm-comment-author", author);
      } catch {
        // Ignore storage restrictions
      }
      submitBtn.disabled = true;
      submitBtn.textContent = "Saving...";
      try {
        await this.callbacks.onCreateComment({ ...draft, author, body });
        this.closePopover();
      } catch (err) {
        submitBtn.disabled = false;
        submitBtn.textContent = "Submit";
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
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px">
        <span class="dm-ui-pill">#${pinNum} · ${escapeHtml(comment.author)}</span>
        <span class="dm-ui-hint" style="font-size:11px">${escapeHtml(formatRelativeTime(comment.createdAt))}</span>
      </div>
      ${
        comment.selector
          ? `<div class="dm-ui-comment-target-chip">${escapeHtml(comment.selector)}</div>`
          : ""
      }
      <div class="dm-ui-comment-card-body">${escapeHtml(comment.body)}</div>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-top:10px">
        <button type="button" class="dm-ui-btn dm-ui-btn--xs" data-action="copy-ai">Copy AI Prompt</button>
        <div style="display:flex;gap:6px">
          <button type="button" class="dm-ui-btn dm-ui-btn--xs" data-action="resolve">${
            comment.status === "open" ? "Resolve" : "Reopen"
          }</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--danger" data-action="delete">Delete</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--ghost" data-action="close">✕</button>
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

  const actionsBar = document.createElement("div");
  actionsBar.className = "dm-ui-section-card";
  actionsBar.innerHTML = `
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">
      <button type="button" class="dm-ui-btn dm-ui-btn--sm ${pinMode ? "is-active" : "dm-ui-btn--accent2"}" data-act="pin-mode">
        ${pinMode ? "Pin Mode Active (C)" : "Add Pin Comment (C)"}
      </button>
      <button type="button" class="dm-ui-btn dm-ui-btn--sm" data-act="copy-ai">
        Copy AI Prompt
      </button>
    </div>
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
      <div style="display:flex;gap:4px">
        <button type="button" class="dm-ui-btn dm-ui-btn--xs ${filter === "open" ? "is-active" : ""}" data-filter="open">Open (${openCount})</button>
        <button type="button" class="dm-ui-btn dm-ui-btn--xs ${filter === "resolved" ? "is-active" : ""}" data-filter="resolved">Resolved (${resolvedCount})</button>
        <button type="button" class="dm-ui-btn dm-ui-btn--xs ${filter === "all" ? "is-active" : ""}" data-filter="all">All (${comments.length})</button>
      </div>
      <label class="dm-ui-checkbox-row" style="font-size:11.5px;color:var(--dm-ui-text-muted)">
        <input type="checkbox" data-act="toggle-pins" ${showPins ? "checked" : ""} />
        Show pins
      </label>
    </div>
  `;

  actionsBar.querySelector("[data-act='pin-mode']")?.addEventListener("click", () => {
    params.onTogglePinMode();
  });

  const copyBtn = actionsBar.querySelector("[data-act='copy-ai']") as HTMLButtonElement | null;
  copyBtn?.addEventListener("click", async () => {
    await params.onCopyAiPrompt();
    copyBtn.textContent = "Copied!";
    setTimeout(() => {
      if (copyBtn.isConnected) copyBtn.textContent = "Copy AI Prompt";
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
    empty.className = "dm-ui-empty";
    empty.style.padding = "28px 16px";
    empty.innerHTML = `
      <h3 style="font-size:14px">No ${filter === "all" ? "" : filter + " "}comments</h3>
      <p style="font-size:12px;margin-bottom:0">Press <b>C</b> or click <b>Add Pin Comment</b>, then click any element on a slide to leave element-anchored feedback.</p>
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
        <div style="display:flex;align-items:center;gap:6px;min-width:0">
          ${
            pinNum
              ? `<span class="dm-ui-pill dm-ui-pill--accent2">#${pinNum}</span>`
              : `<span class="dm-ui-pill dm-ui-pill--public">✓</span>`
          }
          <span style="font-size:12px;font-weight:700;color:var(--dm-ui-text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
            ${slideNum ? `Slide ${slideNum}` : escapeHtml(comment.slideId)}
          </span>
          <span class="dm-ui-hint" style="font-size:11px">· ${escapeHtml(comment.author)}</span>
        </div>
        <span class="dm-ui-hint" style="font-size:11px">${escapeHtml(formatRelativeTime(comment.createdAt))}</span>
      </div>
      ${
        comment.selector
          ? `<div class="dm-ui-comment-target-chip" title="${escapeHtml(comment.selector)}">${escapeHtml(comment.selector)}</div>`
          : ""
      }
      <div class="dm-ui-comment-card-body">${escapeHtml(comment.body)}</div>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
        <span class="dm-ui-hint" style="font-size:11px">${isCurrentSlide ? "On this slide" : "Click to jump"}</span>
        <div style="display:flex;gap:6px">
          <button type="button" class="dm-ui-btn dm-ui-btn--xs" data-act="resolve">${
            comment.status === "open" ? "Resolve" : "Reopen"
          }</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--danger" data-act="delete">Delete</button>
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
