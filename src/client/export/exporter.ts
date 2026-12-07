import type { FullDeckPayload } from "../../shared/schema.js";
import { buildTokenOverrideCss, createSlideElement, scopeCss } from "../api.js";

async function waitForImagesAndFonts(host: HTMLElement): Promise<void> {
  if (document.fonts?.ready) {
    await Promise.race([
      document.fonts.ready.catch(() => undefined),
      new Promise<void>((resolve) => setTimeout(resolve, 2000)),
    ]);
  }

  const images = Array.from(host.querySelectorAll("img"));
  if (images.length === 0) return;

  const waitOne = (img: HTMLImageElement): Promise<void> => {
    const loadPromise = img.complete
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

    return loadPromise.then(() => {
      if (typeof img.decode === "function") {
        return img.decode().catch(() => undefined);
      }
      return undefined;
    });
  };

  await Promise.race([
    Promise.all(images.map(waitOne)),
    new Promise<void>((resolve) => setTimeout(resolve, 4000)),
  ]);
}

/**
 * Render non-hidden slides at unscaled 1920x1080 offscreen and export an editable .pptx file.
 */
export async function exportDeckToPptx(
  deck: FullDeckPayload,
  token?: string,
  onProgress?: (msg: string) => void,
): Promise<void> {
  const visibleSlides = deck.slides.filter((slide) => !slide.hidden);
  if (visibleSlides.length === 0) {
    throw new Error("No visible slides available to export.");
  }

  onProgress?.("Loading PPTX exporter...");
  const { exportToPptx } = await import("dom-to-pptx");

  onProgress?.(`Preparing ${visibleSlides.length} slides at 1920×1080...`);
  const host = document.createElement("div");
  host.id = "dm-pptx-export-host";
  host.setAttribute("aria-hidden", "true");
  Object.assign(host.style, {
    position: "fixed",
    left: "-99999px",
    top: "0",
    width: "1920px",
    pointerEvents: "none",
    zIndex: "-1",
  });

  const styleEl = document.createElement("style");
  const scopedTheme = scopeCss(deck.themeCss || "", "#dm-pptx-export-host");
  const scopedTokens = buildTokenOverrideCss(deck.manifest.tokens || {}, "#dm-pptx-export-host");
  const scopedDeck = scopeCss(deck.deckCss || "", "#dm-pptx-export-host");

  styleEl.textContent = `
${scopedTheme}
${scopedTokens}
${scopedDeck}
#dm-pptx-export-host .dm-slide,
#dm-pptx-export-host .slide {
  position: relative !important;
  inset: auto !important;
  width: 1920px !important;
  height: 1080px !important;
  opacity: 1 !important;
  visibility: visible !important;
  transform: none !important;
  transition: none !important;
}
`;
  host.appendChild(styleEl);

  const slideNodes: HTMLElement[] = [];
  visibleSlides.forEach((slide, index) => {
    const slideEl = createSlideElement(
      slide,
      index,
      visibleSlides.length,
      deck.manifest,
      token,
      {
        active: true,
        interactiveLive: false,
        includePptxNotes: true,
      },
    );
    host.appendChild(slideEl);
    slideNodes.push(slideEl);
  });

  document.body.appendChild(host);

  try {
    onProgress?.("Loading slide fonts and images...");
    await waitForImagesAndFonts(host);
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );

    onProgress?.("Generating PowerPoint (.pptx)...");
    await exportToPptx(slideNodes, {
      fileName: `${deck.manifest.slug}.pptx`,
      layout: "LAYOUT_WIDE",
      svgAsVector: true,
      autoEmbedFonts: true,
      includePseudoElements: true,
    });

    onProgress?.(`Exported ${deck.manifest.slug}.pptx`);
  } finally {
    host.remove();
  }
}

/**
 * Open print-optimized 1920x1080 stacked mode for PDF export via browser print.
 */
export function exportDeckToPdf(slug: string, token?: string): void {
  const query = token ? `?print&token=${encodeURIComponent(token)}` : "?print";
  const url = `/${encodeURIComponent(slug)}${query}`;
  const win = window.open(url, "_blank");
  if (!win) {
    window.location.assign(url);
  }
}

/**
 * Trigger standalone single-file HTML download from the server export endpoint.
 */
export function exportDeckToHtml(slug: string, token?: string): void {
  const query = token ? `?token=${encodeURIComponent(token)}` : "";
  const url = `/api/decks/${encodeURIComponent(slug)}/export/html${query}`;
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${slug}.html`;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}
