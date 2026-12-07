import { buildStandaloneHtmlDocument, mimeTypeForFilename } from "../shared/utils.js";
import type { DeckStore } from "./store.js";

/**
 * Builds a single self-contained HTML presentation document for `slug`,
 * embedding all deck assets as inline `data:` URIs.
 */
export async function buildStandaloneHtml(
  store: DeckStore,
  slug: string,
): Promise<string | null> {
  const deck = await store.getFullDeck(slug);
  if (!deck) {
    return null;
  }

  const assetFilenames = await store.listAssets(deck.manifest.slug);
  const assetDataUris: Record<string, string> = {};

  await Promise.all(
    assetFilenames.map(async (filename) => {
      const asset = await store.readAsset(deck.manifest.slug, filename);
      if (!asset) return;
      const mimeType = mimeTypeForFilename(filename);
      const base64 = Buffer.from(asset.data).toString("base64");
      assetDataUris[filename] = `data:${mimeType};base64,${base64}`;
    }),
  );

  return buildStandaloneHtmlDocument({
    manifest: deck.manifest,
    themeCss: deck.themeCss,
    deckCss: deck.deckCss,
    slides: deck.slides,
    assetDataUris,
  });
}
