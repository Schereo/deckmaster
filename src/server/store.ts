import crypto from "node:crypto";
import fs, { type FileHandle } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { cleanAgentName } from "./agent-identity.js";
import { readDecktronEnv } from "./env.js";
import {
  AdminAgentTokenRecordSchema,
  type AdminAgentTokenRecord,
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
  type PublicAdminAgentToken,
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
    agentTokenCreatedAt: rec.agentTokenCreatedAt,
  });
}

/**
 * A collaborator's own MCP token: "dm_agt.<slug>.<collaborator id>.<secret>".
 * Slug and id say where to look it up (neither contains a dot); only a hash
 * of the whole token is stored.
 */
export const AGENT_TOKEN_PREFIX = "dm_agt.";

function parseAgentToken(token: string): { slug: string; collabId: string } | null {
  if (!token.startsWith(AGENT_TOKEN_PREFIX) || token.length > 300) return null;
  const parts = token.slice(AGENT_TOKEN_PREFIX.length).split(".");
  if (parts.length !== 3 || parts.some((p) => !p)) return null;
  const [slug, collabId] = parts;
  if (!SlugSchema.safeParse(slug).success || !/^col_[a-f0-9]{6,32}$/.test(collabId)) return null;
  return { slug, collabId };
}

export const ADMIN_AGENT_TOKEN_PREFIX = "dm_adm.";
/** More would only be forgotten ones; revoke old tokens to make room. */
export const MAX_ADMIN_AGENT_TOKENS = 50;

function parseAdminAgentToken(token: string): { id: string } | null {
  if (!token.startsWith(ADMIN_AGENT_TOKEN_PREFIX) || token.length > 200) return null;
  const parts = token.slice(ADMIN_AGENT_TOKEN_PREFIX.length).split(".");
  if (parts.length !== 2 || !parts[1] || !/^agt_[a-f0-9]{12}$/.test(parts[0])) return null;
  return { id: parts[0] };
}

function toPublicAdminAgentToken({ tokenHash: _hash, ...rest }: AdminAgentTokenRecord): PublicAdminAgentToken {
  return rest;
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
  /** Optional: an invite link can be created without an address. */
  email?: string;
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
  /** Server-set identity of the author ("admin" or a collaborator id). */
  authorId?: string;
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

/** Sample images of the template library, as examples reference them. */
const TEMPLATE_SAMPLE_NAME = /^sample-[a-z0-9-]{1,40}\.(?:svg|jpg)$/;
const TEMPLATE_SAMPLE_REF = /assets\/(sample-[a-z0-9-]{1,40}\.(?:svg|jpg))\b/g;

async function writeAtomicFile(filePath: string, data: string | Uint8Array): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tempPath = path.join(dir, `.tmp-${crypto.randomUUID()}`);
  await fs.writeFile(tempPath, data);
  await fs.rename(tempPath, filePath);
}

function buildStarterSlideHtml(kind: "title" | "content", title: string, subtitle: string): string {
  if (kind === "title") {
    return `<div class="content">
  <div class="fill">
    <h1 class="h1">${escapeHtml(title)}</h1>
    ${subtitle ? `<p class="sub">${escapeHtml(subtitle)}</p>` : `<p class="sub">One sentence: what the audience should believe after the talk.</p>`}
  </div>
</div>
`;
  }
  return `<div class="content">
  <div class="split">
    <h2 class="statement">Write the claim this slide proves as one full sentence.</h2>
    <ul class="rules">
      <li><strong>Evidence</strong><p>A number, a quote or a screenshot that backs the claim.</p></li>
      <li><strong>Consequence</strong><p>What changes for the audience if they accept it.</p></li>
    </ul>
  </div>
</div>
`;
}

const MAX_THEME_CSS_BYTES = 2 * 1024 * 1024;
const MiB = 1024 * 1024;

/**
 * Storage limits. Each is far above what Decktron's editor, MCP agents, the
 * CLI and imports produce; they exist so that one invited collaborator cannot
 * fill the disk or make every visitor's request load hundreds of megabytes.
 */
export interface DeckStoreLimits {
  /**
   * Largest slide HTML file. Slides are typically 1–50 KB (inline SVG: a few
   * hundred KB). The largest a slide can legitimately get is one from an HTML
   * import, whose whole document is capped at 25 MiB (inline base64 images).
   */
  maxSlideHtmlBytes: number;
  /**
   * Largest deck CSS a deck update may write; the same 2 MiB cap themes have.
   * A deck whose CSS is already larger (from an HTML import or a CLI push) may
   * keep saving it at up to its current size.
   */
  maxDeckCssBytes: number;
  /** Asset files per deck. Real decks hold tens. */
  maxAssetsPerDeck: number;
  /**
   * Total asset bytes per deck. A sync bundle or HTML export of a deck above
   * ~380 MB of assets already exceeds what V8 can hold in one string.
   */
  maxAssetBytesPerDeck: number;
  /** Comments per deck. A heavily reviewed deck collects a few hundred. */
  maxCommentsPerDeck: number;
  /** Size of a deck's comments.json (~700 bytes per real comment). */
  maxCommentsFileBytes: number;
  /** Uploads and other growing writes are refused below this much free disk. */
  minFreeDiskBytes: number;
}

function minFreeDiskBytesFromEnv(): number {
  const raw = readDecktronEnv("MIN_FREE_DISK_MB")?.trim();
  const mb = raw ? Number(raw) : NaN;
  return (Number.isFinite(mb) && mb >= 0 ? mb : 256) * MiB;
}

export function defaultStoreLimits(): DeckStoreLimits {
  return {
    maxSlideHtmlBytes: 32 * MiB,
    maxDeckCssBytes: MAX_THEME_CSS_BYTES,
    maxAssetsPerDeck: 2000,
    maxAssetBytesPerDeck: 1024 * MiB,
    maxCommentsPerDeck: 5000,
    maxCommentsFileBytes: 16 * MiB,
    minFreeDiskBytes: minFreeDiskBytesFromEnv(),
  };
}

function formatMb(bytes: number): string {
  return `${Math.round(bytes / MiB)}MB`;
}

async function fileSize(target: string): Promise<number> {
  try {
    const stat = await fs.stat(target);
    return stat.isFile() ? stat.size : 0;
  } catch (err) {
    if (isEnoent(err)) return 0;
    throw err;
  }
}

/** Total size of the files directly inside `dir` (0 if it does not exist). */
async function filesSize(dir: string): Promise<number> {
  let total = 0;
  try {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      if (entry.isFile()) total += await fileSize(path.join(dir, entry.name));
    }
  } catch (err) {
    if (!isEnoent(err)) throw err;
  }
  return total;
}

/** Files a duplicate must not inherit: the source's invitations and half-written temp files. */
function isDeckPrivateFile(sourceDeckDir: string, candidate: string): boolean {
  const name = path.basename(candidate);
  if (name.startsWith(".tmp-")) return true;
  return path.dirname(candidate) === sourceDeckDir && name === "collaborators.json";
}

export interface ListDecksOptions {
  /** Decks to include; their slide, CSS and comment files are only read when it passes. */
  filter?: (manifest: DeckManifest) => boolean;
  /** Include the thumbnail data (first slide HTML, theme and deck CSS). Default true. */
  previews?: boolean;
}

/**
 * File-backed storage engine for Decktron themes, decks, slides, comments,
 * and binary assets.
 */
export class DeckStore {
  readonly dataDir: string;
  readonly seedDir?: string;
  readonly limits: DeckStoreLimits;
  private readonly themesDir: string;
  private readonly decksDir: string;
  private readonly deckLocks = new Map<string, Promise<void>>();
  private seedPromise: Promise<void> | null = null;

  constructor(dataDir: string, seedDir?: string, limits: Partial<DeckStoreLimits> = {}) {
    this.dataDir = path.resolve(dataDir);
    this.seedDir = seedDir ? path.resolve(seedDir) : undefined;
    this.limits = { ...defaultStoreLimits(), ...limits };
    this.themesDir = safeResolve(this.dataDir, "themes");
    this.decksDir = safeResolve(this.dataDir, "decks");
  }

  /**
   * Refuses a write that would grow the data volume by `bytes` and leave less
   * than `minFreeDiskBytes` free. Writes that do not grow it always pass, so
   * deleting and tidying up keep working on a full disk.
   */
  private async assertDiskSpace(bytes: number): Promise<void> {
    if (bytes <= 0) return;
    let free: number;
    try {
      const stats = await fs.statfs(this.dataDir);
      free = Number(stats.bavail) * Number(stats.bsize);
    } catch {
      return; // No statfs on this platform: nothing to check against.
    }
    if (free - bytes < this.limits.minFreeDiskBytes) {
      throw new StoreError(507, "Not enough free disk space on the server to save this");
    }
  }

  private assertSlideHtmlSize(html: string): void {
    if (Buffer.byteLength(html, "utf8") > this.limits.maxSlideHtmlBytes) {
      throw new StoreError(413, `Slide HTML exceeds ${formatMb(this.limits.maxSlideHtmlBytes)} size limit`);
    }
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
    const users = (await this.listDeckManifests()).filter((d) => d.theme === validName).map((d) => d.slug);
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

  /** Every deck's manifest, most recently updated first. Reads nothing but deck.json files. */
  async listDeckManifests(): Promise<DeckManifest[]> {
    if (!(await pathExists(this.decksDir))) {
      return [];
    }
    const entries = await fs.readdir(this.decksDir, { withFileTypes: true });
    const manifests: DeckManifest[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      if (!SlugSchema.safeParse(entry.name).success) continue;
      const manifest = await this.getDeckManifest(entry.name);
      if (manifest) manifests.push(manifest);
    }
    manifests.sort((a, b) => {
      const diff = Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
      return Number.isFinite(diff) && diff !== 0
        ? diff
        : b.updatedAt.localeCompare(a.updatedAt);
    });
    return manifests;
  }

  /**
   * Deck summaries for the deck list, most recently updated first. Decks that
   * `filter` rejects are skipped before any of their slide, CSS or comment
   * files is read, so a caller only pays for the decks it may see.
   */
  async listDecks(options: ListDecksOptions = {}): Promise<DeckSummary[]> {
    const previews = options.previews !== false;
    const themes = new Map<string, Promise<{ manifest: ThemeManifest; css: string } | null>>();
    const themeFor = (name: string) => {
      let pending = themes.get(name);
      if (!pending) {
        pending = this.getTheme(name);
        themes.set(name, pending);
      }
      return pending;
    };

    const summaries: DeckSummary[] = [];
    for (const manifest of await this.listDeckManifests()) {
      if (options.filter && !options.filter(manifest)) continue;

      const [comments, theme, deckCss] = await Promise.all([
        this.readCommentsUnsafe(manifest.slug),
        previews ? themeFor(manifest.theme) : Promise.resolve(null),
        previews ? this.readDeckCssUnsafe(manifest.slug) : Promise.resolve(undefined),
      ]);

      const firstVisibleSlide = previews ? manifest.slides.find((s) => !s.hidden) : undefined;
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
        themeCss: previews ? (theme?.css ?? "") : undefined,
        deckCss,
        tokens: manifest.tokens,
        createdAt: manifest.createdAt,
        updatedAt: manifest.updatedAt,
      });
    }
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
          title: "Core claim",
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
          brand: input.brand ? { name: "Decktron", sublabel: "", ...input.brand } : undefined,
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
      const deckCssPath = safeResolve(deckDir, "theme.css");
      if (deckCss !== undefined) {
        // Checked before anything is written, so a refused update changes nothing.
        const bytes = Buffer.byteLength(deckCss, "utf8");
        const currentBytes = await fileSize(deckCssPath);
        const allowed = Math.max(this.limits.maxDeckCssBytes, currentBytes);
        if (bytes > allowed) {
          throw new StoreError(413, `Deck CSS exceeds ${formatMb(allowed)} size limit`);
        }
        await this.assertDiskSpace(bytes - currentBytes);
      }
      await writeAtomicFile(
        safeResolve(deckDir, "deck.json"),
        JSON.stringify(validated, null, 2) + "\n",
      );

      if (deckCss !== undefined) {
        await writeAtomicFile(deckCssPath, deckCss);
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
   * template. The copy starts private, without share token, comments and
   * collaborators: invitations to the source deck do not open the copy.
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

      const sourceDir = safeResolve(this.decksDir, source);
      await fs.cp(sourceDir, targetDir, {
        recursive: true,
        errorOnExist: true,
        force: false,
        filter: (src) => !isDeckPrivateFile(sourceDir, path.resolve(src)),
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
      this.assertSlideHtmlSize(html);
      await this.assertDiskSpace(Buffer.byteLength(html, "utf8"));

      const slidesDir = safeResolve(this.decksDir, validSlug, "slides");
      await writeAtomicFile(safeResolve(slidesDir, entry.file), html);
      await this.addTemplateSamples(validSlug, html);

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
        this.assertSlideHtmlSize(html);
        await this.assertDiskSpace(Buffer.byteLength(html, "utf8"));
        await writeAtomicFile(safeResolve(slidesDir, entry.file), html);
        await this.addTemplateSamples(validSlug, html);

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
        // A slide that is already larger (put on disk by hand) stays editable at its size.
        const existingBytes = Buffer.byteLength(existingHtml, "utf8");
        if (Buffer.byteLength(html, "utf8") > existingBytes) this.assertSlideHtmlSize(html);
        await this.assertDiskSpace(Buffer.byteLength(html, "utf8") - existingBytes);
        await writeAtomicFile(safeResolve(slidesDir, nextEntry.file), html);
        await this.addTemplateSamples(validSlug, html);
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

  /**
   * Writes comments.json. A write that would make the file larger than
   * `maxCommentsFileBytes` is refused unless it shrinks the file, so resolving
   * and deleting always work.
   */
  private async writeCommentsUnsafe(slug: string, comments: InlineComment[]): Promise<void> {
    const commentsPath = safeResolve(this.decksDir, slug, "comments.json");
    const json = JSON.stringify(comments, null, 2) + "\n";
    const bytes = Buffer.byteLength(json, "utf8");
    if (bytes > this.limits.maxCommentsFileBytes && bytes > (await fileSize(commentsPath))) {
      throw new StoreError(413, "This deck has too much comment text; delete resolved comments first");
    }
    await writeAtomicFile(commentsPath, json);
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
          author: input.author ?? "Admin",
          authorId: input.authorId,
          body: input.body,
          status: "open",
          createdAt: new Date().toISOString(),
        },
        "comment",
      );

      const comments = await this.readCommentsUnsafe(validSlug);
      if (comments.length >= this.limits.maxCommentsPerDeck) {
        throw new StoreError(
          413,
          `A deck can hold at most ${this.limits.maxCommentsPerDeck} comments; delete resolved comments first`,
        );
      }
      comments.push(comment);
      await this.writeCommentsUnsafe(validSlug, comments);

      return comment;
    });
  }

  /**
   * Updates a comment. `authorize` runs under the deck lock with the stored
   * comment and may throw (e.g. a 403) to refuse the change.
   */
  async updateComment(
    slug: string,
    id: string,
    patch: UpdateCommentPatch,
    authorize?: (existing: InlineComment) => void,
  ): Promise<InlineComment | null> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");

    return this.withDeckLock(validSlug, async () => {
      const manifest = await this.getDeckManifest(validSlug);
      if (!manifest) return null;

      const comments = await this.readCommentsUnsafe(validSlug);
      const idx = comments.findIndex((c) => c.id === id);
      if (idx === -1) return null;

      const existing = comments[idx];
      authorize?.(existing);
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
      await this.writeCommentsUnsafe(validSlug, comments);

      return updated;
    });
  }

  /** Deletes a comment; `authorize` works as in {@link updateComment}. */
  async deleteComment(
    slug: string,
    id: string,
    authorize?: (existing: InlineComment) => void,
  ): Promise<boolean> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");

    return this.withDeckLock(validSlug, async () => {
      const manifest = await this.getDeckManifest(validSlug);
      if (!manifest) return false;

      const comments = await this.readCommentsUnsafe(validSlug);
      const existing = comments.find((c) => c.id === id);
      if (!existing) {
        return false;
      }
      authorize?.(existing);
      const remaining = comments.filter((c) => c.id !== id);

      await this.writeCommentsUnsafe(validSlug, remaining);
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

      // Quota over the other files; a file being replaced does not count twice.
      let otherCount = 0;
      let otherBytes = 0;
      let replacedBytes = 0;
      try {
        for (const entry of await fs.readdir(assetsDir, { withFileTypes: true })) {
          if (!entry.isFile()) continue;
          const size = await fileSize(safeResolve(assetsDir, entry.name));
          if (entry.name === validFilename) {
            replacedBytes = size;
          } else {
            otherCount += 1;
            otherBytes += size;
          }
        }
      } catch (err) {
        if (!isEnoent(err)) throw err;
      }
      if (otherCount + 1 > this.limits.maxAssetsPerDeck) {
        throw new StoreError(507, `A deck can hold at most ${this.limits.maxAssetsPerDeck} assets`);
      }
      if (otherBytes + data.byteLength > this.limits.maxAssetBytesPerDeck) {
        throw new StoreError(
          507,
          `The deck's assets would exceed ${formatMb(this.limits.maxAssetBytesPerDeck)} in total; delete unused assets first`,
        );
      }
      await this.assertDiskSpace(data.byteLength - replacedBytes);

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

  /**
   * Opens an asset for streaming: the caller reads ranges from `handle` and
   * must close it (a read stream created from it closes it when done).
   */
  /**
   * Library examples show sample images (assets/sample-photo.svg and so on). A
   * slide saved with one still in it gets the file copied into its deck, so a
   * template picked as is never shows a broken image. Deck files win.
   */
  private async addTemplateSamples(slug: string, html: string): Promise<void> {
    if (!this.seedDir) return;
    const names = new Set(Array.from(html.matchAll(TEMPLATE_SAMPLE_REF), (m) => m[1]!));
    for (const name of names) {
      const target = safeResolve(this.decksDir, slug, "assets", name);
      if (await pathExists(target)) continue;
      try {
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.copyFile(safeResolve(this.seedDir, "template-samples", name), target, fs.constants.COPYFILE_EXCL);
      } catch (err) {
        if (!isEnoent(err) && (err as { code?: string }).code !== "EEXIST") throw err;
      }
    }
  }

  /** A sample image of the template library, for previews outside a deck. */
  async openTemplateSample(filename: string): Promise<{ data: Buffer; mimeType: string } | null> {
    if (!this.seedDir || !TEMPLATE_SAMPLE_NAME.test(filename)) return null;
    try {
      const data = await fs.readFile(safeResolve(this.seedDir, "template-samples", filename));
      return { data, mimeType: mimeTypeForFilename(filename) };
    } catch (err) {
      if (isEnoent(err)) return null;
      throw err;
    }
  }

  async openAsset(
    slug: string,
    filename: string,
  ): Promise<{ handle: FileHandle; size: number; mimeType: string } | null> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");
    const validFilename = parseOrThrow(AssetFilenameSchema, filename, "asset filename");

    const assetPath = safeResolve(this.decksDir, validSlug, "assets", validFilename);
    let handle: FileHandle;
    try {
      handle = await fs.open(assetPath, "r");
    } catch (err) {
      if (isEnoent(err) || (err as { code?: string }).code === "EISDIR") return null;
      throw err;
    }
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) {
        await handle.close();
        return null;
      }
      return { handle, size: stat.size, mimeType: mimeTypeForFilename(validFilename) };
    } catch (err) {
      await handle.close().catch(() => undefined);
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

    let bytesToWrite = 0;
    for (const html of slideFilesToWrite.values()) {
      this.assertSlideHtmlSize(html);
      bytesToWrite += Buffer.byteLength(html, "utf8");
    }
    // A pushed deck may carry the <style> of an imported HTML file, so its CSS
    // gets the slide HTML bound rather than the 2 MB one for edits.
    const deckCssBytes = Buffer.byteLength(bundle.deckCss, "utf8");
    if (deckCssBytes > this.limits.maxSlideHtmlBytes) {
      throw new StoreError(413, `Deck CSS exceeds ${formatMb(this.limits.maxSlideHtmlBytes)} size limit`);
    }
    bytesToWrite += deckCssBytes;

    const assetFilesToWrite = new Map<string, Uint8Array>();
    for (const [filename, b64] of Object.entries(bundle.assets)) {
      const validFilename = parseOrThrow(AssetFilenameSchema, filename, "asset filename");
      safeResolve(assetsDir, validFilename);
      const data = Buffer.from(b64, "base64");
      bytesToWrite += data.byteLength;
      assetFilesToWrite.set(validFilename, data);
    }

    return this.withDeckLock(validSlug, async () => {
      // The bundle replaces the deck's files, so only growth counts.
      const currentBytes =
        (await filesSize(slidesDir)) + (await filesSize(assetsDir)) + (await fileSize(safeResolve(deckDir, "theme.css")));
      await this.assertDiskSpace(bytesToWrite - currentBytes);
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
    const rawEmail = (input.email ?? "").trim();
    const email = rawEmail ? parseOrThrow(z.string().email().max(240), rawEmail, "email").toLowerCase() : "";
    const role = parseOrThrow(CollaboratorRoleSchema, input.role ?? "editor", "role");
    const locale = parseOrThrow(InviteLocaleSchema, input.locale ?? "en", "locale");
    const message = parseOrThrow(z.string().max(1000), (input.message ?? "").trim(), "message");
    const invitedBy = parseOrThrow(z.string().trim().min(1).max(120), input.invitedBy || "Admin", "invitedBy");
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

      // Re-inviting an address renews its invite; link-only invites are always new.
      const existingIdx = email ? records.findIndex((r) => r.email.toLowerCase() === email && !r.revokedAt) : -1;
      // No name from the address: the greeting stays neutral, and the invitee
      // enters a display name when accepting.
      const displayName = (input.name ?? "").trim() || (existingIdx >= 0 ? records[existingIdx].name : "");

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

  /**
   * Creates the collaborator's MCP token, replacing an earlier one. It works
   * for this deck only, with the collaborator's current role, and stops
   * working when the invitation expires or is revoked. Returns null for an
   * unknown, revoked or expired collaborator.
   */
  async createAgentToken(slug: string, collabId: string): Promise<{ token: string; createdAt: string } | null> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");
    return this.withDeckLock(validSlug, async () => {
      const records = await this.readCollaboratorsUnsafe(validSlug);
      const idx = records.findIndex((r) => r.id === collabId && !r.revokedAt);
      if (idx === -1 || Date.parse(records[idx].expiresAt) <= Date.now()) return null;
      const token = `${AGENT_TOKEN_PREFIX}${validSlug}.${collabId}.${crypto.randomBytes(32).toString("base64url")}`;
      const createdAt = new Date().toISOString();
      records[idx] = parseOrThrow(
        CollaboratorRecordSchema,
        { ...records[idx], agentTokenHash: hashInviteToken(token), agentTokenCreatedAt: createdAt },
        "collaborator",
      );
      await this.writeCollaboratorsUnsafe(validSlug, records);
      return { token, createdAt };
    });
  }

  /** Disconnects the collaborator's agent. False if there was no token. */
  async revokeAgentToken(slug: string, collabId: string): Promise<boolean> {
    const validSlug = parseOrThrow(SlugSchema, slug, "slug");
    return this.withDeckLock(validSlug, async () => {
      const records = await this.readCollaboratorsUnsafe(validSlug);
      const idx = records.findIndex((r) => r.id === collabId && !r.revokedAt);
      if (idx === -1 || !records[idx].agentTokenHash) return false;
      const { agentTokenHash: _hash, agentTokenCreatedAt: _at, ...rest } = records[idx];
      records[idx] = parseOrThrow(CollaboratorRecordSchema, rest, "collaborator");
      await this.writeCollaboratorsUnsafe(validSlug, records);
      return true;
    });
  }

  // ---------- The admin's own agent tokens (workspace-wide) ----------

  private get adminAgentTokensPath(): string {
    return safeResolve(this.dataDir, "agent-tokens.json");
  }

  private async readAdminAgentTokensUnsafe(): Promise<AdminAgentTokenRecord[]> {
    try {
      const raw = await fs.readFile(this.adminAgentTokensPath, "utf8");
      return parseOrThrow(AdminAgentTokenRecordSchema.array(), JSON.parse(raw), "agent tokens");
    } catch (err) {
      if (isEnoent(err)) return [];
      throw err;
    }
  }

  async listAdminAgentTokens(): Promise<PublicAdminAgentToken[]> {
    return (await this.readAdminAgentTokensUnsafe()).map(toPublicAdminAgentToken);
  }

  /**
   * A new token for one of the admin's agents. Only its hash is kept; the
   * token is returned once. The agent shows under `name`.
   */
  async createAdminAgentToken(name: string): Promise<{ token: string; agentToken: PublicAdminAgentToken }> {
    return this.withDeckLock("workspace:agent-tokens", async () => {
      const records = await this.readAdminAgentTokensUnsafe();
      if (records.length >= MAX_ADMIN_AGENT_TOKENS) {
        throw new StoreError(409, `There are already ${MAX_ADMIN_AGENT_TOKENS} agent tokens. Revoke old ones first.`);
      }
      const id = `agt_${crypto.randomBytes(6).toString("hex")}`;
      const token = `${ADMIN_AGENT_TOKEN_PREFIX}${id}.${crypto.randomBytes(32).toString("base64url")}`;
      const record = parseOrThrow(
        AdminAgentTokenRecordSchema,
        { id, name: cleanAgentName(name), tokenHash: hashInviteToken(token), createdAt: new Date().toISOString() },
        "agent token",
      );
      records.push(record);
      await writeAtomicFile(this.adminAgentTokensPath, JSON.stringify(records, null, 2) + "\n");
      return { token, agentToken: toPublicAdminAgentToken(record) };
    });
  }

  async revokeAdminAgentToken(id: string): Promise<boolean> {
    return this.withDeckLock("workspace:agent-tokens", async () => {
      const records = await this.readAdminAgentTokensUnsafe();
      const kept = records.filter((r) => r.id !== id);
      if (kept.length === records.length) return false;
      await writeAtomicFile(this.adminAgentTokensPath, JSON.stringify(kept, null, 2) + "\n");
      return true;
    });
  }

  /** The admin agent token record for a presented token, if it is valid. */
  async findAdminAgentToken(token: string): Promise<PublicAdminAgentToken | null> {
    const trimmed = token.trim();
    const parsed = parseAdminAgentToken(trimmed);
    if (!parsed) return null;
    const rec = (await this.readAdminAgentTokensUnsafe()).find((r) => r.id === parsed.id);
    if (!rec) return null;
    const stored = Buffer.from(rec.tokenHash, "hex");
    const candidate = Buffer.from(hashInviteToken(trimmed), "hex");
    if (stored.length !== candidate.length || !crypto.timingSafeEqual(stored, candidate)) return null;
    return toPublicAdminAgentToken(rec);
  }

  /** The deck and collaborator an agent token belongs to, if it is valid right now. */
  async findCollaboratorByAgentToken(
    token: string,
  ): Promise<{ slug: string; collaborator: PublicCollaborator } | null> {
    const parsed = parseAgentToken(token.trim());
    if (!parsed) return null;
    const manifest = await this.getDeckManifest(parsed.slug);
    if (!manifest) return null;
    const records = await this.readCollaboratorsUnsafe(parsed.slug);
    const rec = records.find((r) => r.id === parsed.collabId);
    if (!rec || rec.revokedAt || !rec.agentTokenHash) return null;
    if (Date.parse(rec.expiresAt) <= Date.now()) return null;
    const stored = Buffer.from(rec.agentTokenHash, "hex");
    const candidate = Buffer.from(hashInviteToken(token.trim()), "hex");
    if (stored.length !== candidate.length || !crypto.timingSafeEqual(stored, candidate)) return null;
    return { slug: parsed.slug, collaborator: toPublicCollaborator(rec) };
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
