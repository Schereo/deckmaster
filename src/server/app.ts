import fs from "node:fs/promises";
import path from "node:path";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { streamSSE } from "hono/streaming";
import type { Context } from "hono";
import { z } from "zod";
import {
  type DeckAccessRole,
  type DeckManifest,
  CollaboratorRoleSchema,
  DeckBrandSchema,
  DeckVisibilitySchema,
  InviteLocaleSchema,
  SlideIdSchema,
  ThemeNameSchema,
} from "../shared/schema.js";
import { formatCommentsAsMarkdown, mimeTypeForFilename, slugify } from "../shared/utils.js";
import { type AuthConfigOptions, type DeckAccessResult, createAuthService } from "./auth.js";
import { CollabHub } from "./collab.js";
import { buildStandaloneHtml } from "./export-html.js";
import { scheduleGitCommit } from "./git-sync.js";
import { getMailStatus, renderInviteEmail, sendMail } from "./mailer.js";
import { CodexError, createCodexRunnerFromEnv } from "./codex.js";
import { ASPECT_RATIOS, IMAGE_GEN_LIMITS, type ImageGenerator, createImageGenerator } from "./image-gen.js";
import { CODEX_TEXT_MODEL_ENV, WORDING_LIMITS, type WordingService, createWordingService } from "./wording.js";
import { handleMcpRequest } from "./mcp.js";
import {
  MAX_ASSET_BYTES,
  MAX_IMPORT_BYTES,
  checkDeckOnServer,
  generateDeckImage,
  improveDeckWording,
  improveText,
  importHtmlDeckFromString,
  importPptxThemeFromBytes,
  uploadAsset,
} from "./operations.js";
import { DeckStore, SlideConflictError, StoreError, safeResolve } from "./store.js";

export interface CreateAppOptions {
  dataDir: string;
  seedDir?: string;
  clientDir?: string;
  auth?: AuthConfigOptions;
  store?: DeckStore;
  collab?: CollabHub;
  /** Image generation backend; defaults to Codex configured from the environment. */
  imageGen?: ImageGenerator;
  /** Wording backend; defaults to Codex configured from the environment. */
  wording?: WordingService;
}

const ImproveWordingBodySchema = z.object({
  slideIds: z.array(SlideIdSchema).max(WORDING_LIMITS.maxSlides).optional(),
  instructions: z.string().max(WORDING_LIMITS.instructionsMax).optional(),
  includeNotes: z.boolean().optional(),
  apply: z.boolean().optional(),
});

const ImproveTextBodySchema = z.object({
  text: z.string().min(1).max(WORDING_LIMITS.textMax),
  context: z.string().max(WORDING_LIMITS.contextMax).optional(),
  instructions: z.string().max(WORDING_LIMITS.instructionsMax).optional(),
});

const GenerateImageBodySchema = z.object({
  prompt: z.string().min(1).max(IMAGE_GEN_LIMITS.promptMax),
  aspect: z.enum(ASPECT_RATIOS).optional(),
  filename: z.string().min(1).max(200).optional(),
  referenceAssets: z.array(z.string().min(1).max(200)).max(IMAGE_GEN_LIMITS.maxReferences).optional(),
});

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
  tags: z.array(z.string()).optional(),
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
  tags: z.array(z.string()).optional(),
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
  baseRevision: z.string().max(64).optional(),
});

const InviteCollaboratorBodySchema = z.object({
  email: z.string().trim().email().max(240),
  name: z.string().max(120).optional(),
  role: CollaboratorRoleSchema.default("editor"),
  locale: InviteLocaleSchema.default("en"),
  message: z.string().max(1000).optional(),
  expiresInDays: z.number().int().min(1).max(90).optional(),
  sendEmail: z.boolean().optional(),
});

const PreviewInviteEmailBodySchema = z.object({
  email: z.string().max(240).default("colleague@example.com"),
  name: z.string().max(120).optional(),
  role: CollaboratorRoleSchema.default("editor"),
  locale: InviteLocaleSchema.default("en"),
  message: z.string().max(1000).optional(),
});

const UpdateCollaboratorBodySchema = z.object({
  role: CollaboratorRoleSchema,
});

const ResendCollaboratorBodySchema = z.object({
  locale: InviteLocaleSchema.optional(),
  message: z.string().max(1000).optional(),
});

const AcceptInviteBodySchema = z.object({
  slug: z.string().min(1).max(80),
  token: z.string().min(1).max(200),
  name: z.string().max(120).optional(),
});

const PresenceBodySchema = z.object({
  sessionId: z.string().min(1).max(120),
  slideId: SlideIdSchema.nullable().optional(),
  mode: z.enum(["viewing", "editing"]).optional(),
  leave: z.boolean().optional(),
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

function resolvePublicBaseUrl(c: Context): string {
  const configured = process.env.DECKMASTER_PUBLIC_URL?.trim();
  if (configured) return configured.replace(/\/$/, "");
  const proto = c.req.header("x-forwarded-proto")?.split(",")[0]?.trim();
  const host = c.req.header("x-forwarded-host")?.split(",")[0]?.trim() || c.req.header("host")?.trim();
  if (host) {
    return `${proto || "http"}://${host}`;
  }
  try {
    return new URL(c.req.url).origin;
  } catch {
    return "http://localhost:3000";
  }
}

/**
 * A deck manifest as a given role may see it. The unlisted share token and the
 * admin's tags are for admins only, so every manifest that leaves the server
 * for another role, in a response or a live event, goes through here.
 */
export function manifestForRole<T extends DeckManifest | null | undefined>(
  manifest: T,
  role: DeckAccessResult["role"],
): T {
  if (!manifest || role === "admin") return manifest;
  return { ...manifest, shareToken: undefined, tags: [] };
}

/**
 * Builds the configured Hono application for DeckMaster's REST API, MCP
 * endpoint, collaboration SSE/invites, binary assets, and SPA client delivery.
 */
export function createApp(options: CreateAppOptions): Hono {
  const store = options.store ?? new DeckStore(options.dataDir, options.seedDir);
  const auth = createAuthService(options.auth);
  const collab = options.collab ?? new CollabHub();
  // Image generation and wording share one Codex runner: one queue, one login.
  const codex = createCodexRunnerFromEnv();
  const imageGen = options.imageGen ?? createImageGenerator(codex);
  const wording =
    options.wording ?? createWordingService(codex, { model: process.env[CODEX_TEXT_MODEL_ENV]?.trim() || undefined });
  const clientDir = options.clientDir ? path.resolve(options.clientDir) : undefined;
  const app = new Hono();

  const requireDeckRole = async (
    c: Context,
    slug: string,
    allowedRoles: DeckAccessRole[],
  ): Promise<{ access: DeckAccessResult } | { response: Response }> => {
    const manifest = await store.getDeckManifest(slug);
    if (!manifest) {
      return { response: c.json({ error: "Deck not found" }, 404) };
    }
    const access = await auth.resolveDeckAccess(slug, manifest, c, store);
    if (!access.allowed || access.role === "none") {
      return { response: c.json({ error: "Unauthorized" }, 401) };
    }
    if (!allowedRoles.includes(access.role)) {
      return { response: c.json({ error: "Forbidden for your role" }, 403) };
    }
    return { access };
  };

  app.onError((err, c) => {
    if (err instanceof CodexError) {
      return c.json({ error: err.message, code: err.code }, err.status as 400 | 429 | 502 | 503 | 504);
    }
    if (err instanceof SlideConflictError) {
      return c.json(
        { error: err.message, code: "SLIDE_CONFLICT", serverSlide: err.serverSlide },
        409,
      );
    }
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
    auth.clearCollaboratorCookie(c);
    return c.json({ ok: true });
  });

  // --- Invite Token Preview & Redemption (public, small JSON/query) ---

  app.use(
    "/api/invites/*",
    bodyLimit({ maxSize: 16 * 1024, onError: (c) => c.json({ error: "Payload too large" }, 413) }),
  );

  app.get("/api/invites/preview", async (c) => {
    const slug = (c.req.query("slug") || "").trim();
    const token = (c.req.query("token") || "").trim();
    if (!slug || !token) {
      return c.json({ error: "Missing invite slug or token" }, 400);
    }
    const manifest = await store.getDeckManifest(slug);
    if (!manifest) {
      return c.json({ error: "Invite not found or deck deleted" }, 404);
    }
    const collabRec = await store.findCollaboratorByToken(slug, token);
    if (!collabRec) {
      return c.json({ error: "Invite link is invalid, revoked, or expired" }, 404);
    }
    return c.json({
      ok: true,
      slug: manifest.slug,
      deckTitle: manifest.title,
      deckSubtitle: manifest.subtitle,
      slideCount: manifest.slides.length,
      role: collabRec.role,
      email: collabRec.email,
      name: collabRec.name,
      invitedBy: collabRec.invitedBy,
      locale: collabRec.locale,
      expiresAt: collabRec.expiresAt,
    });
  });

  app.post("/api/invites/accept", async (c) => {
    const body = parseBody(AcceptInviteBodySchema, await readJsonBody(c));
    const manifest = await store.getDeckManifest(body.slug);
    if (!manifest) {
      return c.json({ error: "Deck not found" }, 404);
    }
    const matched = await store.findCollaboratorByToken(body.slug, body.token);
    if (!matched) {
      return c.json({ error: "Invite link is invalid, revoked, or expired" }, 401);
    }
    const accepted = await store.markCollaboratorAccepted(body.slug, matched.id, body.name);
    if (!accepted) {
      return c.json({ error: "Invite could not be accepted" }, 404);
    }
    const exp = Date.parse(accepted.expiresAt);
    auth.grantCollaboratorCookie(c, {
      slug: body.slug,
      collabId: accepted.id,
      exp: Number.isFinite(exp) ? exp : Date.now() + 14 * 86_400_000,
    });
    return c.json({
      ok: true,
      slug: body.slug,
      role: accepted.role,
      actor: {
        actorId: accepted.id,
        name: accepted.name,
        email: accepted.email,
        color: accepted.color,
      },
      redirectUrl: accepted.role === "editor" ? `/${encodeURIComponent(body.slug)}?edit=1` : `/${encodeURIComponent(body.slug)}`,
    });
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
      return c.json({
        decks: allDecks.map((deck) => ({ ...deck, accessRole: "admin" as const })),
      });
    }

    const grants = auth.getCollaboratorGrants(c);
    const grantRoleBySlug = new Map<string, DeckAccessRole>();
    for (const g of grants) {
      const rec = await store.findCollaboratorById(g.slug, g.collabId);
      if (rec) {
        grantRoleBySlug.set(g.slug, rec.role);
      }
    }

    const visibleDecks = allDecks
      .filter((deck) => deck.visibility === "public" || grantRoleBySlug.has(deck.slug))
      .map((deck) => ({
        ...deck,
        shareToken: undefined,
        // Tags are the admin's own filing system, not part of the deck.
        tags: [],
        accessRole: grantRoleBySlug.get(deck.slug) ?? ("viewer" as const),
      }));
    return c.json({ decks: visibleDecks });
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
      tags: body.tags,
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
    const access = await auth.resolveDeckAccess(deck.manifest.slug, deck.manifest, c, store);
    if (!access.allowed || access.role === "none") {
      return c.json({ error: "Unauthorized" }, 401);
    }
    if (access.role !== "admin") {
      return c.json({
        ...deck,
        manifest: manifestForRole(deck.manifest, access.role),
        accessRole: access.role,
        ...(access.actor ? { currentActor: access.actor } : {}),
      });
    }
    return c.json({
      ...deck,
      accessRole: access.role,
      ...(access.actor ? { currentActor: access.actor } : {}),
    });
  });

  app.patch("/api/decks/:slug", async (c) => {
    const slug = c.req.param("slug");
    const gate = await requireDeckRole(c, slug, ["admin", "editor"]);
    if ("response" in gate) return gate.response;

    const raw = await readJsonBody(c);
    const { deckCss, ...patch } = parseBody(UpdateDeckBodySchema, raw);
    if (
      gate.access.role !== "admin" &&
      (patch.visibility !== undefined || patch.shareToken !== undefined || patch.regenerateShareToken !== undefined)
    ) {
      return c.json({ error: "Only admins may change deck visibility or share links" }, 403);
    }
    if (gate.access.role !== "admin" && patch.tags !== undefined) {
      return c.json({ error: "Only admins may change deck tags" }, 403);
    }

    const updated = await store.updateDeckManifest(slug, patch, deckCss);
    if (!updated) {
      return c.json({ error: "Deck not found" }, 404);
    }
    const sourceSessionId = c.req.header("x-collab-session") || undefined;
    collab.broadcast(updated.manifest.slug, "deck_updated", {
      manifest: updated.manifest,
      deckCss: updated.deckCss,
      themeCss: updated.themeCss,
      sourceSessionId,
    });
    scheduleGitCommit(store.dataDir, `Update deck ${slug}`);
    return c.json({ ...updated, manifest: manifestForRole(updated.manifest, gate.access.role) });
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

  // --- Collaborator Invites & Live Presence/SSE ---

  app.get("/api/decks/:slug/collaborators", auth.requireAuth, async (c) => {
    const slug = c.req.param("slug");
    const collaborators = await store.listCollaborators(slug);
    if (!collaborators) {
      return c.json({ error: "Deck not found" }, 404);
    }
    return c.json({
      collaborators,
      mailStatus: getMailStatus(),
    });
  });

  app.post("/api/decks/:slug/collaborators/preview-email", auth.requireAuth, async (c) => {
    const slug = c.req.param("slug");
    const deck = await store.getDeckManifest(slug);
    if (!deck) {
      return c.json({ error: "Deck not found" }, 404);
    }
    const body = parseBody(PreviewInviteEmailBodySchema, await readJsonBody(c));
    const baseUrl = resolvePublicBaseUrl(c);
    const inviterName = process.env.DECKMASTER_INVITER_NAME?.trim() || "Admin";
    const previewUrl = `${baseUrl}/${encodeURIComponent(deck.slug)}?invite=dm_inv_preview_token`;
    const rendered = renderInviteEmail({
      locale: body.locale,
      role: body.role,
      inviterName,
      recipientEmail: body.email,
      recipientName: body.name,
      deckTitle: deck.title,
      deckSubtitle: deck.subtitle,
      slideCount: deck.slides.length,
      inviteUrl: previewUrl,
      personalMessage: body.message,
      expiresInDays: 14,
    });
    return c.json({
      ...rendered,
      mailStatus: getMailStatus(),
    });
  });

  app.post("/api/decks/:slug/collaborators/invite", auth.requireAuth, async (c) => {
    const slug = c.req.param("slug");
    const manifest = await store.getDeckManifest(slug);
    if (!manifest) {
      return c.json({ error: "Deck not found" }, 404);
    }
    const body = parseBody(InviteCollaboratorBodySchema, await readJsonBody(c));
    const inviterName = process.env.DECKMASTER_INVITER_NAME?.trim() || "Admin";
    const created = await store.createCollaboratorInvite(slug, {
      email: body.email,
      name: body.name,
      role: body.role,
      invitedBy: inviterName,
      locale: body.locale,
      message: body.message,
      expiresInDays: body.expiresInDays,
    });
    if (!created) {
      return c.json({ error: "Deck not found" }, 404);
    }

    const baseUrl = resolvePublicBaseUrl(c);
    const inviteUrl = `${baseUrl}/${encodeURIComponent(manifest.slug)}?invite=${encodeURIComponent(created.inviteToken)}`;
    const rendered = renderInviteEmail({
      locale: created.collaborator.locale,
      role: created.collaborator.role,
      inviterName,
      recipientEmail: created.collaborator.email,
      recipientName: created.collaborator.name,
      deckTitle: manifest.title,
      deckSubtitle: manifest.subtitle,
      slideCount: manifest.slides.length,
      inviteUrl,
      personalMessage: created.collaborator.message,
      expiresInDays: body.expiresInDays ?? 14,
    });

    const mailStatus = getMailStatus();
    const shouldSend = body.sendEmail !== false && mailStatus.configured;
    const mailRes = shouldSend
      ? await sendMail({
          to: created.collaborator.email,
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text,
        })
      : { sent: false, provider: mailStatus.provider };

    return c.json(
      {
        collaborator: created.collaborator,
        inviteUrl,
        emailSent: mailRes.sent,
        mailProvider: mailRes.provider,
        mailError: mailRes.error,
        emailPreview: rendered,
      },
      201,
    );
  });

  app.post("/api/decks/:slug/collaborators/:id/resend", auth.requireAuth, async (c) => {
    const slug = c.req.param("slug");
    const id = c.req.param("id");
    const manifest = await store.getDeckManifest(slug);
    if (!manifest) {
      return c.json({ error: "Deck not found" }, 404);
    }
    const raw = await readJsonBody(c).catch(() => ({}));
    const body = parseBody(ResendCollaboratorBodySchema, raw ?? {});
    const rotated = await store.resendCollaboratorInvite(slug, id, body);
    if (!rotated) {
      return c.json({ error: "Collaborator not found" }, 404);
    }

    const inviterName = process.env.DECKMASTER_INVITER_NAME?.trim() || "Admin";
    const baseUrl = resolvePublicBaseUrl(c);
    const inviteUrl = `${baseUrl}/${encodeURIComponent(manifest.slug)}?invite=${encodeURIComponent(rotated.inviteToken)}`;
    const rendered = renderInviteEmail({
      locale: rotated.collaborator.locale,
      role: rotated.collaborator.role,
      inviterName,
      recipientEmail: rotated.collaborator.email,
      recipientName: rotated.collaborator.name,
      deckTitle: manifest.title,
      deckSubtitle: manifest.subtitle,
      slideCount: manifest.slides.length,
      inviteUrl,
      personalMessage: rotated.collaborator.message,
      expiresInDays: 14,
    });

    const mailStatus = getMailStatus();
    const mailRes = mailStatus.configured
      ? await sendMail({
          to: rotated.collaborator.email,
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text,
        })
      : { sent: false, provider: mailStatus.provider };

    return c.json({
      collaborator: rotated.collaborator,
      inviteUrl,
      emailSent: mailRes.sent,
      mailProvider: mailRes.provider,
      mailError: mailRes.error,
      emailPreview: rendered,
    });
  });

  app.patch("/api/decks/:slug/collaborators/:id", auth.requireAuth, async (c) => {
    const slug = c.req.param("slug");
    const id = c.req.param("id");
    const body = parseBody(UpdateCollaboratorBodySchema, await readJsonBody(c));
    const updated = await store.updateCollaboratorRole(slug, id, body.role);
    if (!updated) {
      return c.json({ error: "Collaborator not found" }, 404);
    }
    return c.json({ collaborator: updated });
  });

  app.delete("/api/decks/:slug/collaborators/:id", auth.requireAuth, async (c) => {
    const slug = c.req.param("slug");
    const id = c.req.param("id");
    const revoked = await store.revokeCollaborator(slug, id);
    if (!revoked) {
      return c.json({ error: "Collaborator not found" }, 404);
    }
    collab.broadcast(slug, "collaborator_revoked", { collaboratorId: id });
    return c.json({ ok: true, id });
  });

  app.get("/api/decks/:slug/collab/stream", async (c) => {
    const slug = c.req.param("slug");
    const gate = await requireDeckRole(c, slug, ["admin", "editor", "reviewer"]);
    if ("response" in gate) return gate.response;

    const sessionId = (c.req.query("sessionId") || "").trim();
    c.header("Cache-Control", "no-cache, no-transform");
    c.header("X-Accel-Buffering", "no");

    return streamSSE(c, async (stream) => {
      await stream.writeSSE({
        event: "presence",
        data: JSON.stringify({ users: collab.listPresence(slug) }),
      });

      let closed = false;
      // Events are broadcast once with the full manifest; each subscriber gets
      // the version its own role may see.
      const role = gate.access.role;
      const forThisSubscriber = (data: unknown): unknown => {
        if (role === "admin" || !data || typeof data !== "object" || !("manifest" in data)) {
          return data;
        }
        const payload = data as { manifest?: DeckManifest | null };
        return { ...payload, manifest: manifestForRole(payload.manifest, role) };
      };
      const unsubscribe = collab.subscribe(slug, (event, data) => {
        if (closed) return;
        void stream
          .writeSSE({
            event,
            data: JSON.stringify(forThisSubscriber(data)),
          })
          .catch(() => {
            closed = true;
          });
      });

      const keepAlive = setInterval(() => {
        if (closed) return;
        void stream.writeSSE({ event: "ping", data: "{}" }).catch(() => {
          closed = true;
        });
      }, 20_000);

      stream.onAbort(() => {
        closed = true;
        clearInterval(keepAlive);
        unsubscribe();
        if (sessionId) {
          collab.removePresence(slug, sessionId);
        }
      });

      await new Promise<void>((resolve) => {
        stream.onAbort(resolve);
      });
    });
  });

  app.post("/api/decks/:slug/collab/presence", async (c) => {
    const slug = c.req.param("slug");
    const gate = await requireDeckRole(c, slug, ["admin", "editor", "reviewer"]);
    if ("response" in gate) return gate.response;

    let rawJson: unknown;
    try {
      const text = await c.req.text();
      rawJson = text ? JSON.parse(text) : {};
    } catch {
      throw new StoreError(400, "Invalid JSON body");
    }
    const body = parseBody(PresenceBodySchema, rawJson);

    if (body.leave) {
      const users = collab.removePresence(slug, body.sessionId);
      return c.json({ ok: true, users });
    }

    const actor = gate.access.actor ?? {
      actorId: "admin",
      name: process.env.DECKMASTER_INVITER_NAME?.trim() || "Admin",
      color: "#0284c7",
    };
    const role: "admin" | "editor" | "reviewer" =
      gate.access.role === "admin" || gate.access.role === "editor" || gate.access.role === "reviewer"
        ? gate.access.role
        : "reviewer";

    const users = collab.upsertPresence(slug, {
      sessionId: body.sessionId,
      actorId: actor.actorId,
      name: actor.name,
      email: actor.email,
      role,
      color: actor.color,
      slideId: body.slideId ?? null,
      mode: role === "reviewer" ? "viewing" : body.mode ?? "viewing",
    });
    return c.json({ ok: true, users });
  });

  // --- Slides ---

  app.post("/api/decks/:slug/slides", async (c) => {
    const slug = c.req.param("slug");
    const gate = await requireDeckRole(c, slug, ["admin", "editor"]);
    if ("response" in gate) return gate.response;

    const raw = await readJsonBody(c);
    const body = parseBody(CreateSlideBodySchema, raw);
    const slide = await store.createSlide(slug, body);
    if (!slide) {
      return c.json({ error: "Deck not found" }, 404);
    }
    const manifest = await store.getDeckManifest(slug);
    collab.broadcast(slug, "slide_created", {
      slide,
      manifest,
      sourceSessionId: c.req.header("x-collab-session") || undefined,
    });
    scheduleGitCommit(store.dataDir, `Create slide ${slug}/${slide.id}`);
    return c.json({ slide, manifest: manifestForRole(manifest, gate.access.role) }, 201);
  });

  // MUST be registered before /:slideId so "reorder" is matched literally.
  app.put("/api/decks/:slug/slides/reorder", async (c) => {
    const slug = c.req.param("slug");
    const gate = await requireDeckRole(c, slug, ["admin", "editor"]);
    if ("response" in gate) return gate.response;

    const raw = await readJsonBody(c);
    const body = parseBody(ReorderSlidesBodySchema, raw);
    const manifest = await store.reorderSlides(slug, body.slideIds);
    if (!manifest) {
      return c.json({ error: "Deck not found" }, 404);
    }
    collab.broadcast(slug, "slides_reordered", {
      slides: manifest.slides,
      manifest,
      sourceSessionId: c.req.header("x-collab-session") || undefined,
    });
    scheduleGitCommit(store.dataDir, `Reorder slides in ${slug}`);
    return c.json({
      ok: true,
      slides: manifest.slides,
      manifest: manifestForRole(manifest, gate.access.role),
    });
  });

  app.get("/api/decks/:slug/slides/:slideId", async (c) => {
    const slug = c.req.param("slug");
    const slideId = c.req.param("slideId");
    const manifest = await store.getDeckManifest(slug);
    if (!manifest) {
      return c.json({ error: "Deck not found" }, 404);
    }
    const access = await auth.resolveDeckAccess(manifest.slug, manifest, c, store);
    if (!access.allowed) {
      return c.json({ error: "Unauthorized" }, 401);
    }
    const slide = await store.getSlide(slug, slideId);
    if (!slide) {
      return c.json({ error: "Slide not found" }, 404);
    }
    return c.json(slide);
  });

  app.put("/api/decks/:slug/slides/:slideId", async (c) => {
    const slug = c.req.param("slug");
    const slideId = c.req.param("slideId");
    const gate = await requireDeckRole(c, slug, ["admin", "editor"]);
    if ("response" in gate) return gate.response;

    const raw = await readJsonBody(c);
    const body = parseBody(UpsertSlideBodySchema, raw);
    const slide = await store.upsertSlide(slug, slideId, body);
    if (!slide) {
      return c.json({ error: "Deck not found" }, 404);
    }
    const manifest = await store.getDeckManifest(slug);
    collab.broadcast(slug, "slide_updated", {
      slide,
      manifest,
      sourceSessionId: c.req.header("x-collab-session") || undefined,
    });
    scheduleGitCommit(store.dataDir, `Upsert slide ${slug}/${slideId}`);
    return c.json({ slide, manifest: manifestForRole(manifest, gate.access.role) });
  });

  app.delete("/api/decks/:slug/slides/:slideId", async (c) => {
    const slug = c.req.param("slug");
    const slideId = c.req.param("slideId");
    const gate = await requireDeckRole(c, slug, ["admin", "editor"]);
    if ("response" in gate) return gate.response;

    const deleted = await store.deleteSlide(slug, slideId);
    if (!deleted) {
      return c.json({ error: "Deck or slide not found" }, 404);
    }
    const manifest = await store.getDeckManifest(slug);
    collab.broadcast(slug, "slide_deleted", {
      slideId,
      manifest,
      sourceSessionId: c.req.header("x-collab-session") || undefined,
    });
    scheduleGitCommit(store.dataDir, `Delete slide ${slug}/${slideId}`);
    return c.json({ ok: true, slug, slideId, manifest: manifestForRole(manifest, gate.access.role) });
  });

  // --- Comments ---

  app.get("/api/decks/:slug/comments", async (c) => {
    const slug = c.req.param("slug");
    const manifest = await store.getDeckManifest(slug);
    if (!manifest) {
      return c.json({ error: "Deck not found" }, 404);
    }
    const access = await auth.resolveDeckAccess(manifest.slug, manifest, c, store);
    if (!access.allowed) {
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

  app.post("/api/decks/:slug/comments", async (c) => {
    const slug = c.req.param("slug");
    const gate = await requireDeckRole(c, slug, ["admin", "editor", "reviewer"]);
    if ("response" in gate) return gate.response;

    const raw = await readJsonBody(c);
    const body = parseBody(AddCommentBodySchema, raw);
    const comment = await store.addComment(slug, {
      ...body,
      author: body.author?.trim() || gate.access.actor?.name,
    });
    if (!comment) {
      return c.json({ error: "Deck not found" }, 404);
    }
    collab.broadcast(slug, "comment_added", {
      comment,
      sourceSessionId: c.req.header("x-collab-session") || undefined,
    });
    scheduleGitCommit(store.dataDir, `Add comment on ${slug}/${comment.slideId}`);
    return c.json({ comment }, 201);
  });

  app.patch("/api/decks/:slug/comments/:id", async (c) => {
    const slug = c.req.param("slug");
    const id = c.req.param("id");
    const gate = await requireDeckRole(c, slug, ["admin", "editor", "reviewer"]);
    if ("response" in gate) return gate.response;

    const raw = await readJsonBody(c);
    const body = parseBody(UpdateCommentBodySchema, raw);
    const updated = await store.updateComment(slug, id, body);
    if (!updated) {
      return c.json({ error: "Deck or comment not found" }, 404);
    }
    collab.broadcast(slug, "comment_updated", {
      comment: updated,
      sourceSessionId: c.req.header("x-collab-session") || undefined,
    });
    scheduleGitCommit(store.dataDir, `Update comment ${id} in ${slug}`);
    return c.json({ comment: updated });
  });

  app.delete("/api/decks/:slug/comments/:id", async (c) => {
    const slug = c.req.param("slug");
    const id = c.req.param("id");
    const gate = await requireDeckRole(c, slug, ["admin", "editor", "reviewer"]);
    if ("response" in gate) return gate.response;

    if (gate.access.role === "reviewer") {
      const existing = ((await store.listComments(slug)) ?? []).find((cm) => cm.id === id);
      if (!existing) {
        return c.json({ error: "Deck or comment not found" }, 404);
      }
      if (existing.author !== gate.access.actor?.name) {
        return c.json({ error: "Reviewers can only delete their own comments" }, 403);
      }
    }

    const deleted = await store.deleteComment(slug, id);
    if (!deleted) {
      return c.json({ error: "Deck or comment not found" }, 404);
    }
    collab.broadcast(slug, "comment_deleted", {
      id,
      sourceSessionId: c.req.header("x-collab-session") || undefined,
    });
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
    const access = await auth.resolveDeckAccess(manifest.slug, manifest, c, store);
    if (!access.allowed) {
      return c.json({ error: "Unauthorized" }, 401);
    }
    const details = (await store.listAssetDetails(slug)) ?? [];
    return c.json({
      assets: details.map((asset) => ({ ...asset, url: `/decks/${slug}/assets/${asset.filename}` })),
    });
  });

  app.post("/api/decks/:slug/assets", async (c) => {
    const slug = c.req.param("slug");
    const gate = await requireDeckRole(c, slug, ["admin", "editor"]);
    if ("response" in gate) return gate.response;

    const file = await readMultipartFile(c, MAX_ASSET_BYTES);
    const saved = await uploadAsset(store, slug, file.name, file.bytes);
    if (!saved) {
      return c.json({ error: "Deck not found" }, 404);
    }
    scheduleGitCommit(store.dataDir, `Upload asset ${saved.filename} to ${slug}`);
    return c.json({ ok: true, ...saved }, 201);
  });

  // Admin/API token only: images spend the server's ChatGPT/Codex quota.
  app.post("/api/decks/:slug/assets/generate", auth.requireAuth, async (c) => {
    const slug = c.req.param("slug");
    const body = parseBody(GenerateImageBodySchema, await readJsonBody(c));
    const saved = await generateDeckImage(store, imageGen, slug, { ...body, signal: c.req.raw.signal });
    if (!saved) {
      return c.json({ error: "Deck not found" }, 404);
    }
    scheduleGitCommit(store.dataDir, `Generate image ${saved.filename} for ${slug}`);
    return c.json({ ok: true, ...saved }, 201);
  });

  app.get("/api/image-generation/status", auth.requireAuth, (c) => c.json(imageGen.status()));
  app.get("/api/codex/status", auth.requireAuth, (c) => c.json(imageGen.status()));

  // Wording with Codex. Admin/API token only: it spends the server's ChatGPT/Codex quota.
  app.post("/api/decks/:slug/wording", auth.requireAuth, async (c) => {
    const slug = c.req.param("slug");
    const body = parseBody(ImproveWordingBodySchema, await readJsonBody(c));
    const result = await improveDeckWording(store, wording, slug, { ...body, signal: c.req.raw.signal });
    if (!result) {
      return c.json({ error: "Deck not found" }, 404);
    }
    const manifest = result.appliedSlides.length ? await store.getDeckManifest(slug) : null;
    for (const slide of result.appliedSlides) collab.broadcast(slug, "slide_updated", { slide, manifest });
    if (result.appliedSlides.length) {
      scheduleGitCommit(store.dataDir, `Improve wording of ${result.appliedSlides.length} slide(s) in ${slug}`);
    }
    const { appliedSlides: _applied, ...payload } = result;
    return c.json({ ok: true, applied: result.appliedSlides.length, ...payload });
  });

  app.post("/api/wording", auth.requireAuth, async (c) => {
    const body = parseBody(ImproveTextBodySchema, await readJsonBody(c));
    return c.json({ ok: true, ...(await improveText(wording, { ...body, signal: c.req.raw.signal })) });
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
    const access = await auth.resolveDeckAccess(manifest.slug, manifest, c, store);
    if (!access.allowed) {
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
      // Assets are uploaded by collaborators. An SVG opened directly is a
      // document on this origin and would run its scripts with the viewer's
      // session. `sandbox` gives it an opaque origin and no scripts; images,
      // fonts and video embedded in slides are unaffected by it.
      "Content-Security-Policy": "sandbox",
      "X-Content-Type-Options": "nosniff",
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
    const access = await auth.resolveDeckAccess(manifest.slug, manifest, c, store);
    if (!access.allowed) {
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
        // The file carries authored slide HTML and its own player script. It is
        // a download, but should a browser ever render it from this origin, it
        // runs without access to it.
        "Content-Security-Policy": "sandbox allow-scripts allow-popups",
        "X-Content-Type-Options": "nosniff",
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
    collab.broadcast(imported.manifest.slug, "sync_imported", {
      slug: imported.manifest.slug,
      manifest: imported.manifest,
    });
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
    return handleMcpRequest(c.req.raw, store, collab, { imageGen, wording });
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
