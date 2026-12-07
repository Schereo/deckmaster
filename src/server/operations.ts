import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { checkDeck, type CheckDeckResult } from "../cli/commands.js";
import { importHtmlDeck, importPptxTheme } from "../cli/importers.js";
import {
  AssetFilenameSchema,
  type DeckVisibility,
  type FullDeckPayload,
  SlugSchema,
  type ThemeManifest,
  ThemeNameSchema,
} from "../shared/schema.js";
import { slugify } from "../shared/utils.js";
import { type DeckStore, StoreError, safeResolve } from "./store.js";

/**
 * Operations shared by the REST API and the MCP server, so both surfaces
 * expose the same capabilities with the same validation and limits.
 */

export const MAX_ASSET_BYTES = 25 * 1024 * 1024; // 25 MiB
export const MAX_IMPORT_BYTES = 25 * 1024 * 1024; // 25 MiB
/** Upper bound for what a whole .pptx may inflate to, against zip bombs. */
export const MAX_PPTX_UNCOMPRESSED_BYTES = 200 * 1024 * 1024; // 200 MiB
export const MAX_PPTX_ENTRIES = 5000;
export const MAX_PPTX_MEDIA_FILES = 200;

const PPTX_MEDIA_ENTRY = /^ppt\/media\/.+/i;

/**
 * Inflates every file in the archive (not just the parts the importer reads
 * today, so the two cannot drift apart), streaming with a running byte count,
 * and rejects the archive before the importer touches it if it expands beyond
 * the limits. Declared sizes in zip headers are not trusted.
 */
export async function assertPptxWithinLimits(
  bytes: Uint8Array,
  maxUncompressed = MAX_PPTX_UNCOMPRESSED_BYTES,
  maxMediaFiles = MAX_PPTX_MEDIA_FILES,
): Promise<void> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new StoreError(400, "File is not a valid .pptx (zip) archive");
  }
  const entries = Object.values(zip.files).filter((f) => !f.dir);
  if (entries.length > MAX_PPTX_ENTRIES) {
    throw new StoreError(413, `PPTX contains more than ${MAX_PPTX_ENTRIES} files`);
  }
  if (entries.filter((f) => PPTX_MEDIA_ENTRY.test(f.name)).length > maxMediaFiles) {
    throw new StoreError(413, `PPTX contains more than ${maxMediaFiles} media files`);
  }

  let total = 0;
  for (const entry of entries) {
    await new Promise<void>((resolve, reject) => {
      const stream = entry.nodeStream("nodebuffer");
      let done = false;
      stream
        .on("data", (chunk: Buffer) => {
          if (done) return;
          total += chunk.byteLength;
          if (total > maxUncompressed) {
            done = true;
            stream.pause();
            reject(
              new StoreError(
                413,
                `PPTX expands beyond ${Math.round(maxUncompressed / 1024 / 1024)}MB when unpacked`,
              ),
            );
          }
        })
        .on("error", () => {
          if (done) return;
          done = true;
          reject(new StoreError(400, `Corrupt entry in .pptx: ${entry.name}`));
        })
        .on("end", () => {
          if (done) return;
          done = true;
          resolve();
        });
    });
  }
}

/** Accepts a safe asset filename as-is, or slugifies its stem while keeping the extension. */
export function sanitizeAssetFilename(rawName: string): string {
  if (
    !rawName ||
    rawName.includes("..") ||
    rawName.includes("/") ||
    rawName.includes("\\") ||
    rawName.includes("\0")
  ) {
    throw new StoreError(400, "Invalid asset filename");
  }
  if (AssetFilenameSchema.safeParse(rawName).success) {
    return rawName;
  }
  const extMatch = rawName.match(/\.([a-zA-Z0-9]{1,16})$/);
  const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : "";
  const stem = extMatch ? rawName.slice(0, -ext.length) : rawName;
  const candidate = `${slugify(stem)}${ext}`;
  if (!AssetFilenameSchema.safeParse(candidate).success) {
    throw new StoreError(400, "Invalid asset filename");
  }
  return candidate;
}

/** Decodes strict base64 (optionally a `data:` URL) and enforces `maxBytes`. */
export function decodeBase64Payload(input: string, maxBytes: number, label: string): Uint8Array {
  const raw = input.trim().replace(/^data:[^;,]*;base64,/i, "").replace(/\s+/g, "");
  if (!raw || raw.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) {
    throw new StoreError(400, `${label} must be valid base64`);
  }
  if ((raw.length / 4) * 3 > maxBytes + 2) {
    throw new StoreError(413, `${label} exceeds ${Math.round(maxBytes / 1024 / 1024)}MB size limit`);
  }
  const bytes = new Uint8Array(Buffer.from(raw, "base64"));
  if (bytes.byteLength > maxBytes) {
    throw new StoreError(413, `${label} exceeds ${Math.round(maxBytes / 1024 / 1024)}MB size limit`);
  }
  return bytes;
}

export async function uploadAsset(
  store: DeckStore,
  slug: string,
  rawFilename: string,
  bytes: Uint8Array,
): Promise<{ filename: string; url: string; size: number; mimeType: string } | null> {
  if (bytes.byteLength > MAX_ASSET_BYTES) {
    throw new StoreError(413, "Asset exceeds 25MB size limit");
  }
  const filename = sanitizeAssetFilename(rawFilename);
  const saved = await store.saveAsset(slug, filename, bytes);
  if (!saved) return null;
  return { ...saved, url: `/decks/${slug}/assets/${saved.filename}` };
}

/** Validates a deck on disk: manifest, slide files, asset references, scripts and word density. */
export async function checkDeckOnServer(store: DeckStore, slug: string): Promise<CheckDeckResult | null> {
  const manifest = await store.getDeckManifest(slug);
  if (!manifest) return null;
  const result = await checkDeck(manifest.slug, store.dataDir);
  // Report paths relative to the data directory, never absolute server paths.
  const strip = (msg: string) => msg.split(`${store.dataDir}${path.sep}`).join("");
  return { ...result, errors: result.errors.map(strip), warnings: result.warnings.map(strip) };
}

async function withTempFile<T>(
  filename: string,
  data: string | Uint8Array,
  fn: (filePath: string) => Promise<T>,
): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "deckmaster-import-"));
  try {
    const filePath = path.join(dir, filename);
    await fs.writeFile(filePath, data);
    return await fn(filePath);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function importError(err: unknown, tempPath?: string): StoreError {
  if (err instanceof StoreError) return err;
  let message = err instanceof Error ? err.message : String(err);
  if (tempPath) message = message.split(tempPath).join("upload");
  return new StoreError(400, message);
}

export interface ImportHtmlInput {
  slug: string;
  html: string;
  title?: string;
  theme?: string;
  visibility?: DeckVisibility;
}

/** Splits a standalone HTML deck (`<section class="slide">…`) into a new modular deck. */
export async function importHtmlDeckFromString(
  store: DeckStore,
  input: ImportHtmlInput,
): Promise<FullDeckPayload> {
  const slugResult = SlugSchema.safeParse(input.slug);
  if (!slugResult.success) throw new StoreError(400, "Invalid slug");
  const slug = slugResult.data;
  if (Buffer.byteLength(input.html, "utf8") > MAX_IMPORT_BYTES) {
    throw new StoreError(413, "HTML exceeds 25MB size limit");
  }
  if (await store.getDeckManifest(slug)) {
    throw new StoreError(409, `Deck "${slug}" already exists`);
  }
  if (input.theme && !(await store.getTheme(input.theme))) {
    throw new StoreError(400, `Theme "${input.theme}" not found`);
  }

  await withTempFile("deck.html", input.html, async (filePath) => {
    try {
      await importHtmlDeck({
        filePath,
        slug,
        title: input.title,
        theme: input.theme,
        visibility: input.visibility,
        dataDir: store.dataDir,
      });
    } catch (err) {
      await store.deleteDeck(slug).catch(() => undefined);
      throw importError(err, filePath);
    }
  });

  const full = await store.getFullDeck(slug);
  if (!full) throw new StoreError(500, "Failed to load imported deck");
  return full;
}

export interface ImportPptxThemeInput {
  name: string;
  label?: string;
  bytes: Uint8Array;
}

export interface ImportedTheme {
  manifest: ThemeManifest;
  extractedColors: Record<string, string>;
  fonts: string[];
  extractedMedia: string[];
}

/** Extracts colors, fonts and media from a PowerPoint file into a new theme. */
export async function importPptxThemeFromBytes(
  store: DeckStore,
  input: ImportPptxThemeInput,
): Promise<ImportedTheme> {
  const nameResult = ThemeNameSchema.safeParse(input.name);
  if (!nameResult.success) throw new StoreError(400, "Invalid theme name");
  const name = nameResult.data;
  if (input.bytes.byteLength > MAX_IMPORT_BYTES) {
    throw new StoreError(413, "PPTX exceeds 25MB size limit");
  }
  if (await store.getTheme(name)) {
    throw new StoreError(409, `Theme "${name}" already exists`);
  }
  await assertPptxWithinLimits(input.bytes);

  return withTempFile("theme.pptx", input.bytes, async (filePath) => {
    try {
      const result = await importPptxTheme({
        filePath,
        name,
        label: input.label,
        dataDir: store.dataDir,
      });
      return {
        manifest: result.manifest,
        extractedColors: result.extractedColors,
        fonts: result.fonts,
        extractedMedia: result.extractedMedia,
      };
    } catch (err) {
      await fs
        .rm(safeResolve(store.dataDir, "themes", name), { recursive: true, force: true })
        .catch(() => undefined);
      throw importError(err, filePath);
    }
  });
}
