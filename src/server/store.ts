import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  AssetFilenameSchema,
  type CollaboratorRecord,
  CollaboratorRecordSchema,
  type CollaboratorRole,
  CollaboratorRoleSchema,
  type DeckBrand,
  type DeckManifest,
  DeckManifestSchema,
  type DeckSummary,
  DeckTagsSchema,
  type DeckVisibility,
  DeckVisibilitySchema,
  type FullDeckPayload,
  type InlineComment,
  InlineCommentSchema,
  type InviteLocale,
  InviteLocaleSchema,
  type PublicCollaborator,
  PublicCollaboratorSchema,
  type SlideEntry,
  SlideEntrySchema,
  SlideFilenameSchema,
  SlideIdSchema,
  type SlideWithHtml,
  SlugSchema,
  type SyncBundle,
  SyncBundleSchema,
  type ThemeManifest,
  ThemeManifestSchema,
  ThemeNameSchema,
} from "../shared/schema.js";
import { escapeHtml, mimeTypeForFilename, normalizeTags, slugify } from "../shared/utils.js";

export class StoreError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = "StoreError";
    this.statusCode = statusCode;
  }
}

export class SlideConflictError extends StoreError {
  readonly serverSlide: SlideWithHtml;

  constructor(serverSlide: SlideWithHtml) {
    super(409, `Slide "${serverSlide.id}" was updated by another collaborator`);
    this.name = "SlideConflictError";
    this.serverSlide = serverSlide;
  }
}

export function computeSlideRevision(
  entry: Pick<SlideEntry, "title" | "section" | "notes" | "demoUrl" | "demoLabel" | "hidden">,
  html: string,
): string {
  const payload = JSON.stringify({
    title: entry.title,
    section: entry.section ?? "",
    notes: entry.notes ?? "",
    demoUrl: entry.demoUrl ?? "",
    demoLabel: entry.demoLabel ?? "",
    hidden: Boolean(entry.hidden),
    html,
  });
  return crypto.createHash("sha256").update(payload, "utf8").digest("hex").slice(0, 12);
}

const COLLAB_COLORS = [
  "#c026d3",
  "#059669",
  "#d97706",
  "#7c3aed",
  "#db2777",
  "#0891b2",
  "#ea580c",
  "#4f46e5",
];

function hashInviteToken(token: string): string {
  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

function toPublicCollaborator(rec: CollaboratorRecord): PublicCollaborator {
  return PublicCollaboratorSchema.parse({
    id: rec.id,
    email: rec.email,
    name: rec.name,
    role: rec.role,
    color: rec.color,
    invitedBy: rec.invitedBy,
    locale: rec.locale,
    message: rec.message,
    createdAt: rec.createdAt,
    expiresAt: rec.expiresAt,
    acceptedAt: rec.acceptedAt,
    lastSeenAt: rec.lastSeenAt,
    revokedAt: rec.revokedAt,
  });
}

function defaultNameFromEmail(email: string): string {
  const local = email.split("@")[0] || "Collaborator";
  return local
    .replace(/[._-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim()
    .slice(0, 60) || "Collaborator";
}

export interface CreateDeckInput {
  slug: string;
  title: string;
  subtitle?: string;
  author?: string;
  theme?: string;
  visibility?: DeckVisibility;
  brand?: Partial<DeckBrand>;
  demoBaseUrl?: string;
  tokens?: Record<string, string>;
  tags?: string[];
  starterSlides?: boolean;
}

export interface UpdateDeckPatch {
  title?: string;
  subtitle?: string;
  author?: string;
  theme?: string;
  visibility?: DeckVisibility;
  shareToken?: string;
  regenerateShareToken?: boolean;
  brand?: Partial<DeckBrand>;
  sections?: Record<string, string>;
  demoBaseUrl?: string;
  tokens?: Record<string, string>;
  tags?: string[];
}

export interface CreateSlideInput {
  id?: string;
  file?: string;
  title: string;
  html?: string;
  section?: string;
  notes?: string;
  demoUrl?: string;
  demoLabel?: string;
  hidden?: boolean;
  insertAt?: number;
  insertAfterId?: string;
}

export interface UpsertSlidePatch {
  file?: string;
  title?: string;
  html?: string;
  section?: string;
  notes?: string;
  demoUrl?: string;
  demoLabel?: string;
  hidden?: boolean;
  baseRevision?: string;
}

export interface CreateCollaboratorInviteInput {
  email: string;
  name?: string;
  role?: CollaboratorRole;
  invitedBy?: string;
  locale?: InviteLocale;
  message?: string;
  expiresInDays?: number;
}

export interface AddCommentInput {
  slideId: string;
  body: string;
  selector?: string;
  textSnippet?: string;
  computedStyles?: Record<string, string>;
  xPct?: number;
  yPct?: number;
  author?: string;
}

export interface UpdateCommentPatch {
  status?: "open" | "resolved";
  body?: string;
}

export interface SavedAssetInfo {
  filename: string;
  size: number;
  mimeType: string;
}

/**
 * Resolves path segments inside `baseDir` and throws a 400 StoreError if any
 * traversal or null-byte injection attempts to escape `baseDir`.
 */
export function safeResolve(baseDir: string, ...segments: string[]): string {
  for (const seg of segments) {
    if (seg.includes("\0")) {
      throw new StoreError(400, "Invalid path segment");
    }
  }
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, ...segments);
  const baseWithSep = resolvedBase.endsWith(path.sep) ? resolvedBase : `${resolvedBase}${path.sep}`;

  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(baseWithSep)) {
    throw new StoreError(400, "Path traversal rejected");
  }
  return resolvedTarget;
}

function parseOrThrow<T>(schema: z.ZodType<T>, data: unknown, label: string): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    const details = result.error.issues.map((i) => i.message).join("; ");
    throw new StoreError(400, `Invalid ${label}: ${details}`);
  }
  return result.data;
}

function generateShareToken(): string {
  return crypto.randomBytes(12).toString("hex");
}

function nextIsoTimestamp(previous?: string): string {
  const now = Date.now();
  if (!previous) return new Date(now).toISOString();
  const prevMs = Date.parse(previous);
  if (Number.isFinite(prevMs) && now <= prevMs) {
    return new Date(prevMs + 1).toISOString();
  }
  return new Date(now).toISOString();
}

function isEnoent(err: unknown): boolean {
  return Boolean(err && typeof err === "object" && "code" in err && err.code === "ENOENT");
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

async function hasSubdirectories(dir: string): Promise<boolean> {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries.some((entry) => entry.isDirectory() && !entry.name.startsWith("."));
  } catch {
    return false;
  }
}

async function writeAtomicFile(filePath: string, data: string | Uint8Array): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tempPath = path.join(dir, `.tmp-${crypto.randomUUID()}`);
  await fs.writeFile(tempPath, data);
  await fs.rename(tempPath, filePath);
}

function buildStarterSlideHtml(kind: "title" | "content", title: string, subtitle: string): string {
  if (kind === "title") {
    return `<div class="content fill">
  <p class="kicker">DECKMASTER</p>
  <h1 class="h1">${escapeHtml(title)}</h1>
  ${subtitle ? `<p class="sub">${escapeHtml(subtitle)}</p>` : `<p class="sub">Edit this slide or let AI build out your deck.</p>`}
</div>
`;
  }
  return `<div class="content">
  <p class="kicker">OVERVIEW</p>
  <h2 class="h2">Key Takeaways</h2>
  <div class="grid-2" style="margin-top: 40px;">
    <div class="card">
      <div class="h2" style="font-size: 32px;">Point One</div>
      <p class="lead muted" style="margin-top: 14px;">Replace with your opening argument or supporting data.</p>
    </div>
    <div class="card">
      <div class="h2" style="font-size: 32px;">Point Two</div>
      <p class="lead muted" style="margin-top: 14px;">Use DeckMaster studio or MCP tools to refine layout and assets.</p>
    </div>
  </div>
</div>
`;
}

const MAX_THEME_CSS_BYTES = 2 * 1024 * 1024;

/**
 * File-backed storage engine for DeckMaster themes, decks, slides, comments,
 * and binary assets.
 */
export class DeckStore {
  readonly dataDir: string;
  readonly seedDir?: string;
  private readonly themesDir: string;
  private readonly decksDir: string;
  private readonly deckLocks = new Map<string, Promise<void>>();
  private seedPromise: Promise<void> | null = null;

  constructor(dataDir: string, seedDir?: string) {
    this.dataDir = path.resolve(dataDir);
    this.seedDir = seedDir ? path.resolve(seedDir) : undefined;
    this.themesDir = safeResolve(this.dataDir, "themes");
    this.decksDir = safeResolve(this.dataDir, "decks");
  }

  private async withDeckLock<T>(slug: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.deckLocks.get(slug) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = prev.then(() => current);
    this.deckLocks.set(slug, chained);

    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.deckLocks.get(slug) === chained) {
        this.deckLocks.delete(slug);
      }
    }
  }

  /**
   * Ensures `dataDir/themes` and `dataDir/decks` exist, seeding from `seedDir`
   * when `seedDir` differs from `dataDir` and the target directory is missing
   * or has no subdirectories.
   */
  async ensureSeeded(): Promise<void> {
    if (this.seedPromise) {
      return this.seedPromise;
    }
    this.seedPromise = (async () => {
      await fs.mkdir(this.themesDir, { recursive: true });
      await fs.mkdir(this.decksDir, { recursive: true });

      if (!this.seedDir || this.seedDir === this.dataDir) {
        return;
      }

      const seedThemesDir = safeResolve(this.seedDir, "themes");
      if (!(await hasSubdirectories(this.themesDir)) && (await pathExists(seedThemesDir))) {
        await fs.cp(seedThemesDir, this.themesDir, { recursive: true, force: false });
      }

      const seedDecksDir = safeResolve(this.seedDir, "decks");
      if (!(await hasSubdirectories(this.decksDir)) && (await pathExists(seedDecksDir))) {
        await fs.cp(seedDecksDir, this.decksDir, { recursive: true, force: false });
      }
    })();

    try {
      await this.seedPromise;
    } catch (err) {
      this.seedPromise = null;
      throw err;
    }
  }

  async listThemes(): Promise<ThemeManifest[]> {
    if (!(await pathExists(this.themesDir))) {
      return [];
    }
    const entries = await fs.readdir(this.themesDir, { withFileTypes: true });
    const themes: ThemeManifest[] = [];

    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      if (!ThemeNameSchema.safeParse(entry.name).success) continue;
      const manifestPath = safeResolve(this.themesDir, entry.name, "theme.json");
      try {
        const raw = await fs.readFile(manifestPath, "utf8");
        const parsed = ThemeManifestSchema.safeParse(JSON.parse(raw));
        if (parsed.success) {
          themes.push(parsed.data);
        }
      } catch (err) {
        if (!isEnoent(err)) {
          throw err;
        }
      }
    }

    themes.sort((a, b) => a.name.localeCompare(b.name));
    return themes;
  }

  async getTheme(name: string): Promise<{ manifest: ThemeManifest; css: string } | null> {
    const validName = parseOrThrow(ThemeNameSchema, name, "theme name");
    const themeDir = safeResolve(this.themesDir, validName);
    const manifestPath = safeResolve(themeDir, "theme.json");

    let rawManifest: string;
    try {
      rawManifest = await fs.readFile(manifestPath, "utf8");
    } catch (err) {
      if (isEnoent(err)) return null;
      throw err;
    }

    const manifest = parseOrThrow(ThemeManifestSchema, JSON.parse(rawManifest), "theme manifest");
    const cssPath = safeResolve(themeDir, "theme.css");
    let css = "";
    try {
      css = await fs.readFile(cssPath, "utf8");
    } catch (err) {
      if (!isEnoent(err)) throw err;
    }

    return { manifest, css };
  }

  /** Creates or replaces a theme's manifest and CSS. */
  async saveTheme(
    input: unknown,
    css: string,
  ): Promise<{ manifest: ThemeManifest; css: string; created: boolean }> {
    const manifest = parseOrThrow(ThemeManifestSchema, input, "theme manifest");
    if (Buffer.byteLength(css, "utf8") > MAX_THEME_CSS_BYTES) {
      throw new StoreError(413, "Theme CSS exceeds 2MB size limit");
    }
    return this.withDeckLock(`theme:${manifest.name}`, async () => {
      const themeDir = safeResolve(this.themesDir, manifest.name);
      const created = !(await pathExists(safeResolve(themeDir, "theme.json")));
      await fs.mkdir(themeDir, { recursive: true });
      await writeAtomicFile(safeResolve(themeDir, "theme.css"), css);
      await writeAtomicFile(
        safeResolve(themeDir, "theme.json"),
        JSON.stringify(manifest, null, 2) + "\n",
      );
      return { manifest, css, created };
    });
  }

  /** Deletes a theme; refuses while any deck still uses it. */
  async deleteTheme(name: string): Promise<boolean> {
    const validName = parseOrThrow(ThemeNameSchema, name, "theme name");
    const users = (await this.listDecks()).filter((d) => d.theme === validName).map((d) => d.slug);
    if (users.length > 0) {
      throw new StoreError(409, `Theme "${validName}" is still used by: ${users.join(", ")}`);
    }
    return this.withDeckLock(`theme:${validName}`, async () => {
      const themeDir = safeResolve(this.themesDir, validName);
      if (!(await pathExists(safeResolve(themeDir, "theme.json")))) return false;
      await fs.rm(themeDir, { recursive: true, force: true });
      return true;
    });
  }

  private async readCommentsUnsafe(slug: string): Promise<InlineComment[]> {
    const commentsPath = safeResolve(this.decksDir, slug, "comments.json");
    try {
      const raw = await fs.readFile(commentsPath, "utf8");
      const parsed = JSON.parse(raw);
      return parseOrThrow(InlineCommentSchema.array(), parsed, "comments");
    } catch (err) {
      if (isEnoent(err)) return [];
      throw err;
    }
  }

  private async readCollaboratorsUnsafe(slug: string): Promise<CollaboratorRecord[]> {
    const collabPath = safeResolve(this.decksDir, slug, "collaborators.json");
    try {
      const raw = await fs.readFile(collabPath, "utf8");
      const parsed = JSON.parse(raw);
      return parseOrThrow(CollaboratorRecordSchema.array(), parsed, "collaborators");
    } catch (err) {
      if (isEnoent(err)) return [];
      throw err;
    }
  }

  private async writeCollaboratorsUnsafe(slug: string, records: CollaboratorRecord[]): Promise<void> {
    await writeAtomicFile(
      safeResolve(this.decksDir, slug, "collaborators.json"),
      JSON.stringify(records, null, 2) + "\n",
    );
  }

  private async readDeckCssUnsafe(slug: string): Promise<string> {
    const cssPath = safeResolve(this.decksDir, slug, "theme.css");
    try {
      return await fs.readFile(cssPath, "utf8");
    } catch (err) {
      if (isEnoent(err)) return "";
      throw err;
    }
  }

  private async readSlideHtmlUnsafe(slug: string, file: string): Promise<string> {
    const validFile = parseOrThrow(SlideFilenameSchema, file, "slide filename");
    const slidePath = safeResolve(this.decksDir, slug, "slides", validFile);
    try {
      return await fs.readFile(slidePath, "utf8");
    } catch (err) {
      if (isEnoent(err)) return "";
      throw err;
    }
  }

  async getDeckManifest(slug: string): Promise<DeckManifest | null> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");
    const deckJsonPath = safeResolve(this.decksDir, validSlug, "deck.json");
    try {
      const raw = await fs.readFile(deckJsonPath, "utf8");
      return parseOrThrow(DeckManifestSchema, JSON.parse(raw), "deck manifest");
    } catch (err) {
      if (isEnoent(err)) return null;
      throw err;
    }
  }

  async listDecks(): Promise<DeckSummary[]> {
    if (!(await pathExists(this.decksDir))) {
      return [];
    }
    const entries = await fs.readdir(this.decksDir, { withFileTypes: true });
    const summaries: DeckSummary[] = [];

    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      if (!SlugSchema.safeParse(entry.name).success) continue;

      const manifest = await this.getDeckManifest(entry.name);
      if (!manifest) continue;

      const [comments, theme, deckCss] = await Promise.all([
        this.readCommentsUnsafe(manifest.slug),
        this.getTheme(manifest.theme),
        this.readDeckCssUnsafe(manifest.slug),
      ]);

      const firstVisibleSlide = manifest.slides.find((s) => !s.hidden);
      const firstSlideHtml = firstVisibleSlide
        ? await this.readSlideHtmlUnsafe(manifest.slug, firstVisibleSlide.file)
        : undefined;

      summaries.push({
        slug: manifest.slug,
        title: manifest.title,
        subtitle: manifest.subtitle,
        author: manifest.author,
        theme: manifest.theme,
        visibility: manifest.visibility,
        tags: manifest.tags,
        shareToken: manifest.shareToken,
        brand: manifest.brand,
        slideCount: manifest.slides.length,
        openCommentCount: comments.filter((c) => c.status === "open").length,
        firstSlideHtml,
        themeCss: theme?.css ?? "",
        deckCss,
        tokens: manifest.tokens,
        createdAt: manifest.createdAt,
        updatedAt: manifest.updatedAt,
      });
    }

    summaries.sort((a, b) => {
      const diff = Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
      return Number.isFinite(diff) && diff !== 0
        ? diff
        : b.updatedAt.localeCompare(a.updatedAt);
    });
    return summaries;
  }

  async getFullDeck(slug: string): Promise<FullDeckPayload | null> {
    const manifest = await this.getDeckManifest(slug);
    if (!manifest) return null;

    const [theme, deckCss, comments, slides] = await Promise.all([
      this.getTheme(manifest.theme),
      this.readDeckCssUnsafe(manifest.slug),
      this.readCommentsUnsafe(manifest.slug),
      Promise.all(
        manifest.slides.map(async (slide): Promise<SlideWithHtml> => {
          const html = await this.readSlideHtmlUnsafe(manifest.slug, slide.file);
          return {
            ...slide,
            html,
            revision: computeSlideRevision(slide, html),
          };
        }),
      ),
    ]);

    return {
      manifest,
      themeManifest: theme?.manifest,
      themeCss: theme?.css ?? "",
      deckCss,
      slides,
      comments,
    };
  }

  async createDeck(input: CreateDeckInput): Promise<FullDeckPayload> {
    const slug = parseOrThrow(SlugSchema, input.slug, "slug");
    const theme = parseOrThrow(ThemeNameSchema, input.theme ?? "midnight-navy", "theme");
    const visibility = parseOrThrow(
      DeckVisibilitySchema,
      input.visibility ?? "private",
      "visibility",
    );
    const title = parseOrThrow(z.string().trim().min(1).max(200), input.title, "title");
    const subtitle = parseOrThrow(z.string().max(500), input.subtitle ?? "", "subtitle");
    const author = parseOrThrow(z.string().max(120), input.author ?? "", "author");
    const tags = parseOrThrow(DeckTagsSchema, normalizeTags(input.tags ?? []), "tags");

    return this.withDeckLock(slug, async () => {
      const deckDir = safeResolve(this.decksDir, slug);
      if (await pathExists(deckDir)) {
        throw new StoreError(409, `Deck "${slug}" already exists`);
      }

      const slidesDir = safeResolve(deckDir, "slides");
      const assetsDir = safeResolve(deckDir, "assets");
      await fs.mkdir(slidesDir, { recursive: true });
      await fs.mkdir(assetsDir, { recursive: true });

      const now = new Date().toISOString();
      const slides: SlideEntry[] = [];

      if (input.starterSlides !== false) {
        const titleEntry: SlideEntry = {
          id: "01-title",
          file: "01-title.html",
          title,
          notes: "",
          hidden: false,
        };
        const contentEntry: SlideEntry = {
          id: "02-content",
          file: "02-content.html",
          title: "Overview",
          notes: "",
          hidden: false,
        };
        await writeAtomicFile(
          safeResolve(slidesDir, titleEntry.file),
          buildStarterSlideHtml("title", title, subtitle),
        );
        await writeAtomicFile(
          safeResolve(slidesDir, contentEntry.file),
          buildStarterSlideHtml("content", title, subtitle),
        );
        slides.push(titleEntry, contentEntry);
      }

      const manifest = parseOrThrow(
        DeckManifestSchema,
        {
          schemaVersion: 1,
          slug,
          title,
          subtitle,
          author,
          theme,
          visibility,
          shareToken: visibility === "unlisted" ? generateShareToken() : undefined,
          tags,
          brand: input.brand ? { name: "DeckMaster", sublabel: "", ...input.brand } : undefined,
          demoBaseUrl: input.demoBaseUrl ?? "",
          tokens: input.tokens ?? {},
          slides,
          createdAt: now,
          updatedAt: now,
        },
        "deck manifest",
      );

      await writeAtomicFile(safeResolve(deckDir, "deck.json"), JSON.stringify(manifest, null, 2) + "\n");
      await writeAtomicFile(safeResolve(deckDir, "comments.json"), "[]\n");

      const full = await this.getFullDeck(slug);
      if (!full) {
        throw new StoreError(500, "Failed to load newly created deck");
      }
      return full;
    });
  }

  async updateDeckManifest(
    slug: string,
    patch: UpdateDeckPatch,
    deckCss?: string,
  ): Promise<FullDeckPayload | null> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");

    return this.withDeckLock(validSlug, async () => {
      const existing = await this.getDeckManifest(validSlug);
      if (!existing) return null;

      let nextShareToken = existing.shareToken;
      if (patch.regenerateShareToken === true) {
        nextShareToken = generateShareToken();
      } else if (patch.shareToken !== undefined) {
        nextShareToken = patch.shareToken ? patch.shareToken : undefined;
      }

      const nextVisibility = patch.visibility ?? existing.visibility;
      if (nextVisibility === "unlisted" && !nextShareToken) {
        nextShareToken = generateShareToken();
      }

      // Tagging only reorganizes the deck list. It should not make a deck look
      // freshly edited, so a tags-only patch keeps the old timestamp.
      const tagsOnly =
        patch.tags !== undefined &&
        deckCss === undefined &&
        Object.entries(patch).every(([key, value]) => key === "tags" || value === undefined);

      const candidate = {
        ...existing,
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.subtitle !== undefined ? { subtitle: patch.subtitle } : {}),
        ...(patch.author !== undefined ? { author: patch.author } : {}),
        ...(patch.theme !== undefined ? { theme: patch.theme } : {}),
        visibility: nextVisibility,
        shareToken: nextShareToken,
        ...(patch.brand !== undefined ? { brand: { ...existing.brand, ...patch.brand } } : {}),
        ...(patch.sections !== undefined ? { sections: patch.sections } : {}),
        ...(patch.demoBaseUrl !== undefined ? { demoBaseUrl: patch.demoBaseUrl } : {}),
        ...(patch.tokens !== undefined ? { tokens: patch.tokens } : {}),
        ...(patch.tags !== undefined ? { tags: normalizeTags(patch.tags) } : {}),
        updatedAt: tagsOnly ? existing.updatedAt : nextIsoTimestamp(existing.updatedAt),
      };

      const validated = parseOrThrow(DeckManifestSchema, candidate, "deck manifest");
      const deckDir = safeResolve(this.decksDir, validSlug);
      await writeAtomicFile(
        safeResolve(deckDir, "deck.json"),
        JSON.stringify(validated, null, 2) + "\n",
      );

      if (deckCss !== undefined) {
        await writeAtomicFile(safeResolve(deckDir, "theme.css"), deckCss);
      }

      return this.getFullDeck(validSlug);
    });
  }

  async deleteDeck(slug: string): Promise<boolean> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");
    return this.withDeckLock(validSlug, async () => {
      const deckDir = safeResolve(this.decksDir, validSlug);
      if (!(await pathExists(deckDir))) {
        return false;
      }
      await fs.rm(deckDir, { recursive: true, force: true });
      return true;
    });
  }

  /**
   * Copies a deck (slides, CSS, assets) to a new slug, e.g. to start from a
   * template. The copy starts private, without share token and comments.
   */
  async duplicateDeck(
    sourceSlug: string,
    input: { slug: string; title?: string; subtitle?: string },
  ): Promise<FullDeckPayload | null> {
    const source = parseOrThrow(SlugSchema, sourceSlug, "slug");
    const target = parseOrThrow(SlugSchema, input.slug, "slug");
    if (source === target) {
      throw new StoreError(400, "Target slug must differ from the source deck");
    }

    return this.withDeckLock(target, async () => {
      const manifest = await this.getDeckManifest(source);
      if (!manifest) return null;

      const targetDir = safeResolve(this.decksDir, target);
      if (await pathExists(targetDir)) {
        throw new StoreError(409, `Deck "${target}" already exists`);
      }

      await fs.cp(safeResolve(this.decksDir, source), targetDir, {
        recursive: true,
        errorOnExist: true,
        force: false,
      });
      try {
        const now = new Date().toISOString();
        const next = parseOrThrow(
          DeckManifestSchema,
          {
            ...manifest,
            slug: target,
            title: input.title ?? manifest.title,
            subtitle: input.subtitle ?? manifest.subtitle,
            visibility: "private",
            shareToken: undefined,
            createdAt: now,
            updatedAt: now,
          },
          "deck manifest",
        );
        await writeAtomicFile(safeResolve(targetDir, "comments.json"), "[]\n");
        await writeAtomicFile(safeResolve(targetDir, "deck.json"), JSON.stringify(next, null, 2) + "\n");
      } catch (err) {
        await fs.rm(targetDir, { recursive: true, force: true });
        throw err;
      }
      return this.getFullDeck(target);
    });
  }

  async getSlide(slug: string, slideId: string): Promise<SlideWithHtml | null> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");
    const validSlideId = parseOrThrow(SlideIdSchema, slideId, "slide ID");
    const manifest = await this.getDeckManifest(validSlug);
    if (!manifest) return null;

    const entry = manifest.slides.find((s) => s.id === validSlideId);
    if (!entry) return null;

    const html = await this.readSlideHtmlUnsafe(validSlug, entry.file);
    return { ...entry, html, revision: computeSlideRevision(entry, html) };
  }

  async createSlide(slug: string, input: CreateSlideInput): Promise<SlideWithHtml | null> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");
    const title = parseOrThrow(z.string().trim().min(1).max(200), input.title, "slide title");

    return this.withDeckLock(validSlug, async () => {
      const manifest = await this.getDeckManifest(validSlug);
      if (!manifest) return null;

      let id = input.id;
      if (!id) {
        const prefix = String(manifest.slides.length + 1).padStart(2, "0");
        const baseId = `${prefix}-${slugify(title)}`.slice(0, 80);
        id = baseId;
        let suffix = 2;
        while (manifest.slides.some((s) => s.id === id)) {
          id = `${baseId.slice(0, 74)}-${suffix++}`;
        }
      }
      const validId = parseOrThrow(SlideIdSchema, id, "slide ID");

      if (manifest.slides.some((s) => s.id === validId)) {
        throw new StoreError(409, `Slide "${validId}" already exists`);
      }

      const file = parseOrThrow(
        SlideFilenameSchema,
        input.file ?? `${validId}.html`,
        "slide filename",
      );
      if (manifest.slides.some((s) => s.file === file)) {
        throw new StoreError(409, `Slide file "${file}" is already referenced`);
      }

      const entry = parseOrThrow(
        SlideEntrySchema,
        {
          id: validId,
          file,
          title,
          section: input.section || undefined,
          notes: input.notes ?? "",
          demoUrl: input.demoUrl || undefined,
          demoLabel: input.demoLabel || undefined,
          hidden: input.hidden ?? false,
        },
        "slide entry",
      );

      const html =
        input.html ??
        `<div class="content">\n  <h2 class="h2">${escapeHtml(entry.title)}</h2>\n</div>\n`;

      const slidesDir = safeResolve(this.decksDir, validSlug, "slides");
      await writeAtomicFile(safeResolve(slidesDir, entry.file), html);

      const nextSlides = [...manifest.slides];
      if (input.insertAfterId) {
        const afterIdx = nextSlides.findIndex((s) => s.id === input.insertAfterId);
        if (afterIdx !== -1) {
          nextSlides.splice(afterIdx + 1, 0, entry);
        } else {
          nextSlides.push(entry);
        }
      } else if (
        typeof input.insertAt === "number" &&
        Number.isInteger(input.insertAt) &&
        input.insertAt >= 0 &&
        input.insertAt <= nextSlides.length
      ) {
        nextSlides.splice(input.insertAt, 0, entry);
      } else {
        nextSlides.push(entry);
      }

      const nextManifest = parseOrThrow(
        DeckManifestSchema,
        {
          ...manifest,
          slides: nextSlides,
          updatedAt: nextIsoTimestamp(manifest.updatedAt),
        },
        "deck manifest",
      );

      await writeAtomicFile(
        safeResolve(this.decksDir, validSlug, "deck.json"),
        JSON.stringify(nextManifest, null, 2) + "\n",
      );

      return { ...entry, html, revision: computeSlideRevision(entry, html) };
    });
  }

  async upsertSlide(
    slug: string,
    slideId: string,
    patch: UpsertSlidePatch,
  ): Promise<SlideWithHtml | null> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");
    const validSlideId = parseOrThrow(SlideIdSchema, slideId, "slide ID");

    return this.withDeckLock(validSlug, async () => {
      const manifest = await this.getDeckManifest(validSlug);
      if (!manifest) return null;

      const idx = manifest.slides.findIndex((s) => s.id === validSlideId);
      const slidesDir = safeResolve(this.decksDir, validSlug, "slides");

      if (idx === -1) {
        const file = parseOrThrow(
          SlideFilenameSchema,
          patch.file ?? `${validSlideId}.html`,
          "slide filename",
        );
        if (manifest.slides.some((s) => s.file === file)) {
          throw new StoreError(409, `Slide file "${file}" is already referenced`);
        }

        const title = patch.title?.trim() || validSlideId;
        const entry = parseOrThrow(
          SlideEntrySchema,
          {
            id: validSlideId,
            file,
            title,
            section: patch.section || undefined,
            notes: patch.notes ?? "",
            demoUrl: patch.demoUrl || undefined,
            demoLabel: patch.demoLabel || undefined,
            hidden: patch.hidden ?? false,
          },
          "slide entry",
        );

        const html =
          patch.html ??
          `<div class="content">\n  <h2 class="h2">${escapeHtml(entry.title)}</h2>\n</div>\n`;
        await writeAtomicFile(safeResolve(slidesDir, entry.file), html);

        const nextManifest = parseOrThrow(
          DeckManifestSchema,
          {
            ...manifest,
            slides: [...manifest.slides, entry],
            updatedAt: nextIsoTimestamp(manifest.updatedAt),
          },
          "deck manifest",
        );

        await writeAtomicFile(
          safeResolve(this.decksDir, validSlug, "deck.json"),
          JSON.stringify(nextManifest, null, 2) + "\n",
        );
        return { ...entry, html, revision: computeSlideRevision(entry, html) };
      }

      const existing = manifest.slides[idx];
      const existingHtml = await this.readSlideHtmlUnsafe(validSlug, existing.file);
      const currentRevision = computeSlideRevision(existing, existingHtml);
      if (patch.baseRevision && patch.baseRevision !== currentRevision) {
        throw new SlideConflictError({
          ...existing,
          html: existingHtml,
          revision: currentRevision,
        });
      }

      const nextEntry = parseOrThrow(
        SlideEntrySchema,
        {
          ...existing,
          ...(patch.title !== undefined ? { title: patch.title } : {}),
          ...(patch.section !== undefined ? { section: patch.section || undefined } : {}),
          ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
          ...(patch.demoUrl !== undefined ? { demoUrl: patch.demoUrl || undefined } : {}),
          ...(patch.demoLabel !== undefined ? { demoLabel: patch.demoLabel || undefined } : {}),
          ...(patch.hidden !== undefined ? { hidden: patch.hidden } : {}),
        },
        "slide entry",
      );

      let html: string;
      if (patch.html !== undefined) {
        html = patch.html;
        await writeAtomicFile(safeResolve(slidesDir, nextEntry.file), html);
      } else {
        html = existingHtml;
      }

      const nextSlides = [...manifest.slides];
      nextSlides[idx] = nextEntry;

      const nextManifest = parseOrThrow(
        DeckManifestSchema,
        {
          ...manifest,
          slides: nextSlides,
          updatedAt: nextIsoTimestamp(manifest.updatedAt),
        },
        "deck manifest",
      );

      await writeAtomicFile(
        safeResolve(this.decksDir, validSlug, "deck.json"),
        JSON.stringify(nextManifest, null, 2) + "\n",
      );

      return { ...nextEntry, html, revision: computeSlideRevision(nextEntry, html) };
    });
  }

  async deleteSlide(slug: string, slideId: string): Promise<boolean> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");
    const validSlideId = parseOrThrow(SlideIdSchema, slideId, "slide ID");

    return this.withDeckLock(validSlug, async () => {
      const manifest = await this.getDeckManifest(validSlug);
      if (!manifest) return false;

      const idx = manifest.slides.findIndex((s) => s.id === validSlideId);
      if (idx === -1) return false;

      const [removed] = manifest.slides.slice(idx, idx + 1);
      const remaining = manifest.slides.filter((_, i) => i !== idx);

      const nextManifest = parseOrThrow(
        DeckManifestSchema,
        {
          ...manifest,
          slides: remaining,
          updatedAt: nextIsoTimestamp(manifest.updatedAt),
        },
        "deck manifest",
      );

      await writeAtomicFile(
        safeResolve(this.decksDir, validSlug, "deck.json"),
        JSON.stringify(nextManifest, null, 2) + "\n",
      );

      if (!remaining.some((s) => s.file === removed.file)) {
        const slidePath = safeResolve(this.decksDir, validSlug, "slides", removed.file);
        await fs.rm(slidePath, { force: true });
      }

      return true;
    });
  }

  async reorderSlides(slug: string, slideIds: string[]): Promise<DeckManifest | null> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");
    const validIds = parseOrThrow(SlideIdSchema.array(), slideIds, "slideIds");

    return this.withDeckLock(validSlug, async () => {
      const manifest = await this.getDeckManifest(validSlug);
      if (!manifest) return null;

      if (validIds.length !== manifest.slides.length) {
        throw new StoreError(400, "slideIds length must match existing slides count");
      }

      const byId = new Map(manifest.slides.map((s) => [s.id, s]));
      const seen = new Set<string>();
      const reordered: SlideEntry[] = [];

      for (const id of validIds) {
        if (seen.has(id)) {
          throw new StoreError(400, `Duplicate slide ID in reorder list: "${id}"`);
        }
        const slide = byId.get(id);
        if (!slide) {
          throw new StoreError(400, `Unknown slide ID in reorder list: "${id}"`);
        }
        seen.add(id);
        reordered.push(slide);
      }

      const nextManifest = parseOrThrow(
        DeckManifestSchema,
        {
          ...manifest,
          slides: reordered,
          updatedAt: nextIsoTimestamp(manifest.updatedAt),
        },
        "deck manifest",
      );

      await writeAtomicFile(
        safeResolve(this.decksDir, validSlug, "deck.json"),
        JSON.stringify(nextManifest, null, 2) + "\n",
      );

      return nextManifest;
    });
  }

  async listComments(slug: string): Promise<InlineComment[] | null> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");
    const manifest = await this.getDeckManifest(validSlug);
    if (!manifest) return null;
    return this.readCommentsUnsafe(validSlug);
  }

  async addComment(slug: string, input: AddCommentInput): Promise<InlineComment | null> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");

    return this.withDeckLock(validSlug, async () => {
      const manifest = await this.getDeckManifest(validSlug);
      if (!manifest) return null;

      const comment = parseOrThrow(
        InlineCommentSchema,
        {
          id: `c_${crypto.randomBytes(6).toString("hex")}`,
          slideId: input.slideId,
          selector: input.selector ?? "",
          textSnippet: input.textSnippet ?? "",
          computedStyles: input.computedStyles,
          xPct: input.xPct ?? 50,
          yPct: input.yPct ?? 50,
          author: input.author ?? "Tim",
          body: input.body,
          status: "open",
          createdAt: new Date().toISOString(),
        },
        "comment",
      );

      const comments = await this.readCommentsUnsafe(validSlug);
      comments.push(comment);
      await writeAtomicFile(
        safeResolve(this.decksDir, validSlug, "comments.json"),
        JSON.stringify(comments, null, 2) + "\n",
      );

      return comment;
    });
  }

  async updateComment(
    slug: string,
    id: string,
    patch: UpdateCommentPatch,
  ): Promise<InlineComment | null> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");

    return this.withDeckLock(validSlug, async () => {
      const manifest = await this.getDeckManifest(validSlug);
      if (!manifest) return null;

      const comments = await this.readCommentsUnsafe(validSlug);
      const idx = comments.findIndex((c) => c.id === id);
      if (idx === -1) return null;

      const existing = comments[idx];
      const nextStatus = patch.status ?? existing.status;
      const nextResolvedAt =
        nextStatus === "resolved"
          ? existing.status === "resolved" && existing.resolvedAt
            ? existing.resolvedAt
            : new Date().toISOString()
          : undefined;

      const updated = parseOrThrow(
        InlineCommentSchema,
        {
          ...existing,
          ...(patch.body !== undefined ? { body: patch.body } : {}),
          status: nextStatus,
          resolvedAt: nextResolvedAt,
        },
        "comment",
      );

      comments[idx] = updated;
      await writeAtomicFile(
        safeResolve(this.decksDir, validSlug, "comments.json"),
        JSON.stringify(comments, null, 2) + "\n",
      );

      return updated;
    });
  }

  async deleteComment(slug: string, id: string): Promise<boolean> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");

    return this.withDeckLock(validSlug, async () => {
      const manifest = await this.getDeckManifest(validSlug);
      if (!manifest) return false;

      const comments = await this.readCommentsUnsafe(validSlug);
      const remaining = comments.filter((c) => c.id !== id);
      if (remaining.length === comments.length) {
        return false;
      }

      await writeAtomicFile(
        safeResolve(this.decksDir, validSlug, "comments.json"),
        JSON.stringify(remaining, null, 2) + "\n",
      );
      return true;
    });
  }

  async saveAsset(
    slug: string,
    filename: string,
    data: Uint8Array,
  ): Promise<SavedAssetInfo | null> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");
    const validFilename = parseOrThrow(AssetFilenameSchema, filename, "asset filename");

    return this.withDeckLock(validSlug, async () => {
      const manifest = await this.getDeckManifest(validSlug);
      if (!manifest) return null;

      const assetsDir = safeResolve(this.decksDir, validSlug, "assets");
      const assetPath = safeResolve(assetsDir, validFilename);
      await writeAtomicFile(assetPath, data);

      return {
        filename: validFilename,
        size: data.byteLength,
        mimeType: mimeTypeForFilename(validFilename),
      };
    });
  }

  async readAsset(
    slug: string,
    filename: string,
  ): Promise<{ data: Uint8Array; mimeType: string } | null> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");
    const validFilename = parseOrThrow(AssetFilenameSchema, filename, "asset filename");

    const assetPath = safeResolve(this.decksDir, validSlug, "assets", validFilename);
    try {
      const data = await fs.readFile(assetPath);
      return {
        data,
        mimeType: mimeTypeForFilename(validFilename),
      };
    } catch (err) {
      if (isEnoent(err)) return null;
      throw err;
    }
  }

  async listAssets(slug: string): Promise<string[]> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");
    const assetsDir = safeResolve(this.decksDir, validSlug, "assets");
    try {
      const entries = await fs.readdir(assetsDir, { withFileTypes: true });
      return entries
        .filter((e) => e.isFile() && AssetFilenameSchema.safeParse(e.name).success)
        .map((e) => e.name)
        .sort((a, b) => a.localeCompare(b));
    } catch (err) {
      if (isEnoent(err)) return [];
      throw err;
    }
  }

  /** Lists a deck's assets with size and MIME type, or `null` if the deck does not exist. */
  async listAssetDetails(slug: string): Promise<SavedAssetInfo[] | null> {
    const manifest = await this.getDeckManifest(slug);
    if (!manifest) return null;

    const assetsDir = safeResolve(this.decksDir, manifest.slug, "assets");
    const details: SavedAssetInfo[] = [];
    for (const filename of await this.listAssets(manifest.slug)) {
      try {
        const stat = await fs.stat(safeResolve(assetsDir, filename));
        details.push({ filename, size: stat.size, mimeType: mimeTypeForFilename(filename) });
      } catch (err) {
        if (!isEnoent(err)) throw err;
      }
    }
    return details;
  }

  async deleteAsset(slug: string, filename: string): Promise<boolean> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");
    const validFilename = parseOrThrow(AssetFilenameSchema, filename, "asset filename");

    return this.withDeckLock(validSlug, async () => {
      const assetPath = safeResolve(this.decksDir, validSlug, "assets", validFilename);
      if (!(await pathExists(assetPath))) return false;
      await fs.rm(assetPath, { force: true });
      return true;
    });
  }

  async exportSyncBundle(slug: string): Promise<SyncBundle | null> {
    const full = await this.getFullDeck(slug);
    if (!full) return null;

    const slides: Record<string, string> = {};
    for (const slide of full.slides) {
      slides[slide.file] = slide.html;
    }

    const assetNames = await this.listAssets(full.manifest.slug);
    const assets: Record<string, string> = {};
    for (const filename of assetNames) {
      const asset = await this.readAsset(full.manifest.slug, filename);
      if (asset) {
        assets[filename] = Buffer.from(asset.data).toString("base64");
      }
    }

    return parseOrThrow(
      SyncBundleSchema,
      {
        manifest: full.manifest,
        deckCss: full.deckCss,
        slides,
        comments: full.comments,
        assets,
      },
      "sync bundle",
    );
  }

  async importSyncBundle(slug: string, rawBundle: unknown): Promise<FullDeckPayload> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");
    const bundle = parseOrThrow(SyncBundleSchema, rawBundle, "sync bundle");

    if (bundle.manifest.slug !== validSlug) {
      throw new StoreError(
        400,
        `Sync bundle slug "${bundle.manifest.slug}" does not match target "${validSlug}"`,
      );
    }

    const deckDir = safeResolve(this.decksDir, validSlug);
    const slidesDir = safeResolve(deckDir, "slides");
    const assetsDir = safeResolve(deckDir, "assets");

    const slideFilesToWrite = new Map<string, string>();
    for (const slide of bundle.manifest.slides) {
      const validFile = parseOrThrow(SlideFilenameSchema, slide.file, "slide filename");
      safeResolve(slidesDir, validFile);
      const html = bundle.slides[validFile] ?? bundle.slides[slide.id];
      if (typeof html !== "string") {
        throw new StoreError(400, `Missing slide HTML for "${slide.id}" (${validFile})`);
      }
      slideFilesToWrite.set(validFile, html);
    }

    for (const key of Object.keys(bundle.slides)) {
      if (key.includes("..") || key.includes("/") || key.includes("\\") || key.includes("\0")) {
        throw new StoreError(400, `Invalid slide key in sync bundle: "${key}"`);
      }
    }

    const assetFilesToWrite = new Map<string, Uint8Array>();
    for (const [filename, b64] of Object.entries(bundle.assets)) {
      const validFilename = parseOrThrow(AssetFilenameSchema, filename, "asset filename");
      safeResolve(assetsDir, validFilename);
      assetFilesToWrite.set(validFilename, Buffer.from(b64, "base64"));
    }

    return this.withDeckLock(validSlug, async () => {
      await fs.mkdir(slidesDir, { recursive: true });
      await fs.mkdir(assetsDir, { recursive: true });

      // Remove stale slides not present in the imported manifest
      const existingSlideFiles = await fs.readdir(slidesDir, { withFileTypes: true });
      for (const entry of existingSlideFiles) {
        if (entry.isFile() && !slideFilesToWrite.has(entry.name)) {
          await fs.rm(safeResolve(slidesDir, entry.name), { force: true });
        }
      }

      // Remove stale assets not present in the imported bundle
      const existingAssetFiles = await fs.readdir(assetsDir, { withFileTypes: true });
      for (const entry of existingAssetFiles) {
        if (entry.isFile() && !assetFilesToWrite.has(entry.name)) {
          await fs.rm(safeResolve(assetsDir, entry.name), { force: true });
        }
      }

      for (const [file, html] of slideFilesToWrite.entries()) {
        await writeAtomicFile(safeResolve(slidesDir, file), html);
      }

      for (const [filename, data] of assetFilesToWrite.entries()) {
        await writeAtomicFile(safeResolve(assetsDir, filename), data);
      }

      const cssPath = safeResolve(deckDir, "theme.css");
      if (bundle.deckCss) {
        await writeAtomicFile(cssPath, bundle.deckCss);
      } else {
        await fs.rm(cssPath, { force: true });
      }

      await writeAtomicFile(
        safeResolve(deckDir, "comments.json"),
        JSON.stringify(bundle.comments, null, 2) + "\n",
      );
      await writeAtomicFile(
        safeResolve(deckDir, "deck.json"),
        JSON.stringify(bundle.manifest, null, 2) + "\n",
      );

      const full = await this.getFullDeck(validSlug);
      if (!full) {
        throw new StoreError(500, "Failed to load imported deck");
      }
      return full;
    });
  }

  // ---------- Collaborators & Invites (never exported in SyncBundle) ----------

  async listCollaborators(slug: string): Promise<PublicCollaborator[] | null> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");
    const manifest = await this.getDeckManifest(validSlug);
    if (!manifest) return null;
    const records = await this.readCollaboratorsUnsafe(validSlug);
    return records
      .filter((rec) => !rec.revokedAt)
      .map(toPublicCollaborator);
  }

  async createCollaboratorInvite(
    slug: string,
    input: CreateCollaboratorInviteInput,
  ): Promise<{ collaborator: PublicCollaborator; inviteToken: string } | null> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");
    const email = parseOrThrow(z.string().trim().email().max(240), input.email, "email").toLowerCase();
    const role = parseOrThrow(CollaboratorRoleSchema, input.role ?? "editor", "role");
    const locale = parseOrThrow(InviteLocaleSchema, input.locale ?? "en", "locale");
    const message = parseOrThrow(z.string().max(1000), (input.message ?? "").trim(), "message");
    const invitedBy = parseOrThrow(z.string().trim().min(1).max(120), input.invitedBy || "Tim", "invitedBy");
    const expiresInDays = Math.max(1, Math.min(90, Math.round(input.expiresInDays ?? 14)));

    return this.withDeckLock(validSlug, async () => {
      const manifest = await this.getDeckManifest(validSlug);
      if (!manifest) return null;

      const records = await this.readCollaboratorsUnsafe(validSlug);
      const inviteToken = `dm_inv_${crypto.randomBytes(24).toString("base64url")}`;
      const tokenHash = hashInviteToken(inviteToken);
      const now = new Date();
      const createdAt = now.toISOString();
      const expiresAt = new Date(now.getTime() + expiresInDays * 86_400_000).toISOString();

      const existingIdx = records.findIndex((r) => r.email.toLowerCase() === email && !r.revokedAt);
      const displayName = (input.name ?? "").trim() || (existingIdx >= 0 ? records[existingIdx].name : "") || defaultNameFromEmail(email);

      let nextRecord: CollaboratorRecord;
      if (existingIdx >= 0) {
        nextRecord = parseOrThrow(
          CollaboratorRecordSchema,
          {
            ...records[existingIdx],
            name: displayName,
            role,
            locale,
            message,
            invitedBy,
            tokenHash,
            expiresAt,
          },
          "collaborator",
        );
        records[existingIdx] = nextRecord;
      } else {
        const color = COLLAB_COLORS[records.length % COLLAB_COLORS.length];
        nextRecord = parseOrThrow(
          CollaboratorRecordSchema,
          {
            id: `col_${crypto.randomBytes(6).toString("hex")}`,
            email,
            name: displayName,
            role,
            color,
            tokenHash,
            invitedBy,
            locale,
            message,
            createdAt,
            expiresAt,
          },
          "collaborator",
        );
        records.push(nextRecord);
      }

      await this.writeCollaboratorsUnsafe(validSlug, records);
      return {
        collaborator: toPublicCollaborator(nextRecord),
        inviteToken,
      };
    });
  }

  async resendCollaboratorInvite(
    slug: string,
    collabId: string,
    patch?: { locale?: InviteLocale; message?: string; expiresInDays?: number },
  ): Promise<{ collaborator: PublicCollaborator; inviteToken: string } | null> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");

    return this.withDeckLock(validSlug, async () => {
      const manifest = await this.getDeckManifest(validSlug);
      if (!manifest) return null;

      const records = await this.readCollaboratorsUnsafe(validSlug);
      const idx = records.findIndex((r) => r.id === collabId && !r.revokedAt);
      if (idx === -1) return null;

      const inviteToken = `dm_inv_${crypto.randomBytes(24).toString("base64url")}`;
      const expiresInDays = Math.max(1, Math.min(90, Math.round(patch?.expiresInDays ?? 14)));
      const nextRecord = parseOrThrow(
        CollaboratorRecordSchema,
        {
          ...records[idx],
          ...(patch?.locale ? { locale: patch.locale } : {}),
          ...(patch?.message !== undefined ? { message: patch.message.trim() } : {}),
          tokenHash: hashInviteToken(inviteToken),
          expiresAt: new Date(Date.now() + expiresInDays * 86_400_000).toISOString(),
        },
        "collaborator",
      );
      records[idx] = nextRecord;
      await this.writeCollaboratorsUnsafe(validSlug, records);
      return {
        collaborator: toPublicCollaborator(nextRecord),
        inviteToken,
      };
    });
  }

  async findCollaboratorByToken(slug: string, token: string): Promise<PublicCollaborator | null> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");
    if (!token || !token.trim()) return null;

    const manifest = await this.getDeckManifest(validSlug);
    if (!manifest) return null;

    const candidateHash = Buffer.from(hashInviteToken(token.trim()), "hex");
    const records = await this.readCollaboratorsUnsafe(validSlug);
    const now = Date.now();

    for (const rec of records) {
      if (rec.revokedAt) continue;
      if (Date.parse(rec.expiresAt) <= now) continue;
      const storedHash = Buffer.from(rec.tokenHash, "hex");
      if (storedHash.length === candidateHash.length && crypto.timingSafeEqual(storedHash, candidateHash)) {
        return toPublicCollaborator(rec);
      }
    }
    return null;
  }

  async findCollaboratorById(slug: string, collabId: string): Promise<PublicCollaborator | null> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");
    if (!collabId) return null;

    const records = await this.readCollaboratorsUnsafe(validSlug);
    const rec = records.find((r) => r.id === collabId && !r.revokedAt);
    if (!rec) return null;
    if (Date.parse(rec.expiresAt) <= Date.now()) return null;
    return toPublicCollaborator(rec);
  }

  async markCollaboratorAccepted(
    slug: string,
    collabId: string,
    name?: string,
  ): Promise<PublicCollaborator | null> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");
    const trimmedName = name !== undefined ? name.trim().slice(0, 120) : undefined;

    return this.withDeckLock(validSlug, async () => {
      const records = await this.readCollaboratorsUnsafe(validSlug);
      const idx = records.findIndex((r) => r.id === collabId && !r.revokedAt);
      if (idx === -1) return null;
      const now = new Date().toISOString();
      const updated = parseOrThrow(
        CollaboratorRecordSchema,
        {
          ...records[idx],
          ...(trimmedName ? { name: trimmedName } : {}),
          acceptedAt: records[idx].acceptedAt ?? now,
          lastSeenAt: now,
        },
        "collaborator",
      );
      records[idx] = updated;
      await this.writeCollaboratorsUnsafe(validSlug, records);
      return toPublicCollaborator(updated);
    });
  }

  async updateCollaboratorRole(
    slug: string,
    collabId: string,
    role: CollaboratorRole,
  ): Promise<PublicCollaborator | null> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");
    const validRole = parseOrThrow(CollaboratorRoleSchema, role, "role");

    return this.withDeckLock(validSlug, async () => {
      const records = await this.readCollaboratorsUnsafe(validSlug);
      const idx = records.findIndex((r) => r.id === collabId && !r.revokedAt);
      if (idx === -1) return null;
      const updated = parseOrThrow(
        CollaboratorRecordSchema,
        {
          ...records[idx],
          role: validRole,
        },
        "collaborator",
      );
      records[idx] = updated;
      await this.writeCollaboratorsUnsafe(validSlug, records);
      return toPublicCollaborator(updated);
    });
  }

  async revokeCollaborator(slug: string, collabId: string): Promise<boolean> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");

    return this.withDeckLock(validSlug, async () => {
      const records = await this.readCollaboratorsUnsafe(validSlug);
      const idx = records.findIndex((r) => r.id === collabId && !r.revokedAt);
      if (idx === -1) return false;
      records[idx] = parseOrThrow(
        CollaboratorRecordSchema,
        {
          ...records[idx],
          revokedAt: new Date().toISOString(),
        },
        "collaborator",
      );
      await this.writeCollaboratorsUnsafe(validSlug, records);
      return true;
    });
  }
}
