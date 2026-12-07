const activeRafs = new WeakMap<HTMLElement, Set<number>>();

const EASE_PRESETS: Record<string, string> = {
  spring: "cubic-bezier(0.22, 1.32, 0.36, 1)",
  smooth: "cubic-bezier(0.16, 1, 0.3, 1)",
  snap: "cubic-bezier(0.2, 0.9, 0.25, 1)",
  expo: "cubic-bezier(0.16, 1, 0.3, 1)",
};

const SKIP_STAGGER_SELECTORS = ".dm-brand, .dm-secchip, .dm-pageno, .dm-live";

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

    let idx = 0;
    for (const child of Array.from(container.children) as HTMLElement[]) {
      // Not instanceof: slides live in a frame, so their elements belong to
      // that frame's window. SVG children have no style object to set on.
      if (!child.style || child.namespaceURI !== "http://www.w3.org/1999/xhtml") continue;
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
}

export function getSlideStepCount(slideEl: HTMLElement): number {
  let maxStep = 0;
  slideEl.querySelectorAll<HTMLElement>("[data-step]").forEach((el) => {
    const parsed = Number.parseInt(el.getAttribute("data-step") || "", 10);
    if (Number.isFinite(parsed) && parsed > maxStep) {
      maxStep = parsed;
    }
  });
  return maxStep;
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
  rootEl.querySelectorAll<HTMLElement>("[data-count]").forEach((el) => {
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
      el.getAttribute("data-delay") || el.style.getPropertyValue("--dm-anim-delay"),
      0,
    );
    const durationMs = Math.max(200, parseDurationMs(el.getAttribute("data-duration"), 950));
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

export function applySlideStep(slideEl: HTMLElement, revealedStep: number): void {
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
  rootEl.classList.remove("dm-anim-play", "dm-step-visible");
  rootEl.querySelectorAll<HTMLElement>("[data-count-orig]").forEach((el) => {
    const orig = el.getAttribute("data-count-orig");
    if (orig !== null) el.textContent = orig;
    el.removeAttribute("data-count-orig");
  });
  rootEl.querySelectorAll<Element>("[data-dm-auto-anim]").forEach((el) => {
    el.removeAttribute("data-anim");
    el.removeAttribute("data-dm-auto-anim");
  });
  rootEl.querySelectorAll<Element>(".dm-anim-play, .dm-step-visible").forEach((el) => {
    el.classList.remove("dm-anim-play", "dm-step-visible");
    if (el.getAttribute("class") === "") el.removeAttribute("class");
  });
  rootEl.querySelectorAll<Element>("[style]").forEach((el) => {
    const style = (el as HTMLElement).style;
    style.removeProperty("--dm-anim-delay");
    style.removeProperty("--dm-anim-duration");
    style.removeProperty("--dm-anim-ease");
    style.removeProperty("--dm-path-len");
    if ((el.getAttribute("style") || "").trim() === "") {
      el.removeAttribute("style");
    }
  });
}

export function resetSlideAnimations(slideEl: HTMLElement): void {
  clearRafs(slideEl);
  slideEl.classList.remove("dm-anim-play");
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
  applySlideStep(slideEl, currentStep);
  animateCounters(slideEl, slideEl, true);
  return currentStep;
}
