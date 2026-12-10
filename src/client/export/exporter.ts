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
/** A step of an export; `progress` is how far it is, 0–1. */
export type ExportProgress = (msg: string, progress?: number) => void;

export async function exportDeckToPptx(
  deck: FullDeckPayload,
  token?: string,
  onProgress?: ExportProgress,
): Promise<void> {
  const visibleSlides = deck.slides.filter((slide) => !slide.hidden);
  if (visibleSlides.length === 0) {
    throw new Error("No visible slides available to export.");
  }

  onProgress?.("Loading PPTX exporter…", 0.05);
  const { exportToPptx } = await import("dom-to-pptx");

  onProgress?.(`Preparing ${visibleSlides.length} slides at 1920×1080…`, 0.15);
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
    onProgress?.("Loading slide fonts and images…", 0.25);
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

    onProgress?.("Generating PowerPoint (.pptx)…", 0.5);
    await exportToPptx(slideNodes, {
      fileName: `${deck.manifest.slug}.pptx`,
      layout: "LAYOUT_WIDE",
      svgAsVector: true,
      autoEmbedFonts: true,
      includePseudoElements: true,
    });
  } finally {
    host.remove();
  }
}

// PDF page size in points: 13.33 × 7.5 inches, PowerPoint's 16:9 widescreen.
const PDF_PAGE_WIDTH = 960;
const PDF_PAGE_HEIGHT = 540;
const LINK_SCHEMES = new Set(["http:", "https:", "mailto:", "tel:"]);

/**
 * Render non-hidden slides offscreen and download them as a 16:9 PDF: one
 * full-bleed page per slide, no print dialog and no paper margins.
 *
 * Each page is an image of the rendered slide at twice its size, so text is
 * not selectable; links stay clickable as PDF link annotations placed over
 * their position on the slide.
 */
export async function exportDeckToPdfFile(
  deck: FullDeckPayload,
  token: string | undefined,
  options: { fileName: string; onProgress?: ExportProgress },
): Promise<void> {
  const { fileName, onProgress } = options;
  const visibleSlides = deck.slides.filter((slide) => !slide.hidden);
  if (visibleSlides.length === 0) {
    throw new Error("No visible slides available to export.");
  }

  onProgress?.("Loading PDF exporter…", 0);
  const [{ domToCanvas }, { PDFDocument, PDFString }] = await Promise.all([
    import("modern-screenshot"),
    import("pdf-lib"),
  ]);

  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  Object.assign(host.style, {
    position: "fixed",
    left: "-99999px",
    top: "0",
    width: "1920px",
    pointerEvents: "none",
    zIndex: "-1",
  });
  const styles: DeckStyles = {
    themeCss: deck.themeCss || "",
    tokens: deck.manifest.tokens || {},
    deckCss: deck.deckCss || "",
  };
  // Print mode shows every animation and step in its final state.
  const frames: SlideFrame[] = visibleSlides.map((slide, index) => {
    const frame = createSlideFrame(slide, index, visibleSlides.length, deck.manifest, token, {
      mode: "print",
      active: true,
      styles,
    });
    Object.assign(frame.el.style, { position: "relative", inset: "auto", opacity: "1", visibility: "visible", transform: "none" });
    host.appendChild(frame.el);
    return frame;
  });
  document.body.appendChild(host);
  frames.forEach((frame) => frame.ensureWritten());

  try {
    onProgress?.("Loading slide fonts and images…", 0.03);
    await waitForFrameAssets(frames, 6000);
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

    const pdf = await PDFDocument.create();
    pdf.setTitle(deck.manifest.title);
    if (deck.manifest.author) pdf.setAuthor(deck.manifest.author);
    pdf.setCreator("Decktron");
    pdf.setProducer("Decktron");

    for (const [index, frame] of frames.entries()) {
      const root = frame.root;
      if (!root) throw new Error("The slides could not be prepared for export.");
      onProgress?.(`Rendering slide ${index + 1} of ${frames.length}…`, 0.05 + (0.9 * index) / frames.length);

      const view = root.ownerDocument.defaultView;
      const background = view?.getComputedStyle(root).backgroundColor;
      const canvas = await domToCanvas(root, {
        width: 1920,
        height: 1080,
        scale: 2,
        // JPEG has no transparency; a slide without its own background stays white.
        backgroundColor: background && background !== "rgba(0, 0, 0, 0)" ? background : "#ffffff",
        fetch: { requestInit: { credentials: "same-origin" } },
      });
      const jpeg = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new Error(`Slide ${index + 1} could not be rendered.`))),
          "image/jpeg",
          0.9,
        ),
      );
      const image = await pdf.embedJpg(await jpeg.arrayBuffer());
      const page = pdf.addPage([PDF_PAGE_WIDTH, PDF_PAGE_HEIGHT]);
      page.drawImage(image, { x: 0, y: 0, width: PDF_PAGE_WIDTH, height: PDF_PAGE_HEIGHT });

      // Links: one clickable area per line box of each link on the slide.
      const k = PDF_PAGE_WIDTH / 1920;
      const origin = root.getBoundingClientRect();
      for (const link of root.querySelectorAll<HTMLAnchorElement>("a[href]")) {
        let url: URL;
        try {
          url = new URL(link.getAttribute("href") || "", window.location.href);
        } catch {
          continue;
        }
        if (!LINK_SCHEMES.has(url.protocol)) continue;
        for (const rect of link.getClientRects()) {
          if (rect.width === 0 || rect.height === 0) continue;
          const annotation = pdf.context.obj({
            Type: "Annot",
            Subtype: "Link",
            Rect: [
              (rect.left - origin.left) * k,
              PDF_PAGE_HEIGHT - (rect.bottom - origin.top) * k,
              (rect.right - origin.left) * k,
              PDF_PAGE_HEIGHT - (rect.top - origin.top) * k,
            ],
            Border: [0, 0, 0],
            A: { Type: "Action", S: "URI", URI: PDFString.of(url.href) },
          });
          page.node.addAnnot(pdf.context.register(annotation));
        }
      }
    }

    onProgress?.("Saving PDF…", 0.97);
    const bytes = await pdf.save();
    const href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
    const anchor = document.createElement("a");
    anchor.href = href;
    anchor.download = fileName;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(href), 60_000);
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
