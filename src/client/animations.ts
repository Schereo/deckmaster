const activeRafs = new WeakMap<HTMLElement, Set<number>>();

const EASE_PRESETS: Record<string, string> = {
  spring: "cubic-bezier(0.22, 1.32, 0.36, 1)",
  smooth: "cubic-bezier(0.16, 1, 0.3, 1)",
  snap: "cubic-bezier(0.2, 0.9, 0.25, 1)",
  expo: "cubic-bezier(0.16, 1, 0.3, 1)",
  // A long, even tail: for photos and screenshots that settle slowly.
  gentle: "cubic-bezier(0.3, 0.1, 0.2, 1)",
};

const SKIP_STAGGER_SELECTORS = ".dm-brand, .dm-secchip, .dm-pageno, .dm-live";
const SVG_NS = "http://www.w3.org/2000/svg";

export function parseDurationMs(
  raw: string | null | undefined,
  fallback: number,
): number {
  if (!raw) return fallback;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return fallback;

  let ms: number;
  if (trimmed.endsWith("ms")) {
    ms = Number.parseFloat(trimmed.slice(0, -2));
  } else if (trimmed.endsWith("s")) {
    ms = Number.parseFloat(trimmed.slice(0, -1)) * 1000;
  } else {
    ms = Number.parseFloat(trimmed);
  }

  if (!Number.isFinite(ms) || ms < 0) return fallback;
  return Math.round(ms);
}

export function formatCountValue(
  value: number,
  opts: {
    prefix?: string;
    suffix?: string;
    decimals?: number;
    useGrouping?: boolean;
  } = {},
): string {
  const decimals =
    typeof opts.decimals === "number" && opts.decimals >= 0 && opts.decimals <= 6
      ? opts.decimals
      : 0;
  const prefix = opts.prefix ?? "";
  const suffix = opts.suffix ?? "";
  const rounded = Number.isFinite(value) ? value : 0;

  let numStr: string;
  if (opts.useGrouping) {
    numStr = rounded.toLocaleString("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  } else {
    numStr = rounded.toFixed(decimals);
  }
  return `${prefix}${numStr}${suffix}`;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function resolveEase(raw: string | null): string | null {
  if (!raw) return null;
  const key = raw.trim().toLowerCase();
  if (!key) return null;
  return EASE_PRESETS[key] ?? raw.trim();
}

export function prepareSlideAnimations(slideEl: HTMLElement): void {
  // Expand [data-stagger] onto direct non-chrome children
  slideEl.querySelectorAll<HTMLElement>("[data-stagger]").forEach((container) => {
    const stepMs = parseDurationMs(container.getAttribute("data-stagger"), 90);
    const baseDelay = parseDurationMs(container.getAttribute("data-delay"), 0);
    const childAnim = container.getAttribute("data-anim-children") || "fade-up";
    const childDuration = container.getAttribute("data-duration");
    const childEase = container.getAttribute("data-ease");

    // An SVG container (<svg>, <g>) staggers its SVG children (dots, marks);
    // an HTML container staggers HTML children only, as it always has.
    const childNs = container.namespaceURI === SVG_NS ? SVG_NS : "http://www.w3.org/1999/xhtml";
    let idx = 0;
    for (const child of Array.from(container.children) as HTMLElement[]) {
      // Not instanceof: slides live in a frame, so their elements belong to
      // that frame's window.
      if (!child.style || child.namespaceURI !== childNs) continue;
      if (child.matches(SKIP_STAGGER_SELECTORS)) continue;

      if (!child.hasAttribute("data-anim")) {
        child.setAttribute("data-anim", childAnim);
        child.setAttribute("data-dm-auto-anim", "1");
      }
      if (!child.hasAttribute("data-delay") && !child.style.getPropertyValue("--dm-anim-delay")) {
        child.style.setProperty("--dm-anim-delay", `${baseDelay + idx * stepMs}ms`);
      }
      if (childDuration && !child.hasAttribute("data-duration")) {
        child.style.setProperty("--dm-anim-duration", `${parseDurationMs(childDuration, 680)}ms`);
      }
      if (childEase && !child.hasAttribute("data-ease")) {
        const resolved = resolveEase(childEase);
        if (resolved) child.style.setProperty("--dm-anim-ease", resolved);
      }
      idx++;
    }
  });

  // Apply explicit timing CSS custom properties to [data-anim] and [data-step]
  slideEl.querySelectorAll<HTMLElement | SVGElement>("[data-anim], [data-step]").forEach((el) => {
    const style = (el as HTMLElement).style;
    if (el.hasAttribute("data-delay")) {
      style.setProperty("--dm-anim-delay", `${parseDurationMs(el.getAttribute("data-delay"), 0)}ms`);
    }
    if (el.hasAttribute("data-duration")) {
      style.setProperty(
        "--dm-anim-duration",
        `${parseDurationMs(el.getAttribute("data-duration"), 680)}ms`,
      );
    }
    if (el.hasAttribute("data-ease")) {
      const resolved = resolveEase(el.getAttribute("data-ease"));
      if (resolved) style.setProperty("--dm-anim-ease", resolved);
    }
  });

  // Measure SVG geometry path lengths via CSS custom property so non-presenting views stay 100% visible
  const drawSelector =
    '[data-anim="draw"] path, [data-anim="draw"] line, [data-anim="draw"] circle, [data-anim="draw"] rect, [data-anim="draw"] polyline, [data-anim="draw"] polygon, path[data-anim="draw"], line[data-anim="draw"], circle[data-anim="draw"], rect[data-anim="draw"], polyline[data-anim="draw"], polygon[data-anim="draw"]';

  slideEl.querySelectorAll<SVGGeometryElement>(drawSelector).forEach((geom) => {
    if (typeof geom.getTotalLength !== "function") return;
    try {
      const len = Math.ceil(geom.getTotalLength());
      if (Number.isFinite(len) && len > 0) {
        geom.style.setProperty("--dm-path-len", String(len));
      }
    } catch {
      // Ignore unmeasured paths
    }
  });

  // Typewriter: one step per character.
  slideEl.querySelectorAll<HTMLElement>('[data-anim="type"]').forEach((el) => {
    if (!el.style) return;
    const chars = Math.min(240, Math.max(1, (el.textContent ?? "").trim().length));
    el.style.setProperty("--dm-chars", String(chars + (el.hasAttribute("data-caret") ? 1 : 0)));
  });

  // Word by word: only where nobody edits the text (presenter, read-only
  // previews). Elsewhere the CSS animates the element as one piece.
  if (canSplitWords(slideEl)) {
    slideEl.querySelectorAll<HTMLElement>('[data-anim="words"]').forEach((el) => {
      const words = splitWords(el);
      const stagger = el.getAttribute("data-word-stagger");
      const total = el.getAttribute("data-word-total");
      if (total && words > 1) {
        el.style.setProperty("--dm-word-stagger", `${Math.round(parseDurationMs(total, 600) / (words - 1))}ms`);
      } else if (stagger) {
        el.style.setProperty("--dm-word-stagger", `${parseDurationMs(stagger, 55)}ms`);
      }
    });
  }
}

function canSplitWords(slideEl: HTMLElement): boolean {
  const body = slideEl.ownerDocument?.body;
  if (!body) return false;
  return (
    (body.classList.contains("dm-deck") || body.classList.contains("dm-stacked")) &&
    !body.classList.contains("dm-printing")
  );
}

/**
 * Wraps each word of an element's text in two spans (a clipping box and the
 * word that rises inside it), keeping inline markup such as em and strong.
 * Parts of one word that meet across a tag ("<em>faster</em>.") rise together
 * and share a nowrap span.dm-wg, so a line never breaks inside a word; the
 * markup itself stays where it was. Returns the number of words. Idempotent;
 * the original markup is kept in data-dm-words-src and restored by
 * stripRuntimeAnimationArtifacts.
 */
export function splitWords(el: HTMLElement): number {
  if (el.classList.contains("dm-words")) return new Set(Array.from(el.querySelectorAll<HTMLElement>(".dm-wi"), (w) => w.style.getPropertyValue("--dm-wi"))).size;
  const doc = el.ownerDocument;
  el.setAttribute("data-dm-words-src", el.innerHTML);
  const walker = doc.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */);
  const texts: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) texts.push(node as Text);
  const boxes: HTMLElement[] = [];
  for (const textNode of texts) {
    if (textNode.parentElement?.closest("svg, style, script, [data-count]")) continue;
    if (!textNode.data.trim()) continue;
    const frag = doc.createDocumentFragment();
    for (const part of textNode.data.split(/([ \t\n\r\f]+)/)) {
      if (!part) continue;
      if (!part.trim()) {
        frag.appendChild(doc.createTextNode(part));
        continue;
      }
      const box = wordBox(doc);
      box.firstChild!.appendChild(doc.createTextNode(part));
      frag.appendChild(box);
      boxes.push(box);
    }
    textNode.replaceWith(frag);
  }
  // Runs of boxes with nothing but tag boundaries between them form one word.
  const runs: HTMLElement[][] = [];
  for (const box of boxes) {
    const run = runs[runs.length - 1];
    if (run && touching(run[run.length - 1], box)) run.push(box);
    else runs.push([box]);
  }
  runs.forEach((run, index) => {
    if (run.length > 1) holdTogether(run[0], run[run.length - 1]);
    for (const box of run) (box.firstChild as HTMLElement).style.setProperty("--dm-wi", String(index));
  });
  el.classList.add("dm-words");
  return runs.length;
}

function wordBox(doc: Document): HTMLElement {
  const box = doc.createElement("span");
  box.className = "dm-w";
  const word = doc.createElement("span");
  word.className = "dm-wi";
  box.appendChild(word);
  return box;
}

function touching(a: HTMLElement, b: HTMLElement): boolean {
  const range = a.ownerDocument.createRange();
  range.setStartAfter(a);
  range.setEndBefore(b);
  const between = range.cloneContents();
  return between.textContent === "" && !between.querySelector("br, img, svg, video, iframe, input, [data-count]");
}

/**
 * Wraps the stretch from one word box to another in a nowrap span. Only inline
 * formatting may lie between them; a block boundary is a line break anyway.
 * A plain wrapper that also holds other words ("<em>in half</em>.") is split
 * at the word's edge first, so the rest of the phrase can still wrap.
 */
function holdTogether(first: HTMLElement, last: HTMLElement): void {
  const doc = first.ownerDocument;
  const range = doc.createRange();
  range.setStartBefore(first);
  range.setEndAfter(last);
  const common = range.commonAncestorContainer;
  if (!inlineUpTo(first, common) || !inlineUpTo(last, common)) return;
  isolate(first, common, "before");
  isolate(last, common, "after");
  const top = (node: Node): Node => {
    while (node.parentNode && node.parentNode !== common) node = node.parentNode;
    return node;
  };
  const from = top(first);
  const to = top(last);
  const group = doc.createElement("span");
  group.className = "dm-wg";
  common.insertBefore(group, from);
  for (let node: Node | null = from; node; ) {
    const next: Node | null = node.nextSibling;
    group.appendChild(node);
    if (node === to) break;
    node = next;
  }
}

function inlineUpTo(box: HTMLElement, common: Node): boolean {
  const view = box.ownerDocument.defaultView;
  for (let el = box.parentElement; el && el !== common; el = el.parentElement) {
    const display = view?.getComputedStyle(el).display ?? "inline";
    if (!display.startsWith("inline") && display !== "contents") return false;
  }
  return true;
}

/** Moves whatever lies on one side of `box` inside its wrappers into shallow copies of them. */
function isolate(box: HTMLElement, common: Node, side: "before" | "after"): void {
  let node: Node = box;
  for (let parent = box.parentElement; parent && parent !== common; parent = parent.parentElement) {
    const outside: Node[] = [];
    for (let sib = side === "before" ? node.previousSibling : node.nextSibling; sib; sib = side === "before" ? sib.previousSibling : sib.nextSibling) {
      outside.push(sib);
    }
    if (outside.length) {
      // A wrapper with decoration of its own (an underline span, padding, a data hook) stays whole.
      if (!plainWrapper(parent)) return;
      const copy = parent.cloneNode(false);
      if (side === "before") outside.reverse();
      outside.forEach((n) => copy.appendChild(n));
      parent.parentNode!.insertBefore(copy, side === "before" ? parent : parent.nextSibling);
    }
    node = parent;
  }
}

/** Formatting that may be cut in two without anyone noticing: no hooks, no box of its own. */
function plainWrapper(el: Element): boolean {
  if (el.id || Array.from(el.attributes).some((a) => a.name.startsWith("data-"))) return false;
  const cs = el.ownerDocument.defaultView?.getComputedStyle(el);
  if (cs) {
    if (cs.display !== "inline" || cs.position !== "static" || cs.backgroundImage !== "none") return false;
    if (!/^(transparent|rgba\(0, 0, 0, 0\))$/.test(cs.backgroundColor)) return false;
    const box = ["paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth", "marginLeft", "marginRight"] as const;
    if (box.some((k) => parseFloat(cs[k]) > 0)) return false;
  }
  return Array.from(el.children).every((child) => child.classList.contains("dm-w") || plainWrapper(child));
}

function unsplitWords(rootEl: HTMLElement): void {
  for (const el of Array.from(rootEl.querySelectorAll<HTMLElement>("[data-dm-words-src]"))) {
    el.innerHTML = el.getAttribute("data-dm-words-src") ?? el.innerHTML;
    el.removeAttribute("data-dm-words-src");
    el.classList.remove("dm-words");
    if (el.getAttribute("class") === "") el.removeAttribute("class");
  }
  // Boxes without a saved source (older markup): fall back to their text.
  rootEl.querySelectorAll<HTMLElement>(".dm-w").forEach((box) => {
    box.replaceWith(box.ownerDocument.createTextNode(box.textContent ?? ""));
  });
}

/**
 * The click steps a `data-focus` value names: "2", "2 4", "2,4" or "2-4".
 * Unknown parts are ignored; steps start at 1.
 */
export function parseFocusSteps(raw: string | null | undefined): number[] {
  if (!raw) return [];
  const steps = new Set<number>();
  for (const part of raw.split(/[\s,]+/)) {
    const range = /^(\d+)-(\d+)$/.exec(part);
    if (range) {
      const from = Number(range[1]);
      const to = Math.min(Number(range[2]), from + 50);
      for (let n = from; n <= to; n++) if (n > 0) steps.add(n);
      continue;
    }
    const n = Number.parseInt(part, 10);
    if (/^\d+$/.test(part) && n > 0) steps.add(n);
  }
  return [...steps].sort((a, b) => a - b);
}

/**
 * Spotlight for click step `step`: elements whose data-focus names it get
 * .dm-focus, and the slide gets .dm-focusing so CSS dims everything else in
 * focus groups. Step 0 (or a step nobody names) clears the spotlight.
 */
export function applySlideFocus(slideEl: HTMLElement, step: number): void {
  let any = false;
  slideEl.querySelectorAll<HTMLElement>("[data-focus]").forEach((el) => {
    const on = step > 0 && parseFocusSteps(el.getAttribute("data-focus")).includes(step);
    if (on !== el.classList.contains("dm-focus")) el.classList.toggle("dm-focus", on);
    if (el.getAttribute("class") === "") el.removeAttribute("class");
    if (on) any = true;
  });
  if (any !== slideEl.classList.contains("dm-focusing")) slideEl.classList.toggle("dm-focusing", any);
}

export function getSlideStepCount(slideEl: HTMLElement): number {
  let maxStep = 0;
  slideEl.querySelectorAll<HTMLElement>("[data-step]").forEach((el) => {
    const parsed = Number.parseInt(el.getAttribute("data-step") || "", 10);
    if (Number.isFinite(parsed) && parsed > maxStep) {
      maxStep = parsed;
    }
  });
  let maxFocus = 0;
  slideEl.querySelectorAll<HTMLElement>("[data-focus]").forEach((el) => {
    for (const n of parseFocusSteps(el.getAttribute("data-focus"))) {
      if (n > maxFocus) maxFocus = n;
    }
  });
  // data-focus-clear: one more click after the last spotlight lifts it.
  if (maxFocus && slideEl.querySelector("[data-focus-clear]")) maxFocus += 1;
  return Math.max(maxStep, maxFocus);
}

function registerRaf(slideEl: HTMLElement, id: number): void {
  let set = activeRafs.get(slideEl);
  if (!set) {
    set = new Set<number>();
    activeRafs.set(slideEl, set);
  }
  set.add(id);
}

function clearRafs(slideEl: HTMLElement): void {
  const set = activeRafs.get(slideEl);
  if (!set) return;
  for (const id of set) {
    window.cancelAnimationFrame(id);
  }
  set.clear();
}

function animateCounters(
  rootEl: HTMLElement,
  slideEl: HTMLElement,
  skipSteppedDescendants: boolean,
): void {
  const reduced = prefersReducedMotion();
  const counted = Array.from(rootEl.querySelectorAll<HTMLElement>("[data-count]"));
  // A step element can be the number itself.
  if (typeof rootEl.matches === "function" && rootEl.matches("[data-count]")) counted.unshift(rootEl);
  counted.forEach((el) => {
    if (skipSteppedDescendants) {
      const stepParent = el.closest<HTMLElement>("[data-step]");
      if (stepParent && rootEl !== stepParent) {
        return;
      }
    }

    if (!el.hasAttribute("data-count-orig")) {
      el.setAttribute("data-count-orig", el.textContent ?? "");
    }
    const origText = el.getAttribute("data-count-orig") ?? "";
    const rawTarget = el.getAttribute("data-count") ?? origText;
    const target = Number.parseFloat(rawTarget.replace(/,/g, ""));
    if (!Number.isFinite(target) || reduced) {
      el.textContent = origText;
      return;
    }

    const prefix = el.getAttribute("data-count-prefix") ?? "";
    const suffix = el.getAttribute("data-count-suffix") ?? "";
    const explicitDecimals = el.getAttribute("data-count-decimals");
    const inferredDecimals = rawTarget.includes(".")
      ? (rawTarget.split(".")[1] || "").replace(/[^0-9]/g, "").length
      : 0;
    const decimals =
      explicitDecimals !== null
        ? Number.parseInt(explicitDecimals, 10) || 0
        : inferredDecimals;
    const useGrouping = origText.includes(",") || el.hasAttribute("data-count-group");

    const delayMs = parseDurationMs(
      el.getAttribute("data-count-delay") || el.getAttribute("data-delay") || el.style.getPropertyValue("--dm-anim-delay"),
      0,
    );
    const durationMs = Math.max(
      200,
      parseDurationMs(el.getAttribute("data-count-duration") || el.getAttribute("data-duration"), 950),
    );
    const startTs = performance.now() + delayMs;

    el.textContent = formatCountValue(0, { prefix, suffix, decimals, useGrouping });

    const tick = (now: number) => {
      if (now < startTs) {
        const rafId = window.requestAnimationFrame(tick);
        registerRaf(slideEl, rafId);
        return;
      }
      const t = Math.min(1, (now - startTs) / durationMs);
      const eased = t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
      if (t >= 1) {
        el.textContent = origText || formatCountValue(target, { prefix, suffix, decimals, useGrouping });
        return;
      }
      el.textContent = formatCountValue(target * eased, {
        prefix,
        suffix,
        decimals,
        useGrouping,
      });
      const rafId = window.requestAnimationFrame(tick);
      registerRaf(slideEl, rafId);
    };

    const rafId = window.requestAnimationFrame(tick);
    registerRaf(slideEl, rafId);
  });
}

/**
 * Shows every `data-step` element up to `revealedStep` and, unless
 * `focus: false`, moves the `data-focus` spotlight to that step.
 */
export function applySlideStep(
  slideEl: HTMLElement,
  revealedStep: number,
  options: { focus?: boolean } = {},
): void {
  applySlideFocus(slideEl, options.focus === false ? 0 : revealedStep);
  slideEl.querySelectorAll<HTMLElement>("[data-step]").forEach((el) => {
    const stepNum = Number.parseInt(el.getAttribute("data-step") || "", 10);
    if (!Number.isFinite(stepNum) || stepNum <= 0) return;

    const wasVisible = el.classList.contains("dm-step-visible");
    const shouldBeVisible = stepNum <= revealedStep;
    el.classList.toggle("dm-step-visible", shouldBeVisible);

    if (shouldBeVisible && !wasVisible) {
      animateCounters(el, slideEl, false);
    }
  });
}

export function finishSlideCounters(slideEl: HTMLElement): void {
  clearRafs(slideEl);
  slideEl.querySelectorAll<HTMLElement>("[data-count-orig]").forEach((el) => {
    el.textContent = el.getAttribute("data-count-orig") ?? el.textContent;
  });
}

export function stripRuntimeAnimationArtifacts(rootEl: HTMLElement): void {
  unsplitWords(rootEl);
  rootEl.classList.remove("dm-anim-play", "dm-step-visible", "dm-focus", "dm-focusing");
  rootEl.querySelectorAll<HTMLElement>("[data-count-orig]").forEach((el) => {
    const orig = el.getAttribute("data-count-orig");
    if (orig !== null) el.textContent = orig;
    el.removeAttribute("data-count-orig");
  });
  rootEl.querySelectorAll<Element>("[data-dm-auto-anim]").forEach((el) => {
    el.removeAttribute("data-anim");
    el.removeAttribute("data-dm-auto-anim");
  });
  rootEl.querySelectorAll<Element>(".dm-anim-play, .dm-step-visible, .dm-focus, .dm-focusing").forEach((el) => {
    el.classList.remove("dm-anim-play", "dm-step-visible", "dm-focus", "dm-focusing");
    if (el.getAttribute("class") === "") el.removeAttribute("class");
  });
  rootEl.querySelectorAll<Element>("[style]").forEach((el) => {
    const style = (el as HTMLElement).style;
    style.removeProperty("--dm-anim-delay");
    style.removeProperty("--dm-anim-duration");
    style.removeProperty("--dm-anim-ease");
    style.removeProperty("--dm-path-len");
    style.removeProperty("--dm-chars");
    style.removeProperty("--dm-word-stagger");
    if ((el.getAttribute("style") || "").trim() === "") {
      el.removeAttribute("style");
    }
  });
}

export function resetSlideAnimations(slideEl: HTMLElement): void {
  clearRafs(slideEl);
  slideEl.classList.remove("dm-anim-play");
  applySlideFocus(slideEl, 0);
  slideEl.querySelectorAll<HTMLElement>("[data-step]").forEach((el) => {
    el.classList.remove("dm-step-visible");
  });
  slideEl.querySelectorAll<HTMLElement>("[data-count-orig]").forEach((el) => {
    el.textContent = el.getAttribute("data-count-orig") ?? el.textContent;
  });
}

export function playSlideAnimations(
  slideEl: HTMLElement,
  options: { revealAllSteps?: boolean } = {},
): number {
  resetSlideAnimations(slideEl);
  prepareSlideAnimations(slideEl);

  const maxStep = getSlideStepCount(slideEl);
  const currentStep = options.revealAllSteps ? maxStep : 0;

  void slideEl.offsetWidth;
  slideEl.classList.add("dm-anim-play");
  // With every step revealed (editor, overview, coming back) nothing is dimmed.
  applySlideStep(slideEl, currentStep, { focus: !options.revealAllSteps });
  animateCounters(slideEl, slideEl, true);
  return currentStep;
}
