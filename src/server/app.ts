import fs from "node:fs/promises";
import path from "node:path";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Context } from "hono";
import { z } from "zod";
import {
  DeckBrandSchema,
  DeckVisibilitySchema,
  SlideIdSchema,
  ThemeNameSchema,
} from "../shared/schema.js";
import { formatCommentsAsMarkdown, mimeTypeForFilename, slugify } from "../shared/utils.js";
import { type AuthConfigOptions, createAuthService } from "./auth.js";
import { buildStandaloneHtml } from "./export-html.js";
import { scheduleGitCommit } from "./git-sync.js";
import { handleMcpRequest } from "./mcp.js";
import {
  MAX_ASSET_BYTES,
  MAX_IMPORT_BYTES,
  checkDeckOnServer,
  importHtmlDeckFromString,
  importPptxThemeFromBytes,
  uploadAsset,
} from "./operations.js";
import { DeckStore, StoreError, safeResolve } from "./store.js";

export interface CreateAppOptions {
  dataDir: string;
  seedDir?: string;
  clientDir?: string;
  auth?: AuthConfigOptions;
  store?: DeckStore;
}

const CreateDeckBodySchema = z.object({
  slug: z.string().optional(),
  title: z.string().min(1).max(200),
  subtitle: z.string().max(500).optional(),
  author: z.string().max(120).optional(),
  theme: ThemeNameSchema.optional(),
  visibility: DeckVisibilitySchema.optional(),
  brand: DeckBrandSchema.partial().optional(),
  demoBaseUrl: z.string().max(500).optional(),
  tokens: z.record(z.string(), z.string()).optional(),
  starterSlides: z.boolean().optional(),
});

const UpdateDeckBodySchema = z.object({
  title: z.string().min(1).max(200).optional(),
  subtitle: z.string().max(500).optional(),
  author: z.string().max(120).optional(),
  theme: ThemeNameSchema.optional(),
  visibility: DeckVisibilitySchema.optional(),
  shareToken: z.string().max(128).optional(),
  regenerateShareToken: z.boolean().optional(),
  brand: DeckBrandSchema.partial().optional(),
  sections: z.record(z.string(), z.string()).optional(),
  demoBaseUrl: z.string().max(500).optional(),
  tokens: z.record(z.string(), z.string()).optional(),
  deckCss: z.string().optional(),
});

const CreateSlideBodySchema = z.object({
  id: z.string().optional(),
  file: z.string().optional(),
  title: z.string().min(1).max(200),
  html: z.string().optional(),
  section: z.string().max(100).optional(),
  notes: z.string().max(10000).optional(),
  demoUrl: z.string().max(1000).optional(),
  demoLabel: z.string().max(200).optional(),
  hidden: z.boolean().optional(),
  insertAt: z.number().int().nonnegative().optional(),
  insertAfterId: SlideIdSchema.optional(),
});

const UpsertSlideBodySchema = z.object({
  file: z.string().optional(),
  title: z.string().min(1).max(200).optional(),
  html: z.string().optional(),
  section: z.string().max(100).optional(),
  notes: z.string().max(10000).optional(),
  demoUrl: z.string().max(1000).optional(),
  demoLabel: z.string().max(200).optional(),
  hidden: z.boolean().optional(),
});

const ReorderSlidesBodySchema = z.object({
  slideIds: z.array(SlideIdSchema),
});

const AddCommentBodySchema = z.object({
  slideId: SlideIdSchema,
  body: z.string().min(1).max(4000),
  selector: z.string().max(500).optional(),
  textSnippet: z.string().max(500).optional(),
  computedStyles: z.record(z.string(), z.string()).optional(),
  xPct: z.number().min(0).max(100).optional(),
  yPct: z.number().min(0).max(100).optional(),
  author: z.string().max(120).optional(),
});

const UpdateCommentBodySchema = z.object({
  status: z.enum(["open", "resolved"]).optional(),
  body: z.string().min(1).max(4000).optional(),
});

const DuplicateDeckBodySchema = z.object({
  slug: z.string().min(1),
  title: z.string().min(1).max(200).optional(),
  subtitle: z.string().max(500).optional(),
});

const UpsertThemeBodySchema = z.object({
  label: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  colorScheme: z.enum(["dark", "light"]).optional(),
  tokens: z.record(z.string(), z.string()).optional(),
  fonts: z.array(z.string().max(80)).max(12).optional(),
  css: z.string(),
});

const ImportHtmlBodySchema = z.object({
  slug: z.string().min(1),
  html: z.string().min(1),
  title: z.string().max(200).optional(),
  theme: ThemeNameSchema.optional(),
  visibility: DeckVisibilitySchema.optional(),
});

async function readMultipartFile(
  c: Context,
  maxBytes: number,
): Promise<{ name: string; bytes: Uint8Array; fields: Record<string, unknown> }> {
  let parsedBody: Record<string, unknown>;
  try {
    parsedBody = (await c.req.parseBody()) as Record<string, unknown>;
  } catch {
    throw new StoreError(400, "Invalid multipart form data");
  }
  const uploaded = parsedBody.file;
  const candidate = Array.isArray(uploaded) ? uploaded[0] : uploaded;
  if (
    !candidate ||
    typeof candidate !== "object" ||
    typeof (candidate as { arrayBuffer?: unknown }).arrayBuffer !== "function"
  ) {
    throw new StoreError(400, "Missing multipart 'file' field");
  }
  const fileObj = candidate as { name?: string; size?: number; arrayBuffer: () => Promise<ArrayBuffer> };
  const limitMb = Math.round(maxBytes / 1024 / 1024);
  if (typeof fileObj.size === "number" && fileObj.size > maxBytes) {
    throw new StoreError(413, `File exceeds ${limitMb}MB size limit`);
  }
  const bytes = new Uint8Array(await fileObj.arrayBuffer());
  if (bytes.byteLength > maxBytes) {
    throw new StoreError(413, `File exceeds ${limitMb}MB size limit`);
  }
  return { name: fileObj.name ?? "", bytes, fields: parsedBody };
}

async function readJsonBody(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new StoreError(400, "Invalid JSON body");
  }
}

function parseBody<T>(schema: z.ZodType<T>, raw: unknown): T {
  const result = schema.safeParse(raw);
  if (!result.success) {
    const msg = result.error.issues.map((i) => i.message).join("; ");
    throw new StoreError(400, msg || "Validation error");
  }
  return result.data;
}

function clientMimeType(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".html")) return "text/html; charset=utf-8";
  if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript; charset=utf-8";
  if (lower.endsWith(".css")) return "text/css; charset=utf-8";
  if (lower.endsWith(".json") || lower.endsWith(".map")) return "application/json; charset=utf-8";
  if (lower.endsWith(".ico")) return "image/x-icon";
  return mimeTypeForFilename(filePath);
}

async function tryServeFile(absPath: string): Promise<Response | null> {
  try {
    const stat = await fs.stat(absPath);
    if (!stat.isFile()) return null;
    const data = await fs.readFile(absPath);
    return new Response(new Uint8Array(data), {
      status: 200,
      headers: {
        "Content-Type": clientMimeType(absPath),
      },
    });
  } catch {
    return null;
  }
}

/**
 * Builds the configured Hono application for DeckMaster's REST API, MCP
 * endpoint, binary asset serving, and SPA static client delivery.
 */
export function createApp(options: CreateAppOptions): Hono {
  const store = options.store ?? new DeckStore(options.dataDir, options.seedDir);
  const auth = createAuthService(options.auth);
  const clientDir = options.clientDir ? path.resolve(options.clientDir) : undefined;
  const app = new Hono();

  app.onError((err, c) => {
    if (err instanceof StoreError) {
      return c.json({ error: err.message }, err.statusCode as 400 | 404 | 409 | 413 | 500);
    }
    if (err instanceof z.ZodError) {
      const msg = err.issues.map((i) => i.message).join("; ");
      return c.json({ error: msg || "Validation error" }, 400);
    }
    console.error("[server] Unhandled error:", err);
    return c.json({ error: "Internal server error" }, 500);
  });

  // Ensure seeded data is initialized lazily on first request if not already done.
  app.use("*", async (c, next) => {
    if (c.req.path !== "/api/health") {
      await store.ensureSeeded();
    }
    await next();
  });

  // --- Health & Auth ---

  app.get("/api/health", (c) => c.json({ ok: true, version: "0.1.0" }));

  app.get("/api/auth/status", (c) => c.json(auth.getStatus(c)));

  // Login is reachable without credentials: never buffer more than a small JSON body.
  app.use(
    "/api/auth/*",
    bodyLimit({ maxSize: 16 * 1024, onError: (c) => c.json({ error: "Payload too large" }, 413) }),
  );

  app.post("/api/auth/login", async (c) => {
    const body = (await readJsonBody(c)) as { password?: unknown; token?: unknown };
    if (!body || typeof body !== "object") {
      return c.json({ error: "Invalid credentials" }, 401);
    }
    if (!auth.verifyLogin({ password: body.password, token: body.token })) {
      return c.json({ error: "Invalid credentials" }, 401);
    }
    if (auth.authConfigured) {
      auth.setSessionCookie(c);
    }
    return c.json({ ok: true });
  });

  app.post("/api/auth/logout", (c) => {
    auth.clearSessionCookie(c);
    return c.json({ ok: true });
  });

  // --- Themes ---

  app.get("/api/themes", async (c) => {
    const themes = await store.listThemes();
    return c.json({ themes });
  });

  app.get("/api/themes/:name", async (c) => {
    const theme = await store.getTheme(c.req.param("name"));
    if (!theme) {
      return c.json({ error: "Theme not found" }, 404);
    }
    return c.json(theme);
  });

  app.put("/api/themes/:name", auth.requireAuth, async (c) => {
    const name = c.req.param("name");
    const body = parseBody(UpsertThemeBodySchema, await readJsonBody(c));
    const { css, ...rest } = body;
    const saved = await store.saveTheme({ ...rest, name }, css);
    scheduleGitCommit(store.dataDir, `${saved.created ? "Create" : "Update"} theme ${name}`);
    return c.json({ manifest: saved.manifest, css: saved.css }, saved.created ? 201 : 200);
  });

  app.delete("/api/themes/:name", auth.requireAuth, async (c) => {
    const name = c.req.param("name");
    const deleted = await store.deleteTheme(name);
    if (!deleted) {
      return c.json({ error: "Theme not found" }, 404);
    }
    scheduleGitCommit(store.dataDir, `Delete theme ${name}`);
    return c.json({ ok: true, name });
  });

  // --- Decks ---

  app.get("/api/decks", async (c) => {
    const allDecks = await store.listDecks();
    if (auth.isAuthenticated(c)) {
      return c.json({ decks: allDecks });
    }
    const publicDecks = allDecks
      .filter((deck) => deck.visibility === "public")
      .map((deck) => ({ ...deck, shareToken: undefined }));
    return c.json({ decks: publicDecks });
  });

  app.post("/api/decks", auth.requireAuth, async (c) => {
    const raw = await readJsonBody(c);
    const body = parseBody(CreateDeckBodySchema, raw);
    const slug = body.slug ?? slugify(body.title);
    const created = await store.createDeck({
      slug,
      title: body.title,
      subtitle: body.subtitle,
      author: body.author,
      theme: body.theme,
      visibility: body.visibility,
      brand: body.brand,
      demoBaseUrl: body.demoBaseUrl,
      tokens: body.tokens,
      starterSlides: body.starterSlides,
    });
    scheduleGitCommit(store.dataDir, `Create deck ${created.manifest.slug}`);
    return c.json(created, 201);
  });

  app.get("/api/decks/:slug", async (c) => {
    const slug = c.req.param("slug");
    const deck = await store.getFullDeck(slug);
    if (!deck) {
      return c.json({ error: "Deck not found" }, 404);
    }
    if (!auth.canViewDeck(deck.manifest, c)) {
      return c.json({ error: "Unauthorized" }, 401);
    }
    if (!auth.isAuthenticated(c)) {
      return c.json({
        ...deck,
        manifest: { ...deck.manifest, shareToken: undefined },
      });
    }
    return c.json(deck);
  });

  app.patch("/api/decks/:slug", auth.requireAuth, async (c) => {
    const slug = c.req.param("slug");
    const raw = await readJsonBody(c);
    const { deckCss, ...patch } = parseBody(UpdateDeckBodySchema, raw);
    const updated = await store.updateDeckManifest(slug, patch, deckCss);
    if (!updated) {
      return c.json({ error: "Deck not found" }, 404);
    }
    scheduleGitCommit(store.dataDir, `Update deck ${slug}`);
    return c.json(updated);
  });

  app.delete("/api/decks/:slug", auth.requireAuth, async (c) => {
    const slug = c.req.param("slug");
    const deleted = await store.deleteDeck(slug);
    if (!deleted) {
      return c.json({ error: "Deck not found" }, 404);
    }
    scheduleGitCommit(store.dataDir, `Delete deck ${slug}`);
    return c.json({ ok: true, slug });
  });

  app.post("/api/decks/:slug/duplicate", auth.requireAuth, async (c) => {
    const source = c.req.param("slug");
    const body = parseBody(DuplicateDeckBodySchema, await readJsonBody(c));
    const copy = await store.duplicateDeck(source, body);
    if (!copy) {
      return c.json({ error: "Deck not found" }, 404);
    }
    scheduleGitCommit(store.dataDir, `Duplicate deck ${source} as ${copy.manifest.slug}`);
    return c.json(copy, 201);
  });

  // --- Slides ---

  app.post("/api/decks/:slug/slides", auth.requireAuth, async (c) => {
    const slug = c.req.param("slug");
    const raw = await readJsonBody(c);
    const body = parseBody(CreateSlideBodySchema, raw);
    const slide = await store.createSlide(slug, body);
    if (!slide) {
      return c.json({ error: "Deck not found" }, 404);
    }
    const manifest = await store.getDeckManifest(slug);
    scheduleGitCommit(store.dataDir, `Create slide ${slug}/${slide.id}`);
    return c.json({ slide, manifest }, 201);
  });

  // MUST be registered before /:slideId so "reorder" is matched literally.
  app.put("/api/decks/:slug/slides/reorder", auth.requireAuth, async (c) => {
    const slug = c.req.param("slug");
    const raw = await readJsonBody(c);
    const body = parseBody(ReorderSlidesBodySchema, raw);
    const manifest = await store.reorderSlides(slug, body.slideIds);
    if (!manifest) {
      return c.json({ error: "Deck not found" }, 404);
    }
    scheduleGitCommit(store.dataDir, `Reorder slides in ${slug}`);
    return c.json({ ok: true, slides: manifest.slides, manifest });
  });

  app.get("/api/decks/:slug/slides/:slideId", async (c) => {
    const slug = c.req.param("slug");
    const slideId = c.req.param("slideId");
    const manifest = await store.getDeckManifest(slug);
    if (!manifest) {
      return c.json({ error: "Deck not found" }, 404);
    }
    if (!auth.canViewDeck(manifest, c)) {
      return c.json({ error: "Unauthorized" }, 401);
    }
    const slide = await store.getSlide(slug, slideId);
    if (!slide) {
      return c.json({ error: "Slide not found" }, 404);
    }
    return c.json(slide);
  });

  app.put("/api/decks/:slug/slides/:slideId", auth.requireAuth, async (c) => {
    const slug = c.req.param("slug");
    const slideId = c.req.param("slideId");
    const raw = await readJsonBody(c);
    const body = parseBody(UpsertSlideBodySchema, raw);
    const slide = await store.upsertSlide(slug, slideId, body);
    if (!slide) {
      return c.json({ error: "Deck not found" }, 404);
    }
    const manifest = await store.getDeckManifest(slug);
    scheduleGitCommit(store.dataDir, `Upsert slide ${slug}/${slideId}`);
    return c.json({ slide, manifest });
  });

  app.delete("/api/decks/:slug/slides/:slideId", auth.requireAuth, async (c) => {
    const slug = c.req.param("slug");
    const slideId = c.req.param("slideId");
    const deleted = await store.deleteSlide(slug, slideId);
    if (!deleted) {
      return c.json({ error: "Deck or slide not found" }, 404);
    }
    const manifest = await store.getDeckManifest(slug);
    scheduleGitCommit(store.dataDir, `Delete slide ${slug}/${slideId}`);
    return c.json({ ok: true, slug, slideId, manifest });
  });

  // --- Comments ---

  app.get("/api/decks/:slug/comments", async (c) => {
    const slug = c.req.param("slug");
    const manifest = await store.getDeckManifest(slug);
    if (!manifest) {
      return c.json({ error: "Deck not found" }, 404);
    }
    if (!auth.canViewDeck(manifest, c)) {
      return c.json({ error: "Unauthorized" }, 401);
    }
    const comments = (await store.listComments(slug)) ?? [];
    if (c.req.query("format") === "markdown") {
      return c.text(formatCommentsAsMarkdown(slug, comments, manifest.slides), 200, {
        "Content-Type": "text/markdown; charset=utf-8",
      });
    }
    const statusFilter = c.req.query("status");
    const filtered =
      statusFilter === "open" || statusFilter === "resolved"
        ? comments.filter((comment) => comment.status === statusFilter)
        : comments;
    return c.json({ comments: filtered });
  });

  app.post("/api/decks/:slug/comments", auth.requireAuth, async (c) => {
    const slug = c.req.param("slug");
    const raw = await readJsonBody(c);
    const body = parseBody(AddCommentBodySchema, raw);
    const comment = await store.addComment(slug, body);
    if (!comment) {
      return c.json({ error: "Deck not found" }, 404);
    }
    scheduleGitCommit(store.dataDir, `Add comment on ${slug}/${comment.slideId}`);
    return c.json({ comment }, 201);
  });

  app.patch("/api/decks/:slug/comments/:id", auth.requireAuth, async (c) => {
    const slug = c.req.param("slug");
    const id = c.req.param("id");
    const raw = await readJsonBody(c);
    const body = parseBody(UpdateCommentBodySchema, raw);
    const updated = await store.updateComment(slug, id, body);
    if (!updated) {
      return c.json({ error: "Deck or comment not found" }, 404);
    }
    scheduleGitCommit(store.dataDir, `Update comment ${id} in ${slug}`);
    return c.json({ comment: updated });
  });

  app.delete("/api/decks/:slug/comments/:id", auth.requireAuth, async (c) => {
    const slug = c.req.param("slug");
    const id = c.req.param("id");
    const deleted = await store.deleteComment(slug, id);
    if (!deleted) {
      return c.json({ error: "Deck or comment not found" }, 404);
    }
    scheduleGitCommit(store.dataDir, `Delete comment ${id} in ${slug}`);
    return c.json({ ok: true, id });
  });

  // --- Assets ---

  app.get("/api/decks/:slug/assets", async (c) => {
    const slug = c.req.param("slug");
    const manifest = await store.getDeckManifest(slug);
    if (!manifest) {
      return c.json({ error: "Deck not found" }, 404);
    }
    if (!auth.canViewDeck(manifest, c)) {
      return c.json({ error: "Unauthorized" }, 401);
    }
    const details = (await store.listAssetDetails(slug)) ?? [];
    return c.json({
      assets: details.map((asset) => ({ ...asset, url: `/decks/${slug}/assets/${asset.filename}` })),
    });
  });

  app.post("/api/decks/:slug/assets", auth.requireAuth, async (c) => {
    const slug = c.req.param("slug");
    const manifest = await store.getDeckManifest(slug);
    if (!manifest) {
      return c.json({ error: "Deck not found" }, 404);
    }
    const file = await readMultipartFile(c, MAX_ASSET_BYTES);
    const saved = await uploadAsset(store, slug, file.name, file.bytes);
    if (!saved) {
      return c.json({ error: "Deck not found" }, 404);
    }
    scheduleGitCommit(store.dataDir, `Upload asset ${saved.filename} to ${slug}`);
    return c.json({ ok: true, ...saved }, 201);
  });

  app.delete("/api/decks/:slug/assets/:filename", auth.requireAuth, async (c) => {
    const slug = c.req.param("slug");
    const filename = c.req.param("filename");
    const deleted = await store.deleteAsset(slug, filename);
    if (!deleted) {
      return c.json({ error: "Deck or asset not found" }, 404);
    }
    scheduleGitCommit(store.dataDir, `Delete asset ${filename} from ${slug}`);
    return c.json({ ok: true, slug, filename });
  });

  app.get("/decks/:slug/assets/:filename", async (c) => {
    const slug = c.req.param("slug");
    const filename = c.req.param("filename");
    const manifest = await store.getDeckManifest(slug);
    if (!manifest) {
      return c.json({ error: "Deck not found" }, 404);
    }
    if (!auth.canViewDeck(manifest, c)) {
      return c.json({ error: "Unauthorized" }, 401);
    }
    const asset = await store.readAsset(slug, filename);
    if (!asset) {
      return c.json({ error: "Asset not found" }, 404);
    }
    const total = asset.data.byteLength;
    const baseHeaders = {
      "Content-Type": asset.mimeType,
      "Cache-Control": "private, max-age=300",
      "Accept-Ranges": "bytes",
    };
    // Byte ranges: Safari only plays <video> when the server answers them.
    const range = c.req.header("range")?.match(/^bytes=(\d*)-(\d*)$/);
    if (range && (range[1] || range[2])) {
      let start: number;
      let end: number;
      if (range[1]) {
        start = Number(range[1]);
        end = range[2] ? Math.min(Number(range[2]), total - 1) : total - 1;
      } else {
        start = Math.max(total - Number(range[2]), 0);
        end = total - 1;
      }
      if (start > end || start >= total) {
        return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${total}` } });
      }
      return new Response(new Uint8Array(asset.data.subarray(start, end + 1)), {
        status: 206,
        headers: {
          ...baseHeaders,
          "Content-Range": `bytes ${start}-${end}/${total}`,
          "Content-Length": String(end - start + 1),
        },
      });
    }
    return new Response(new Uint8Array(asset.data), { status: 200, headers: baseHeaders });
  });

  // --- Export & Sync ---

  app.get("/api/decks/:slug/export/html", async (c) => {
    const slug = c.req.param("slug");
    const manifest = await store.getDeckManifest(slug);
    if (!manifest) {
      return c.json({ error: "Deck not found" }, 404);
    }
    if (!auth.canViewDeck(manifest, c)) {
      return c.json({ error: "Unauthorized" }, 401);
    }
    const html = await buildStandaloneHtml(store, slug);
    if (!html) {
      return c.json({ error: "Deck not found" }, 404);
    }
    return new Response(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Disposition": `attachment; filename="${slug}.html"`,
      },
    });
  });

  app.get("/api/decks/:slug/sync/bundle", auth.requireAuth, async (c) => {
    const slug = c.req.param("slug");
    const bundle = await store.exportSyncBundle(slug);
    if (!bundle) {
      return c.json({ error: "Deck not found" }, 404);
    }
    return c.json(bundle);
  });

  app.post("/api/decks/:slug/sync/import", auth.requireAuth, async (c) => {
    const slug = c.req.param("slug");
    const body = await readJsonBody(c);
    const imported = await store.importSyncBundle(slug, body);
    scheduleGitCommit(store.dataDir, `Import sync bundle for ${slug}`);
    return c.json(imported);
  });

  // --- Validation & Import ---

  app.get("/api/decks/:slug/check", auth.requireAuth, async (c) => {
    const result = await checkDeckOnServer(store, c.req.param("slug"));
    if (!result) {
      return c.json({ error: "Deck not found" }, 404);
    }
    return c.json(result);
  });

  app.post("/api/import/html", auth.requireAuth, async (c) => {
    const body = parseBody(ImportHtmlBodySchema, await readJsonBody(c));
    const imported = await importHtmlDeckFromString(store, body);
    scheduleGitCommit(store.dataDir, `Import HTML deck ${imported.manifest.slug}`);
    return c.json(imported, 201);
  });

  app.post("/api/import/pptx-theme", auth.requireAuth, async (c) => {
    const file = await readMultipartFile(c, MAX_IMPORT_BYTES);
    const name = typeof file.fields.name === "string" ? file.fields.name : "";
    const label = typeof file.fields.label === "string" && file.fields.label ? file.fields.label : undefined;
    const imported = await importPptxThemeFromBytes(store, { name, label, bytes: file.bytes });
    scheduleGitCommit(store.dataDir, `Import PPTX theme ${imported.manifest.name}`);
    return c.json(imported, 201);
  });

  // --- MCP Streamable HTTP ---

  app.all("/mcp", auth.requireMcpAuth, async (c) => {
    return handleMcpRequest(c.req.raw, store);
  });

  // --- Unknown API / Deck Asset Routes (never fall back to SPA) ---

  app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));
  app.all("/decks/*", (c) => c.json({ error: "Not found" }, 404));

  // --- Static Client & SPA Fallback ---

  app.get("/assets/*", async (c) => {
    if (!clientDir) {
      return c.json({ error: "Not found" }, 404);
    }
    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(c.req.path);
    } catch {
      return c.json({ error: "Invalid path" }, 400);
    }
    if (decodedPath.includes("..") || decodedPath.includes("\\") || decodedPath.includes("\0")) {
      return c.json({ error: "Path traversal rejected" }, 400);
    }
    const relInsideAssets = decodedPath.replace(/^\/+assets\/?/, "");
    if (!relInsideAssets) {
      return c.json({ error: "Not found" }, 404);
    }
    const assetsRoot = safeResolve(clientDir, "assets");
    const absPath = safeResolve(assetsRoot, relInsideAssets);
    const res = await tryServeFile(absPath);
    return res ?? c.json({ error: "Not found" }, 404);
  });

  app.get("*", async (c) => {
    if (!clientDir) {
      return c.text("DeckMaster API server running. Build client with `npm run build:client`.", 404);
    }
    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(c.req.path);
    } catch {
      return c.json({ error: "Invalid path" }, 400);
    }
    if (decodedPath.includes("..") || decodedPath.includes("\\") || decodedPath.includes("\0")) {
      return c.json({ error: "Path traversal rejected" }, 400);
    }
    const relPath = decodedPath.replace(/^\/+/, "");
    if (relPath) {
      const staticPath = safeResolve(clientDir, relPath);
      const staticRes = await tryServeFile(staticPath);
      if (staticRes) return staticRes;
    }

    const indexPath = safeResolve(clientDir, "index.html");
    const indexRes = await tryServeFile(indexPath);
    return indexRes ?? c.text("Client build not found", 404);
  });

  return app;
}
