import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { type DesignLintSlide, lintDeckDesign } from "../shared/design-lint.js";
import {
  DeckManifestSchema,
  DeckTagsSchema,
  DeckVisibilitySchema,
  InlineCommentSchema,
  SlideFilenameSchema,
  SlugSchema,
  SyncBundleSchema,
  ThemeNameSchema,
  type DeckManifest,
  type DeckVisibility,
  type InlineComment,
  type SlideWithHtml,
} from "../shared/schema.js";
import { shareVariantSlides, type DeckVariant } from "../shared/share-variant.js";
import {
  buildStandaloneHtmlDocument,
  escapeHtml,
  formatCommentsAsMarkdown,
  mimeTypeForFilename,
  normalizeTags,
} from "../shared/utils.js";
import { cssUrlValues, removeElements, removeHtmlComments, replaceTags } from "./text-scan.js";

export interface DeckListEntry {
  slug: string;
  title: string;
  visibility: DeckVisibility;
  theme: string;
  slideCount: number;
  updatedAt: string;
}

export interface ScaffoldDeckOptions {
  slug: string;
  title?: string;
  theme?: string;
  visibility?: DeckVisibility;
  author?: string;
  tags?: string[];
  dataDir: string;
}

export interface CheckDeckResult {
  ok: boolean;
  slug: string;
  slideCount: number;
  errors: string[];
  warnings: string[];
  slideWordCounts: Record<string, number>;
}

export interface ExportHtmlOptions {
  slug: string;
  outPath?: string;
  dataDir: string;
  /** "share" leaves out private content and speaker notes. */
  variant?: DeckVariant;
}

export interface RemoteSyncOptions {
  slug: string;
  remote: string;
  token?: string;
  dataDir: string;
  fetchImpl?: typeof fetch;
}

export function titleFromSlug(slug: string): string {
  return slug
    .split("-")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function isRegularFile(targetPath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(targetPath);
    return stat.isFile();
  } catch {
    return false;
  }
}

async function collectFilesRelative(dir: string, prefix = ""): Promise<string[]> {
  if (!(await pathExists(dir))) {
    return [];
  }
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const results: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await collectFilesRelative(full, rel)));
    } else if (entry.isFile()) {
      results.push(rel);
    }
  }
  return results.sort((a, b) => a.localeCompare(b));
}

function isSafeRelativeAssetPath(relPath: string): boolean {
  if (!relPath || relPath.startsWith("/") || relPath.includes("\\")) return false;
  const segments = relPath.split("/");
  return segments.every((seg) => /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(seg) && seg !== "." && seg !== "..");
}

/**
 * Visible words in a slide. Slide HTML can come from an invited editor and the
 * server counts it during deck checks, so every step is a linear scan (see
 * text-scan.ts) instead of a regular expression that backtracks on unclosed
 * comments, `<style>`/`<script>` blocks or tags.
 */
export function countSlideWords(html: string): number {
  const withoutCommentsAndStyle = removeElements(
    removeElements(removeHtmlComments(html), "style"),
    "script",
  );
  const textOnly = replaceTags(withoutCommentsAndStyle, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
  const words = textOnly.trim().split(/\s+/).filter(Boolean);
  return words.length;
}

/** Local `assets/…` references in slide HTML or CSS: `src` attributes, then CSS `url()`. */
export function extractLocalAssetRefs(text: string): string[] {
  const refs: string[] = [];

  // Linear as it stands: each attempt scans at most to the next quote or space.
  const srcRegex = /\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'=<>`]+))/gi;
  for (const match of text.matchAll(srcRegex)) {
    const val = (match[1] ?? match[2] ?? match[3] ?? "").trim();
    if (val) refs.push(val);
  }

  // A scanner, not a regular expression: `url(` repeated without ")" made the
  // expression rescan the rest of the input from every occurrence.
  for (const raw of cssUrlValues(text)) {
    const val = raw.trim();
    if (val) refs.push(val);
  }

  return refs
    .map((ref) => ref.split(/[?#]/, 1)[0] ?? "")
    .filter((ref) => ref.startsWith("assets/") || ref.startsWith("./assets/"))
    .map((ref) => ref.replace(/^\.\//, ""));
}

async function readDeckManifest(deckDir: string): Promise<DeckManifest> {
  const manifestPath = path.join(deckDir, "deck.json");
  const raw = await fs.readFile(manifestPath, "utf8");
  return DeckManifestSchema.parse(JSON.parse(raw));
}

async function readDeckComments(deckDir: string): Promise<InlineComment[]> {
  const commentsPath = path.join(deckDir, "comments.json");
  if (!(await pathExists(commentsPath))) {
    return [];
  }
  const raw = await fs.readFile(commentsPath, "utf8");
  return z.array(InlineCommentSchema).parse(JSON.parse(raw));
}

export async function listDecks(dataDir: string): Promise<DeckListEntry[]> {
  const decksRoot = path.join(path.resolve(dataDir), "decks");
  if (!(await pathExists(decksRoot))) {
    return [];
  }

  const entries = await fs.readdir(decksRoot, { withFileTypes: true });
  const decks: DeckListEntry[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const manifestPath = path.join(decksRoot, entry.name, "deck.json");
    if (!(await pathExists(manifestPath))) continue;
    try {
      const raw = await fs.readFile(manifestPath, "utf8");
      const parsed = DeckManifestSchema.safeParse(JSON.parse(raw));
      if (!parsed.success) continue;
      decks.push({
        slug: parsed.data.slug,
        title: parsed.data.title,
        visibility: parsed.data.visibility,
        theme: parsed.data.theme,
        slideCount: parsed.data.slides.length,
        updatedAt: parsed.data.updatedAt,
      });
    } catch {
      // Skip unreadable or malformed deck directories during listing
    }
  }

  return decks.sort((a, b) => a.slug.localeCompare(b.slug));
}

export async function scaffoldDeck(
  options: ScaffoldDeckOptions,
): Promise<{ deckDir: string; manifest: DeckManifest }> {
  const slug = SlugSchema.parse(options.slug);
  const theme = ThemeNameSchema.parse(options.theme ?? "midnight-navy");
  const visibility = DeckVisibilitySchema.parse(options.visibility ?? "private");
  const title = (options.title ?? "").trim() || titleFromSlug(slug);
  const author = (options.author ?? "").trim();
  const tags = DeckTagsSchema.parse(normalizeTags(options.tags ?? []));

  const deckDir = path.join(path.resolve(options.dataDir), "decks", slug);
  if (await pathExists(deckDir)) {
    throw new Error(`Deck "${slug}" already exists at ${deckDir}`);
  }

  const slidesDir = path.join(deckDir, "slides");
  const assetsDir = path.join(deckDir, "assets");
  await fs.mkdir(slidesDir, { recursive: true });
  await fs.mkdir(assetsDir, { recursive: true });

  const now = new Date().toISOString();
  const manifest = DeckManifestSchema.parse({
    schemaVersion: 1,
    slug,
    title,
    subtitle: "Created with Decktron CLI",
    author,
    theme,
    visibility,
    tags,
    aspectRatio: { width: 1920, height: 1080 },
    brand: { name: "Decktron", sublabel: title },
    sections: {
      intro: "Introduction",
      overview: "Overview",
    },
    demoBaseUrl: "",
    tokens: {},
    slides: [
      {
        id: "title",
        file: "01-title.html",
        title,
        section: "intro",
        notes: "Introduce the deck topic and set the core thesis.",
        hidden: false,
      },
      {
        id: "overview",
        file: "02-overview.html",
        title: "Core claim",
        section: "overview",
        notes: "State the claim, then walk through the evidence.",
        hidden: false,
      },
    ],
    createdAt: now,
    updatedAt: now,
  });

  const slide1Html = `<div class="content">
  <div class="fill">
    <h1 class="h1">${escapeHtml(title)}</h1>
    <p class="sub">Replace this with one sentence: what the audience should believe after the talk.</p>
  </div>
</div>
`;

  const slide2Html = `<div class="content">
  <div class="split">
    <h2 class="statement">Write the claim this slide proves as one full sentence.</h2>
    <ul class="rules">
      <li><strong>Evidence</strong><p>A number, a quote or a screenshot that backs the claim.</p></li>
      <li><strong>Consequence</strong><p>What changes for the audience if they accept it.</p></li>
    </ul>
  </div>
</div>
`;

  const deckCss = `/* Deck-specific CSS overrides for "${slug}" layered on top of theme "${theme}" */\n`;

  await Promise.all([
    fs.writeFile(path.join(slidesDir, "01-title.html"), slide1Html, "utf8"),
    fs.writeFile(path.join(slidesDir, "02-overview.html"), slide2Html, "utf8"),
    fs.writeFile(path.join(deckDir, "theme.css"), deckCss, "utf8"),
    fs.writeFile(path.join(deckDir, "comments.json"), "[]\n", "utf8"),
    fs.writeFile(path.join(deckDir, "deck.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8"),
  ]);

  return { deckDir, manifest };
}

export async function checkDeck(slugInput: string, dataDir: string): Promise<CheckDeckResult> {
  const slug = SlugSchema.parse(slugInput);
  const deckDir = path.join(path.resolve(dataDir), "decks", slug);
  const errors: string[] = [];
  const warnings: string[] = [];
  const slideWordCounts: Record<string, number> = {};

  const manifestPath = path.join(deckDir, "deck.json");
  if (!(await pathExists(manifestPath))) {
    return {
      ok: false,
      slug,
      slideCount: 0,
      errors: [`Missing deck.json at ${manifestPath}`],
      warnings,
      slideWordCounts,
    };
  }

  let manifest: DeckManifest;
  try {
    const raw = await fs.readFile(manifestPath, "utf8");
    const parsed = DeckManifestSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        errors.push(`deck.json [${issue.path.join(".") || "root"}]: ${issue.message}`);
      }
      return {
        ok: false,
        slug,
        slideCount: 0,
        errors,
        warnings,
        slideWordCounts,
      };
    }
    manifest = parsed.data;
  } catch (err) {
    return {
      ok: false,
      slug,
      slideCount: 0,
      errors: [`Failed to parse deck.json: ${err instanceof Error ? err.message : String(err)}`],
      warnings,
      slideWordCounts,
    };
  }

  if (manifest.slug !== slug) {
    errors.push(`deck.json slug "${manifest.slug}" does not match directory "${slug}"`);
  }

  const seenIds = new Set<string>();
  const seenFiles = new Set<string>();
  const assetsDir = path.resolve(deckDir, "assets");
  const designSlides: DesignLintSlide[] = [];

  const validateAssetRef = async (sourceLabel: string, assetRef: string): Promise<void> => {
    const relInsideAssets = assetRef.slice("assets/".length);
    const resolved = path.resolve(assetsDir, relInsideAssets);
    if (!resolved.startsWith(assetsDir + path.sep) && resolved !== assetsDir) {
      errors.push(`${sourceLabel} has unsafe asset path "${assetRef}"`);
      return;
    }
    if (!(await isRegularFile(resolved))) {
      errors.push(`${sourceLabel} references missing asset "${assetRef}"`);
    }
  };

  for (const slide of manifest.slides) {
    if (seenIds.has(slide.id)) {
      errors.push(`Duplicate slide id "${slide.id}" in deck.json`);
    }
    seenIds.add(slide.id);

    if (seenFiles.has(slide.file)) {
      errors.push(`Duplicate slide file "${slide.file}" in deck.json`);
    }
    seenFiles.add(slide.file);

    const slidePath = path.join(deckDir, "slides", slide.file);
    if (!(await isRegularFile(slidePath))) {
      errors.push(`Missing slide file "slides/${slide.file}" for slide "${slide.id}"`);
      continue;
    }

    const html = await fs.readFile(slidePath, "utf8");
    designSlides.push({ id: slide.id, html, hidden: slide.hidden });
    if (/<script\b|<script/i.test(html)) {
      errors.push(`Slide "slides/${slide.file}" contains forbidden <script> tag`);
    }

    for (const assetRef of extractLocalAssetRefs(html)) {
      await validateAssetRef(`Slide "slides/${slide.file}"`, assetRef);
    }

    const words = countSlideWords(html);
    slideWordCounts[slide.id] = words;
    if (words > 120) {
      warnings.push(
        `Slide "${slide.id}" (slides/${slide.file}) has ${words} words (> 120 recommended maximum)`,
      );
    }
  }

  const deckCssPath = path.join(deckDir, "theme.css");
  let deckCss = "";
  if (await isRegularFile(deckCssPath)) {
    deckCss = await fs.readFile(deckCssPath, "utf8");
    for (const assetRef of extractLocalAssetRefs(deckCss)) {
      await validateAssetRef("theme.css", assetRef);
    }
  }
  warnings.push(...lintDeckDesign(designSlides, deckCss));

  const commentsPath = path.join(deckDir, "comments.json");
  if (await pathExists(commentsPath)) {
    try {
      const raw = await fs.readFile(commentsPath, "utf8");
      const parsed = z.array(InlineCommentSchema).safeParse(JSON.parse(raw));
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          errors.push(`comments.json [${issue.path.join(".") || "root"}]: ${issue.message}`);
        }
      }
    } catch (err) {
      errors.push(`Failed to parse comments.json: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return {
    ok: errors.length === 0,
    slug,
    slideCount: manifest.slides.length,
    errors,
    warnings,
    slideWordCounts,
  };
}

export async function exportStandaloneHtml(
  options: ExportHtmlOptions,
): Promise<{ html: string; outPath?: string; slideCount: number; assetCount: number }> {
  const slug = SlugSchema.parse(options.slug);
  const rootDataDir = path.resolve(options.dataDir);
  const deckDir = path.join(rootDataDir, "decks", slug);

  const manifest = await readDeckManifest(deckDir);
  const themeCssPath = path.join(rootDataDir, "themes", manifest.theme, "theme.css");
  const deckCssPath = path.join(deckDir, "theme.css");

  const themeCss = (await isRegularFile(themeCssPath)) ? await fs.readFile(themeCssPath, "utf8") : "";
  const deckCss = (await isRegularFile(deckCssPath)) ? await fs.readFile(deckCssPath, "utf8") : "";

  const slides: SlideWithHtml[] = [];
  for (const slide of manifest.slides) {
    const slidePath = path.join(deckDir, "slides", slide.file);
    const html = await fs.readFile(slidePath, "utf8");
    slides.push({ ...slide, html });
  }

  const assetsDir = path.join(deckDir, "assets");
  const assetFiles = await collectFilesRelative(assetsDir);
  const assetDataUris: Record<string, string> = {};
  for (const relPath of assetFiles) {
    const buf = await fs.readFile(path.join(assetsDir, relPath));
    const mime = mimeTypeForFilename(relPath);
    assetDataUris[relPath] = `data:${mime};base64,${buf.toString("base64")}`;
  }

  const exportedSlides = options.variant === "share" ? shareVariantSlides(slides) : slides;
  const html = buildStandaloneHtmlDocument({
    manifest,
    themeCss,
    deckCss,
    slides: exportedSlides,
    assetDataUris,
  });

  if (options.outPath && options.outPath !== "-") {
    const resolvedOut = path.resolve(options.outPath);
    await fs.mkdir(path.dirname(resolvedOut), { recursive: true });
    await fs.writeFile(resolvedOut, html, "utf8");
    return {
      html,
      outPath: resolvedOut,
      slideCount: exportedSlides.length,
      assetCount: assetFiles.length,
    };
  }

  return {
    html,
    outPath: options.outPath,
    slideCount: exportedSlides.length,
    assetCount: assetFiles.length,
  };
}

export async function getDeckCommentsMarkdown(slugInput: string, dataDir: string): Promise<string> {
  const slug = SlugSchema.parse(slugInput);
  const deckDir = path.join(path.resolve(dataDir), "decks", slug);
  const manifest = await readDeckManifest(deckDir);
  const comments = await readDeckComments(deckDir);
  return formatCommentsAsMarkdown(manifest.slug, comments, manifest.slides);
}

export async function pushDeck(
  options: RemoteSyncOptions,
): Promise<{ status: number; slideCount: number; assetCount: number }> {
  const slug = SlugSchema.parse(options.slug);
  const deckDir = path.join(path.resolve(options.dataDir), "decks", slug);
  const manifest = await readDeckManifest(deckDir);
  const deckCssPath = path.join(deckDir, "theme.css");
  const deckCss = (await isRegularFile(deckCssPath)) ? await fs.readFile(deckCssPath, "utf8") : "";
  const comments = await readDeckComments(deckDir);

  const slides: Record<string, string> = {};
  for (const slide of manifest.slides) {
    const slidePath = path.join(deckDir, "slides", slide.file);
    slides[slide.file] = await fs.readFile(slidePath, "utf8");
  }

  const assetsDir = path.join(deckDir, "assets");
  const assetFiles = await collectFilesRelative(assetsDir);
  const assets: Record<string, string> = {};
  for (const relPath of assetFiles) {
    const buf = await fs.readFile(path.join(assetsDir, relPath));
    assets[relPath] = buf.toString("base64");
  }

  const bundle = SyncBundleSchema.parse({
    manifest,
    deckCss,
    slides,
    comments,
    assets,
  });

  const remoteBase = options.remote.replace(/\/+$/, "");
  const url = `${remoteBase}/api/decks/${encodeURIComponent(slug)}/sync/import`;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const fetchFn = options.fetchImpl ?? fetch;
  const response = await fetchFn(url, {
    method: "POST",
    headers,
    body: JSON.stringify(bundle),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Push failed (${response.status} ${response.statusText}): ${body}`);
  }

  return {
    status: response.status,
    slideCount: Object.keys(slides).length,
    assetCount: Object.keys(assets).length,
  };
}

export async function pullDeck(
  options: RemoteSyncOptions,
): Promise<{ deckDir: string; manifest: DeckManifest; slideCount: number; assetCount: number }> {
  const slug = SlugSchema.parse(options.slug);
  const remoteBase = options.remote.replace(/\/+$/, "");
  const url = `${remoteBase}/api/decks/${encodeURIComponent(slug)}/sync/bundle`;
  const headers: Record<string, string> = {};
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const fetchFn = options.fetchImpl ?? fetch;
  const response = await fetchFn(url, {
    method: "GET",
    headers,
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Pull failed (${response.status} ${response.statusText}): ${body}`);
  }

  const json = await response.json();
  const bundle = SyncBundleSchema.parse(json);

  const deckDir = path.join(path.resolve(options.dataDir), "decks", slug);
  const slidesDir = path.join(deckDir, "slides");
  const assetsDir = path.join(deckDir, "assets");
  await fs.mkdir(slidesDir, { recursive: true });
  await fs.mkdir(assetsDir, { recursive: true });

  // Remove stale slide HTML files not present in remote bundle
  const existingSlideEntries = await fs.readdir(slidesDir, { withFileTypes: true });
  for (const entry of existingSlideEntries) {
    if (entry.isFile() && entry.name.endsWith(".html") && !(entry.name in bundle.slides)) {
      await fs.unlink(path.join(slidesDir, entry.name));
    }
  }

  for (const [filename, html] of Object.entries(bundle.slides)) {
    const safeFilename = SlideFilenameSchema.parse(filename);
    await fs.writeFile(path.join(slidesDir, safeFilename), html, "utf8");
  }

  for (const [relPath, b64] of Object.entries(bundle.assets)) {
    if (!isSafeRelativeAssetPath(relPath)) {
      throw new Error(`Unsafe asset filename in remote bundle: "${relPath}"`);
    }
    const targetPath = path.join(assetsDir, ...relPath.split("/"));
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, Buffer.from(b64, "base64"));
  }

  await Promise.all([
    fs.writeFile(path.join(deckDir, "deck.json"), `${JSON.stringify(bundle.manifest, null, 2)}\n`, "utf8"),
    fs.writeFile(path.join(deckDir, "theme.css"), bundle.deckCss, "utf8"),
    fs.writeFile(path.join(deckDir, "comments.json"), `${JSON.stringify(bundle.comments, null, 2)}\n`, "utf8"),
  ]);

  return {
    deckDir,
    manifest: bundle.manifest,
    slideCount: Object.keys(bundle.slides).length,
    assetCount: Object.keys(bundle.assets).length,
  };
}
