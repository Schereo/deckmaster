import type { FullDeckPayload } from "../../shared/schema.js";
import { deckQuery } from "../api.js";
import {
  createSlideFrame,
  type DeckStyles,
  type SlideFrame,
  waitForFrameAssets,
} from "../slide-frame.js";

/**
 * Render non-hidden slides at unscaled 1920x1080 offscreen and export an editable .pptx file.
 *
 * The slides are rendered in sandboxed frames like everywhere else, and the
 * exporter reads their DOM from here. Slide HTML never enters this document.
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

  // The export uses the saved design, not an unsaved preview from the editor.
  const styles: DeckStyles = {
    themeCss: deck.themeCss || "",
    tokens: deck.manifest.tokens || {},
    deckCss: deck.deckCss || "",
  };

  const frames: SlideFrame[] = visibleSlides.map((slide, index) => {
    const frame = createSlideFrame(slide, index, visibleSlides.length, deck.manifest, token, {
      mode: "plain",
      active: true,
      includePptxNotes: true,
      styles,
    });
    // One slide per 1920x1080 block, stacked, each at its natural size.
    Object.assign(frame.el.style, { position: "relative", inset: "auto", opacity: "1", visibility: "visible", transform: "none" });
    host.appendChild(frame.el);
    return frame;
  });

  document.body.appendChild(host);
  frames.forEach((frame) => frame.ensureWritten());

  try {
    onProgress?.("Loading slide fonts and images...");
    await waitForFrameAssets(frames, 6000);
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );

    const slideNodes = frames
      .map((frame) => frame.root)
      .filter((root): root is HTMLElement => root !== null);
    if (slideNodes.length !== frames.length) {
      throw new Error("The slides could not be prepared for export.");
    }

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
export function exportDeckToPdf(slug: string, token?: string, shareVariant = false): void {
  const query = deckQuery(token, shareVariant, ["print"]);
  const url = `/${encodeURIComponent(slug)}${query}`;
  const win = window.open(url, "_blank");
  if (!win) {
    window.location.assign(url);
  }
}

/**
 * Trigger standalone single-file HTML download from the server export endpoint.
 */
export function exportDeckToHtml(slug: string, token?: string, shareVariant = false): void {
  const query = deckQuery(token, shareVariant);
  const url = `/api/decks/${encodeURIComponent(slug)}/export/html${query}`;
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = shareVariant ? `${slug}-share.html` : `${slug}.html`;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}
