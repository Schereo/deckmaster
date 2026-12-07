import { shareVariantSlides, type DeckVariant } from "../shared/share-variant.js";
import { buildStandaloneHtmlParts, isAssetReference, mimeTypeForFilename } from "../shared/utils.js";
import type { DeckStore } from "./store.js";

/**
 * The standalone HTML document for `slug` as an ordered list of chunks:
 * strings for the document text and one shared Buffer per inlined asset
 * (its complete `data:` URI). An asset used on several slides appears several
 * times in the list but is read and base64-encoded once.
 *
 * Only assets that the exported (visible) slides reference are read; slide
 * HTML is scanned in one pass, so inserted data is never scanned again.
 * The "share" variant leaves out private content and speaker notes, so the
 * assets only private content uses are never read either.
 */
export async function buildStandaloneHtmlChunks(
  store: DeckStore,
  slug: string,
  variant: DeckVariant = "full",
): Promise<Array<string | Buffer> | null> {
  const deck = await store.getFullDeck(slug);
  if (!deck) {
    return null;
  }

  const available = new Set(await store.listAssets(deck.manifest.slug));
  const parts = buildStandaloneHtmlParts({
    manifest: deck.manifest,
    themeCss: deck.themeCss,
    deckCss: deck.deckCss,
    slides: variant === "share" ? shareVariantSlides(deck.slides) : deck.slides,
    isAsset: (name) => available.has(name),
  });

  const dataUris = new Map<string, Buffer | null>();
  for (const part of parts) {
    if (!isAssetReference(part) || dataUris.has(part.asset)) continue;
    // One asset at a time, so only one raw file is held while encoding.
    dataUris.set(part.asset, await readAsDataUri(store, deck.manifest.slug, part.asset));
  }

  // A reference whose file vanished in the meantime keeps its original text,
  // as the old exporter did for names it had no data for.
  return parts.map((part) => (isAssetReference(part) ? (dataUris.get(part.asset) ?? part.text) : part));
}

async function readAsDataUri(store: DeckStore, slug: string, filename: string): Promise<Buffer | null> {
  const asset = await store.readAsset(slug, filename);
  if (!asset) return null;
  const prefix = `data:${mimeTypeForFilename(filename)};base64,`;
  const base64 = Buffer.from(asset.data.buffer, asset.data.byteOffset, asset.data.byteLength).toString("base64");
  const out = Buffer.allocUnsafe(prefix.length + base64.length);
  out.write(prefix, 0, "latin1");
  out.write(base64, prefix.length, "latin1");
  return out;
}

/**
 * Builds a single self-contained HTML presentation document for `slug`,
 * embedding the assets its slides use as inline `data:` URIs.
 */
export async function buildStandaloneHtml(
  store: DeckStore,
  slug: string,
  variant: DeckVariant = "full",
): Promise<string | null> {
  const chunks = await buildStandaloneHtmlChunks(store, slug, variant);
  if (!chunks) return null;
  return chunks.map((chunk) => (typeof chunk === "string" ? chunk : chunk.toString("latin1"))).join("");
}

/**
 * Streams `chunks` as UTF-8, one chunk per pull, so a slow reader holds back
 * production instead of the server buffering the whole document. `onDone`
 * runs once: when the stream ends, is cancelled, or nobody pulled for
 * `stallMs` (then the stream errors and the connection is dropped).
 */
export function streamChunks(
  chunks: Array<string | Uint8Array>,
  options: { onDone: () => void; stallMs: number },
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let index = 0;
  let finished = false;
  let stallTimer: ReturnType<typeof setTimeout> | undefined;
  const finish = () => {
    if (finished) return;
    finished = true;
    if (stallTimer) clearTimeout(stallTimer);
    options.onDone();
  };
  const armStallTimer = (controller: ReadableStreamDefaultController<Uint8Array>) => {
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      controller.error(new Error("Export download stalled"));
      finish();
    }, options.stallMs);
    stallTimer.unref?.();
  };
  return new ReadableStream<Uint8Array>({
    start(controller) {
      armStallTimer(controller);
    },
    pull(controller) {
      armStallTimer(controller);
      while (index < chunks.length) {
        const chunk = chunks[index++];
        const bytes = typeof chunk === "string" ? encoder.encode(chunk) : chunk;
        if (bytes.byteLength === 0) continue;
        controller.enqueue(bytes);
        return;
      }
      controller.close();
      finish();
    },
    cancel() {
      finish();
    },
  });
}
