/**
 * Sandboxed slide rendering.
 *
 * Slide HTML, deck CSS, theme CSS and brand logos are authored content: an
 * invited editor can change them. They are never parsed into the app document.
 * Every slide lives in its own `<iframe sandbox="allow-same-origin">`:
 *
 * - No `allow-scripts`, so nothing inside the frame can execute: no inline
 *   handlers, no `<script>`, no `javascript:` URLs, and none of that in nested
 *   frames or in a document the frame navigates to either.
 * - `allow-same-origin` keeps the frame's DOM reachable from the app, which
 *   drives everything from outside: scaling, animations, comment hit-testing
 *   and inline editing. It also lets the frame load private deck assets.
 * - Deck and theme CSS apply inside the frame only, so they cannot restyle or
 *   read the app's own UI.
 *
 * Browsers differ on whether listeners attached from here fire inside a frame
 * without scripts (WebKit does not run them). Nothing here depends on them:
 * interaction goes through hit-testing from the app document.
 */
import type { DeckManifest, SlideWithHtml } from "../shared/schema.js";
import { buildSlideMarkup, buildTokenOverrideCss, type SlideMarkupOptions } from "./api.js";
import slideBaseCss from "./styles/slide-base.css?inline";
import { watchUserActivity } from "./user-activity.js";

export interface DeckStyles {
  themeCss: string;
  tokens: Record<string, string>;
  deckCss: string;
}

/**
 * Where a frame is shown. The slide stylesheet decides by context whether
 * entrance animations, steps and ambient motion run, using selectors such as
 * `body.dm-deck` or `.dm-ui-canvas-frame`. Those ancestors are in the app
 * document, not in the frame, so each context is mirrored as classes on the
 * frame's own `<html>` and `<body>`.
 *
 * - `present`: the live player.
 * - `stacked` / `print`: the all-slides view, and its print variant.
 * - `edit`: the editor canvas.
 * - `thumb`: editor filmstrip. `overview`: the player's slide grid.
 * - `preview`: dashboard card. `plain`: no context (PPTX export).
 */
export type SlideFrameMode =
  | "present"
  | "stacked"
  | "print"
  | "edit"
  | "thumb"
  | "overview"
  | "preview"
  | "plain";

const FRAME_CONTEXT: Record<SlideFrameMode, { html: string; body: string }> = {
  present: { html: "", body: "dm-deck" },
  stacked: { html: "", body: "dm-stacked" },
  print: { html: "", body: "dm-stacked dm-printing" },
  edit: { html: "", body: "dm-ui-canvas-frame" },
  thumb: { html: "", body: "dm-ui-thumb-stage" },
  overview: { html: "dm-ui-overview-grid", body: "dm-ui-thumb-stage" },
  preview: { html: "", body: "dm-ui-card-preview-stage" },
  plain: { html: "", body: "" },
};

export const SLIDE_WIDTH = 1920;
export const SLIDE_HEIGHT = 1080;

const FRAME_MARKER = "data-dm-frame";

/** The policy is a second lock behind the sandbox, not the only one. */
const FRAME_CSP =
  "script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

/**
 * Rules for the frame document itself. The slide inside is always shown; the
 * wrapper in the app document does the showing, hiding and transitions.
 */
const FRAME_CSS = `
:root { color-scheme: light dark; }
/* !important: the context classes on <body> also match page-level rules of the
   slide stylesheet (padding and flex layout of the stacked page, for one). */
html, body {
  display: block !important;
  margin: 0 !important;
  padding: 0 !important;
  gap: 0 !important;
  width: ${SLIDE_WIDTH}px !important;
  height: ${SLIDE_HEIGHT}px !important;
  overflow: hidden !important;
  background: transparent !important;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
body > .dm-slide,
body > .slide {
  opacity: 1 !important;
  visibility: visible !important;
  transform: none !important;
  transition: none !important;
}
.dm-ui-editable-hover {
  outline: 2px dashed rgba(238, 123, 74, 0.6) !important;
  outline-offset: 4px;
}
.dm-ui-editable-active {
  outline: 2px solid #ee7b4a !important;
  outline-offset: 4px;
  border-radius: 4px;
}
/* What someone else (usually an AI agent) just added or changed. The editor
   removes the attribute after a few seconds; the outline fades out before.
   Agent changes take the agent's color (--dm-agent-color on <html>). */
[data-dm-remote] {
  --dm-remote-color: #f59e0b;
  outline: 4px solid var(--dm-remote-color) !important;
  outline-offset: 8px;
  animation: dm-remote-fade 12s ease-in forwards;
}
[data-dm-remote-agent] [data-dm-remote="changed"],
[data-dm-remote-agent][data-dm-remote="changed"],
[data-dm-remote-agent][data-dm-remote="slide"] { --dm-remote-color: var(--dm-agent-color, #8b5cf6); }
[data-dm-remote="added"] { --dm-remote-color: #22c55e; }
body > [data-dm-remote="slide"] { outline-offset: -6px; }
@keyframes dm-remote-fade {
  0% { outline-color: transparent; }
  3%, 85% { outline-color: var(--dm-remote-color); }
  100% { outline-color: transparent; }
}
@media (prefers-reduced-motion: reduce) {
  [data-dm-remote] { animation: none; }
}
`;

let cachedFontLinks: string | null = null;

/** The app loads the slide fonts once in index.html; frames reuse the same sheet. */
function fontLinkMarkup(): string {
  if (cachedFontLinks !== null) return cachedFontLinks;
  cachedFontLinks = Array.from(
    document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href*="fonts.googleapis.com"]'),
  )
    .map((link) => `<link rel="stylesheet" href="${link.href.replace(/"/g, "&quot;")}">`)
    .join("");
  return cachedFontLinks;
}

export class SlideFrame {
  /** Wrapper in the app document. Carries `.dm-slide` so existing layout and transitions apply. */
  readonly el: HTMLElement;
  readonly iframe: HTMLIFrameElement;
  readonly mode: SlideFrameMode;

  private markup: string;
  private styles: DeckStyles;
  private written = false;
  private readyCallbacks: Array<() => void> = [];
  private contentCallbacks: Array<() => void> = [];

  constructor(params: {
    markup: string;
    styles: DeckStyles;
    mode: SlideFrameMode;
    title: string;
    slideId?: string;
    active?: boolean;
  }) {
    this.markup = params.markup;
    this.styles = params.styles;
    this.mode = params.mode;

    this.el = document.createElement("section");
    this.el.className = `dm-slide slide dm-slide--framed${params.active ? " active" : ""}`;
    if (params.slideId) this.el.dataset.slideId = params.slideId;

    this.iframe = document.createElement("iframe");
    this.iframe.className = "dm-slide-frame";
    // The whole point: same-origin for DOM access, and no scripts.
    this.iframe.setAttribute("sandbox", "allow-same-origin");
    this.iframe.setAttribute("title", params.title);
    this.iframe.setAttribute("scrolling", "no");
    this.iframe.tabIndex = -1;
    // Fires once the frame is attached, and again if a browser reloads the
    // frame because it was moved in the DOM. Either way the content is put back.
    this.iframe.addEventListener("load", () => this.ensureWritten());
    this.el.appendChild(this.iframe);
  }

  get doc(): Document | null {
    try {
      return this.iframe.contentDocument;
    } catch {
      return null;
    }
  }

  get win(): Window | null {
    try {
      return this.iframe.contentWindow;
    } catch {
      return null;
    }
  }

  /** The slide's own root element inside the frame, once it has been written. */
  get root(): HTMLElement | null {
    if (!this.written) return null;
    return (this.doc?.body?.firstElementChild as HTMLElement | null) ?? null;
  }

  get isReady(): boolean {
    return this.written && this.root !== null;
  }

  /** Runs `cb` now if the frame has content, otherwise as soon as it does. */
  whenReady(cb: () => void): void {
    if (this.isReady) cb();
    else this.readyCallbacks.push(cb);
  }

  /** Runs `cb` after every content change, including a rewrite after a reload. */
  onContent(cb: () => void): void {
    this.contentCallbacks.push(cb);
  }

  /**
   * Writes the frame document if the frame is attached and does not hold our
   * content yet. Safe to call at any time and as often as needed.
   */
  ensureWritten(): void {
    const doc = this.doc;
    if (!doc || !this.iframe.isConnected) return;
    if (doc.documentElement?.hasAttribute(FRAME_MARKER)) {
      this.written = true;
      return;
    }

    // Only trusted, constant markup goes through document.write. Everything
    // authored is assigned through DOM properties below.
    doc.open();
    doc.write(
      `<!doctype html><html ${FRAME_MARKER}=""><head><meta charset="utf-8">` +
        `<meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}">` +
        fontLinkMarkup() +
        `<style data-dm="base"></style><style data-dm="frame"></style>` +
        `<style data-dm="theme"></style><style data-dm="tokens"></style><style data-dm="deck"></style>` +
        `</head><body></body></html>`,
    );
    doc.close();
    // Typing and clicking on the canvas happen in here, not in the app document.
    watchUserActivity(doc);

    const style = (name: string): HTMLStyleElement =>
      doc.querySelector(`style[data-dm="${name}"]`) as HTMLStyleElement;
    style("base").textContent = slideBaseCss;
    style("frame").textContent = FRAME_CSS;
    const context = FRAME_CONTEXT[this.mode];
    doc.documentElement.className = context.html;
    doc.body.className = context.body;

    this.written = true;
    this.applyStyles();
    this.applyMarkup();

    const callbacks = this.readyCallbacks;
    this.readyCallbacks = [];
    callbacks.forEach((cb) => cb());
  }

  /**
   * Replaces the slide content in place, without reloading the frame. Identical
   * markup is skipped unless `force` is set; pass it when the frame's DOM may
   * have been edited since (the editor canvas).
   */
  update(markup: string, force = false): void {
    if (!force && this.written && markup === this.markup) return;
    this.markup = markup;
    if (this.written) this.applyMarkup();
    else this.ensureWritten();
  }

  /** Swaps theme, token and deck CSS in place. Used for live design previews. */
  setStyles(styles: DeckStyles): void {
    this.styles = styles;
    if (this.written) this.applyStyles();
  }

  private applyStyles(): void {
    const doc = this.doc;
    if (!doc) return;
    const set = (name: string, css: string): void => {
      const el = doc.querySelector(`style[data-dm="${name}"]`);
      if (el) el.textContent = css;
    };
    set("theme", this.styles.themeCss || "");
    set("tokens", buildTokenOverrideCss(this.styles.tokens || {}, ":root"));
    set("deck", this.styles.deckCss || "");
  }

  private applyMarkup(): void {
    const doc = this.doc;
    if (!doc?.body) return;
    // Parsed inside the sandboxed document, where nothing can execute.
    doc.body.innerHTML = this.markup;
    this.contentCallbacks.forEach((cb) => cb());
  }

  /** Current scale of the frame on screen (1 = unscaled 1920×1080). */
  get scale(): number {
    const rect = this.iframe.getBoundingClientRect();
    return rect.width > 0 ? rect.width / SLIDE_WIDTH : 1;
  }

  /** The frame's box in app viewport coordinates. */
  clientRect(): DOMRect {
    return this.iframe.getBoundingClientRect();
  }

  /** The element under a point given in app viewport coordinates. */
  elementFromPoint(clientX: number, clientY: number): Element | null {
    const doc = this.doc;
    if (!doc || !this.written) return null;
    const rect = this.iframe.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const scale = rect.width / SLIDE_WIDTH;
    return doc.elementFromPoint((clientX - rect.left) / scale, (clientY - rect.top) / scale);
  }

  /** A point in app viewport coordinates, converted to the frame's own coordinates. */
  toFramePoint(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.iframe.getBoundingClientRect();
    const scale = rect.width > 0 ? rect.width / SLIDE_WIDTH : 1;
    return { x: (clientX - rect.left) / scale, y: (clientY - rect.top) / scale };
  }

  /** An element's box in app viewport coordinates. */
  clientRectOf(target: Element): DOMRect {
    const frameRect = this.iframe.getBoundingClientRect();
    const scale = frameRect.width > 0 ? frameRect.width / SLIDE_WIDTH : 1;
    const r = target.getBoundingClientRect();
    return new DOMRect(
      frameRect.left + r.left * scale,
      frameRect.top + r.top * scale,
      r.width * scale,
      r.height * scale,
    );
  }
}

// ---------- Deck-wide styles ----------

const EMPTY_STYLES: DeckStyles = { themeCss: "", tokens: {}, deckCss: "" };

/** Styles of the deck that is currently open in the player or editor. */
let activeStyles: DeckStyles = EMPTY_STYLES;
/** Frames of the open deck. They follow `setActiveDeckStyles`. */
const activeFrames = new Set<SlideFrame>();

/**
 * Sets the open deck's theme, tokens and deck CSS. Existing frames update in
 * place, so the editor's design controls preview live.
 */
export function setActiveDeckStyles(
  themeCss: string,
  tokens: Record<string, string>,
  deckCss: string,
): void {
  activeStyles = { themeCss: themeCss || "", tokens: tokens || {}, deckCss: deckCss || "" };
  for (const frame of activeFrames) {
    if (!frame.iframe.isConnected) {
      activeFrames.delete(frame);
      continue;
    }
    frame.setStyles(activeStyles);
  }
  syncPageBackdrop();
}

export function clearActiveDeckStyles(): void {
  activeStyles = EMPTY_STYLES;
  activeFrames.clear();
  document.body.style.removeProperty("--dm-bg");
  document.body.style.removeProperty("--dm-bg-deep");
}

/**
 * The area around the slide (letterbox bars, the stacked view's page) is app
 * chrome, but it should take the deck's background color. Theme CSS is not
 * loaded in the app document any more, so the two colors are read from a frame
 * and copied over, after checking that they really are colors.
 */
export function syncPageBackdrop(): void {
  for (const frame of activeFrames) {
    if (!frame.iframe.isConnected) {
      activeFrames.delete(frame);
      continue;
    }
    const doc = frame.doc;
    const win = frame.win;
    if (!frame.isReady || !doc || !win) continue;
    const computed = win.getComputedStyle(doc.documentElement);
    for (const name of ["--dm-bg", "--dm-bg-deep"]) {
      const value = computed.getPropertyValue(name).trim();
      if (value && CSS.supports("color", value)) {
        document.body.style.setProperty(name, value);
      } else {
        document.body.style.removeProperty(name);
      }
    }
    return;
  }
}

/**
 * Creates the frame for one slide of the open deck. The frame shows nothing
 * until its wrapper (`frame.el`) is attached to the document.
 */
export function createSlideFrame(
  slide: SlideWithHtml,
  index: number,
  total: number,
  manifest: Pick<DeckManifest, "slug" | "brand" | "sections" | "demoBaseUrl">,
  token: string | undefined,
  options: SlideMarkupOptions & {
    mode: SlideFrameMode;
    active?: boolean;
    /**
     * Fixed styles for this frame. Without them the frame follows the open
     * deck's styles, including unsaved previews from the design controls.
     */
    styles?: DeckStyles;
  },
): SlideFrame {
  const frame = new SlideFrame({
    markup: buildSlideMarkup(slide, index, total, manifest, token, options),
    styles: options.styles ?? activeStyles,
    mode: options.mode,
    title: `Slide ${index + 1}: ${slide.title}`,
    slideId: slide.id,
    active: options.active,
  });
  if (!options.styles) {
    activeFrames.add(frame);
    frame.whenReady(() => syncPageBackdrop());
  }
  return frame;
}

/** Re-renders an existing frame of the open deck with new slide data. */
export function updateSlideFrame(
  frame: SlideFrame,
  slide: SlideWithHtml,
  index: number,
  total: number,
  manifest: Pick<DeckManifest, "slug" | "brand" | "sections" | "demoBaseUrl">,
  token: string | undefined,
  options: SlideMarkupOptions = {},
  force = false,
): void {
  frame.el.dataset.slideId = slide.id;
  frame.iframe.setAttribute("title", `Slide ${index + 1}: ${slide.title}`);
  frame.update(buildSlideMarkup(slide, index, total, manifest, token, options), force);
}

/** A frame with its own styles, independent of the open deck (dashboard previews). */
export function createStandaloneFrame(params: {
  markup: string;
  styles: DeckStyles;
  title: string;
}): SlideFrame {
  return new SlideFrame({ ...params, mode: "preview", active: true });
}

/** True for any element node, whichever document (and so whichever realm) it belongs to. */
export function isElementNode(node: unknown): node is HTMLElement {
  return Boolean(node) && (node as Node).nodeType === 1;
}

/**
 * Opens a link from a slide in a new tab. Clicks never reach the frame in the
 * player, so the app follows links itself and gets to refuse anything that is
 * not an ordinary web, mail or phone link.
 */
export function openSlideLink(anchor: Element): void {
  const raw = (anchor.getAttribute("href") || "").trim();
  if (!raw || raw.startsWith("#")) return;
  let url: URL;
  try {
    url = new URL(raw, window.location.href);
  } catch {
    return;
  }
  if (!["http:", "https:", "mailto:", "tel:"].includes(url.protocol)) return;
  window.open(url.href, "_blank", "noopener,noreferrer");
}

/**
 * A clip-path for an overlay that covers the slide but leaves holes over the
 * given boxes (in 1920×1080 slide coordinates). Pointer input falls through the
 * holes into the frame, which keeps native video and audio controls usable.
 * Returns "" when there is nothing to cut out.
 */
export function holeClipPath(rects: Array<{ left: number; top: number; width: number; height: number }>): string {
  const holes = rects.filter((r) => r.width > 0 && r.height > 0);
  if (holes.length === 0) return "";
  const n = (v: number): string => String(Math.round(v * 10) / 10);
  const cutouts = holes
    .map((r) => `M${n(r.left)} ${n(r.top)}h${n(r.width)}v${n(r.height)}h${n(-r.width)}Z`)
    .join(" ");
  return `path(evenodd, "M0 0H${SLIDE_WIDTH}V${SLIDE_HEIGHT}H0Z ${cutouts}")`;
}

/**
 * Resolves once the frames have their fonts and images, or after `timeoutMs`.
 * Polls instead of listening: load listeners set from here do not fire in every
 * browser for a frame that cannot run scripts.
 */
export function waitForFrameAssets(frames: SlideFrame[], timeoutMs = 4000): Promise<void> {
  const settled = (): boolean =>
    frames.every((frame) => {
      const doc = frame.doc;
      if (!frame.isReady || !doc) return false;
      if (doc.fonts && doc.fonts.status !== "loaded") return false;
      return Array.from(doc.images).every((img) => img.complete);
    });

  return new Promise((resolve) => {
    const started = performance.now();
    const check = (): void => {
      if (settled() || performance.now() - started >= timeoutMs) resolve();
      else window.setTimeout(check, 80);
    };
    check();
  });
}
