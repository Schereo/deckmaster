import fs from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { Hono } from "hono";
import { type SSEStreamingApi, streamSSE } from "hono/streaming";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { z } from "zod";
import {
  type DeckAccessRole,
  type DeckManifest,
  type InlineComment,
  AssetFilenameSchema,
  CollaboratorRoleSchema,
  CommentStylesSchema,
  DeckBrandSchema,
  DeckVisibilitySchema,
  InviteLocaleSchema,
  SlideIdSchema,
  ThemeNameSchema,
} from "../shared/schema.js";
import {
  hasShareMarkers,
  isBlankSlideHtml,
  redactSlideHtml,
  shareVariantAssets,
  toShareVariant,
} from "../shared/share-variant.js";
import { ADMIN_ACTOR_ID } from "../shared/presence.js";
import { formatCommentsAsMarkdown, mimeTypeForFilename, slugify } from "../shared/utils.js";
import { type AuthConfigOptions, type DeckAccessResult, createAuthService, extractBearerToken } from "./auth.js";
import { CollabHub, presencePayload } from "./collab.js";
import { readDecktronEnv } from "./env.js";
import { buildStandaloneHtmlChunks, streamChunks } from "./export-html.js";
import {
  FailureThrottle,
  QueueFullError,
  SlotQueue,
  type ThrottleOptions,
  bodyWasTooLarge,
  clientAddress,
  limitRequestBodies,
  rejectCrossSiteCookieWrites,
  trustProxyHopsFromEnv,
} from "./guards.js";
import { scheduleGitCommit } from "./git-sync.js";
import { getMailStatus, renderInviteEmail, sendMail } from "./mailer.js";
import { CodexError, createCodexRunnerFromEnv } from "./codex.js";
import { ASPECT_RATIOS, IMAGE_GEN_LIMITS, type ImageGenerator, createImageGenerator } from "./image-gen.js";
import { CODEX_TEXT_MODEL_ENV, WORDING_LIMITS, type WordingService, createWordingService } from "./wording.js";
import { manifestForRole } from "./access.js";
import {
  type AgentIdentity,
  adminAgentIdentity,
  agentIdentityFromRequest,
  collaboratorAgentIdentity,
} from "./agent-identity.js";
import { ADMIN_MCP_ACCESS, type McpAccess, handleMcpRequest } from "./mcp.js";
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
import {
  ADMIN_AGENT_TOKEN_PREFIX,
  AGENT_TOKEN_PREFIX,
  DeckStore,
  SlideConflictError,
  StoreError,
  safeResolve,
} from "./store.js";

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
  /**
   * Reverse proxies in front of the server that append the client address to
   * X-Forwarded-For. Default: DECKTRON_TRUST_PROXY (0, i.e. use the socket
   * address and ignore X-Forwarded-For).
   */
  trustProxyHops?: number;
  /** Overrides for the failed-login throttle (tests). */
  loginThrottle?: Partial<ThrottleOptions>;
  /** Overrides for the failed-invite throttle (tests). */
  inviteThrottle?: Partial<ThrottleOptions>;
  /** Concurrency for HTML exports (tests). */
  exportQueue?: SlotQueue;
}

/**
 * Failed admin logins: 10 free per 15 minutes (a person mistyping never gets
 * near that), then 1 s, 2 s, 4 s … waits, never longer than 60 s, so the real
 * admin is never locked out for long. Browsers that signed in before are
 * counted on their own (see auth.issueDeviceCookie).
 */
const LOGIN_THROTTLE: ThrottleOptions = {
  freeFailures: 10,
  windowMs: 15 * 60_000,
  baseDelayMs: 1_000,
  maxDelayMs: 60_000,
  maxKeys: 10_000,
};

/**
 * Failed invite previews/redemptions. Invite tokens are 192-bit random, so
 * this is hygiene, not the defence; it is lenient so invitees behind a shared
 * address are not held up: 20 free failures, then at most 30 s.
 */
const INVITE_THROTTLE: ThrottleOptions = {
  freeFailures: 20,
  windowMs: 15 * 60_000,
  baseDelayMs: 1_000,
  maxDelayMs: 30_000,
  maxKeys: 10_000,
};

/**
 * HTML exports build the whole deck (slides plus inlined assets) in memory.
 * Two run at a time; up to 64 more wait in line instead of being refused.
 * Exports are occasional downloads, so a queue is rarely even used.
 */
const MAX_CONCURRENT_EXPORTS = 2;
const MAX_QUEUED_EXPORTS = 64;
/** An export whose client has not read anything for this long is dropped. */
const EXPORT_STALL_MS = 30_000;

/** A stream that should close is given this long to deliver what is queued. */
const SSE_CLOSE_GRACE_MS = 5_000;
const sseEncoder = new TextEncoder();
const SSE_PING_FRAME = sseEncoder.encode("event: ping\ndata: {}\n\n");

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
  // Optional: "Create link only" needs no address; sending by email does.
  email: z.union([z.literal(""), z.string().trim().email().max(240)]).optional(),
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

const CreateAdminAgentTokenBodySchema = z.object({
  name: z.string().max(120).default(""),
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

/** Longer idle times are reported as this; nobody needs "last active 3 weeks ago" to the minute. */
const PRESENCE_MAX_IDLE_MS = 7 * 24 * 60 * 60 * 1000;

const PresenceBodySchema = z.object({
  sessionId: z.string().min(1).max(120),
  slideId: SlideIdSchema.nullable().optional(),
  mode: z.enum(["viewing", "editing"]).optional(),
  /** Milliseconds since the person last typed, clicked or scrolled in this tab. */
  idleMs: z.number().min(0).max(PRESENCE_MAX_IDLE_MS).optional(),
  /** The tab is in the background. */
  hidden: z.boolean().optional(),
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
  computedStyles: CommentStylesSchema.optional(),
  xPct: z.number().min(0).max(100).optional(),
  yPct: z.number().min(0).max(100).optional(),
  /** Honoured for the admin only; collaborators always post under their own name. */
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
    if (bodyWasTooLarge(c)) throw new StoreError(413, "Payload too large");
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
    if (bodyWasTooLarge(c)) throw new StoreError(413, "Payload too large");
    throw new StoreError(400, "Invalid JSON body");
  }
}

/** True when `actorId` wrote `comment`. Comments from before authorId existed belong to no collaborator. */
function ownsComment(comment: InlineComment, actorId: string | undefined): boolean {
  return Boolean(actorId) && comment.authorId === actorId;
}

const collabFrameCache = new WeakMap<object, Map<string, Uint8Array>>();

/**
 * One server-sent event, encoded once per broadcast and role class and then
 * shared by every subscriber's stream (the bytes are never copied per
 * subscriber). Non-admins get the manifest without admin-only fields.
 */
function encodeCollabFrame(event: string, data: unknown, role: DeckAccessResult["role"]): Uint8Array {
  const isObject = typeof data === "object" && data !== null;
  const scrub = role !== "admin" && isObject && "manifest" in data;
  const key = `${event}:${scrub ? "scrubbed" : "full"}`;
  const cached = isObject ? collabFrameCache.get(data)?.get(key) : undefined;
  if (cached) return cached;
  const payload = scrub
    ? { ...data, manifest: manifestForRole((data as { manifest?: DeckManifest | null }).manifest, role) }
    : data;
  const frame = sseEncoder.encode(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
  if (isObject) {
    const entry = collabFrameCache.get(data) ?? new Map<string, Uint8Array>();
    entry.set(key, frame);
    collabFrameCache.set(data, entry);
  }
  return frame;
}

/** Closes a stream after what is queued has been sent; false if that took longer than `ms`. */
async function closeStreamWithin(stream: SSEStreamingApi, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
    timer.unref?.();
  });
  const result = await Promise.race([stream.close().then(() => true as const), timedOut]);
  if (timer) clearTimeout(timer);
  return result;
}

/** Drops a response's connection outright (a client that stopped reading). */
function dropConnection(c: Context, stream?: SSEStreamingApi): void {
  stream?.abort();
  const outgoing = (c.env as { outgoing?: { destroy?: () => void; writableFinished?: boolean } } | undefined)
    ?.outgoing;
  if (outgoing && !outgoing.writableFinished) outgoing.destroy?.();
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
  const configured = readDecktronEnv("PUBLIC_URL")?.trim();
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
export { manifestForRole };

/**
 * Anonymous viewers (share link, public deck) always get the share version.
 * Signed-in users and collaborators ask for it with `?variant=share`.
 */
function wantsShareVariant(c: Context, role: DeckAccessResult["role"]): boolean {
  return role === "viewer" || c.req.query("variant") === "share";
}

/**
 * Builds the configured Hono application for Decktron's REST API, MCP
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
    options.wording ??
    createWordingService(codex, {
      model: (process.env[CODEX_TEXT_MODEL_ENV] || readDecktronEnv("CODEX_TEXT_MODEL"))?.trim() || undefined,
    });
  const clientDir = options.clientDir ? path.resolve(options.clientDir) : undefined;
  const trustProxyHops = options.trustProxyHops ?? trustProxyHopsFromEnv();
  const loginThrottle = new FailureThrottle({ ...LOGIN_THROTTLE, ...options.loginThrottle });
  const inviteThrottle = new FailureThrottle({ ...INVITE_THROTTLE, ...options.inviteThrottle });
  const exportQueue = options.exportQueue ?? new SlotQueue(MAX_CONCURRENT_EXPORTS, MAX_QUEUED_EXPORTS);
  const app = new Hono();

  const tooManyAttempts = (c: Context, seconds: number) =>
    c.json(
      { error: `Too many failed attempts. Try again in ${seconds} second${seconds === 1 ? "" : "s"}.` },
      429,
      { "Retry-After": String(seconds) },
    );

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
      return c.json({ error: err.message }, err.statusCode as ContentfulStatusCode);
    }
    if (err instanceof z.ZodError) {
      const msg = err.issues.map((i) => i.message).join("; ");
      return c.json({ error: msg || "Validation error" }, 400);
    }
    console.error("[server] Unhandled error:", err);
    return c.json({ error: "Internal server error" }, 500);
  });

  // Every request body has a per-route ceiling (guards.ts, BODY_LIMITS).
  app.use("*", limitRequestBodies((c) => c.json({ error: "Payload too large" }, 413)));
  // Login cookies only act on writes that come from this site itself.
  app.use("*", rejectCrossSiteCookieWrites((c) => auth.hasValidBearerToken(c)));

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

  app.post("/api/auth/login", async (c) => {
    // A browser that signed in before is throttled on its own, so failures
    // from anyone else at the same address cannot lock the admin out.
    const deviceId = auth.getDeviceId(c);
    const throttleKey = deviceId ? `device:${deviceId}` : `ip:${clientAddress(c, trustProxyHops)}`;
    const wait = loginThrottle.retryAfterSeconds(throttleKey);
    if (wait > 0) {
      return tooManyAttempts(c, wait);
    }
    const body = (await readJsonBody(c)) as { password?: unknown; token?: unknown };
    if (!body || typeof body !== "object" || !auth.verifyLogin({ password: body.password, token: body.token })) {
      if (loginThrottle.recordFailure(throttleKey)) {
        console.warn(`[auth] Repeated failed sign-ins from ${throttleKey}; further attempts are slowed down`);
      }
      return c.json({ error: "Invalid credentials" }, 401);
    }
    loginThrottle.recordSuccess(throttleKey);
    if (auth.authConfigured) {
      auth.setSessionCookie(c);
      if (!deviceId) auth.issueDeviceCookie(c);
    }
    return c.json({ ok: true });
  });

  app.post("/api/auth/logout", (c) => {
    auth.clearSessionCookie(c);
    auth.clearCollaboratorCookie(c);
    return c.json({ ok: true });
  });

  // --- Invite Token Preview & Redemption (public, small JSON/query) ---

  const inviteThrottleKey = (c: Context) => `ip:${clientAddress(c, trustProxyHops)}`;

  app.get("/api/invites/preview", async (c) => {
    const slug = (c.req.query("slug") || "").trim();
    const token = (c.req.query("token") || "").trim();
    if (!slug || !token) {
      return c.json({ error: "Missing invite slug or token" }, 400);
    }
    // A valid invite (192 random bits, not guessable) always goes through, so a
    // client failing on purpose behind a shared address cannot block invitees.
    // Failures wait, and while waiting they learn nothing about deck or token.
    const throttleKey = inviteThrottleKey(c);
    const manifest = await store.getDeckManifest(slug);
    const collabRec = manifest ? await store.findCollaboratorByToken(slug, token) : null;
    if (!manifest || !collabRec) {
      const wait = inviteThrottle.retryAfterSeconds(throttleKey);
      if (wait > 0) {
        return tooManyAttempts(c, wait);
      }
      inviteThrottle.recordFailure(throttleKey);
      return manifest
        ? c.json({ error: "Invite link is invalid, revoked, or expired" }, 404)
        : c.json({ error: "Invite not found or deck deleted" }, 404);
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
    // Same rule as the preview: a valid invite always goes through; only failures wait.
    const throttleKey = inviteThrottleKey(c);
    const body = parseBody(AcceptInviteBodySchema, await readJsonBody(c));
    const manifest = await store.getDeckManifest(body.slug);
    const matched = manifest ? await store.findCollaboratorByToken(body.slug, body.token) : null;
    if (!manifest || !matched) {
      const wait = inviteThrottle.retryAfterSeconds(throttleKey);
      if (wait > 0) {
        return tooManyAttempts(c, wait);
      }
      inviteThrottle.recordFailure(throttleKey);
      return manifest
        ? c.json({ error: "Invite link is invalid, revoked, or expired" }, 401)
        : c.json({ error: "Deck not found" }, 404);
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
    if (auth.isAuthenticated(c)) {
      const allDecks = await store.listDecks();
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

    // Only the decks this caller may see are read beyond their manifest.
    const visible = await store.listDecks({
      filter: (manifest) => manifest.visibility === "public" || grantRoleBySlug.has(manifest.slug),
    });
    const visibleDecks = visible.map((deck) => {
      const role = grantRoleBySlug.get(deck.slug);
      return {
        ...deck,
        shareToken: undefined,
        // Tags are the admin's own filing system, not part of the deck.
        tags: [],
        // Anonymous viewers only ever see the share version, previews included.
        author: role ? deck.author : "",
        firstSlideHtml:
          role || deck.firstSlideHtml === undefined ? deck.firstSlideHtml : redactSlideHtml(deck.firstSlideHtml),
        accessRole: role ?? ("viewer" as const),
      };
    });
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
    if (wantsShareVariant(c, access.role)) {
      // Read-only: the share version must never be loaded into the editor and saved back.
      const shared = toShareVariant(deck);
      return c.json({ ...shared, manifest: manifestForRole(shared.manifest, "viewer"), accessRole: "viewer" as const });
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
    collab.disconnectDeck(slug);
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
    const inviterName = readDecktronEnv("INVITER_NAME")?.trim() || "Admin";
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
    const mailStatus = getMailStatus();
    const shouldSend = body.sendEmail !== false && mailStatus.configured;
    if (shouldSend && !body.email) {
      return c.json({ error: "Enter an email address to send the invite, or create a link only." }, 400);
    }
    const inviterName = readDecktronEnv("INVITER_NAME")?.trim() || "Admin";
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

    const inviterName = readDecktronEnv("INVITER_NAME")?.trim() || "Admin";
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
    // A link-only invite has no address: the new link is shown instead of sent.
    const mailRes = mailStatus.configured && rotated.collaborator.email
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
    // Their open streams get the notice above, then close; reconnecting fails.
    collab.disconnectCollaborator(slug, id);
    return c.json({ ok: true, id });
  });

  // --- The admin's agent tokens (one per agent, instead of handing out the API token) ---

  app.get("/api/agent-tokens", auth.requireAuth, async (c) => {
    return c.json({ tokens: await store.listAdminAgentTokens() });
  });

  /** Shown once; the agent appears under `name`. */
  app.post("/api/agent-tokens", auth.requireAuth, async (c) => {
    const body = parseBody(CreateAdminAgentTokenBodySchema, await readJsonBody(c));
    return c.json(await store.createAdminAgentToken(body.name), 201);
  });

  app.delete("/api/agent-tokens/:id", auth.requireAuth, async (c) => {
    const revoked = await store.revokeAdminAgentToken(c.req.param("id"));
    if (!revoked) return c.json({ error: "Agent token not found" }, 404);
    return c.json({ ok: true });
  });

  // --- Own agent token (an invited person connects their AI agent) ---

  /** The invited person behind this request, for routes about their own agent. */
  const requireCollaborator = async (c: Context, slug: string) => {
    const gate = await requireDeckRole(c, slug, ["editor", "reviewer"]);
    if ("response" in gate) return gate;
    if (!gate.access.collaboratorId) return { response: c.json({ error: "Only invited people use agent tokens" }, 403) };
    return { collaboratorId: gate.access.collaboratorId };
  };

  app.get("/api/decks/:slug/agent-token", async (c) => {
    const slug = c.req.param("slug");
    const gate = await requireCollaborator(c, slug);
    if ("response" in gate) return gate.response;
    const record = await store.findCollaboratorById(slug, gate.collaboratorId);
    return c.json({ connected: Boolean(record?.agentTokenCreatedAt), createdAt: record?.agentTokenCreatedAt ?? null });
  });

  /** Creates the person's agent token, replacing (and so disconnecting) an earlier one. Shown once. */
  app.post("/api/decks/:slug/agent-token", async (c) => {
    const slug = c.req.param("slug");
    const gate = await requireCollaborator(c, slug);
    if ("response" in gate) return gate.response;
    const created = await store.createAgentToken(slug, gate.collaboratorId);
    if (!created) return c.json({ error: "Invitation not found" }, 404);
    return c.json(created, 201);
  });

  app.delete("/api/decks/:slug/agent-token", async (c) => {
    const slug = c.req.param("slug");
    const gate = await requireCollaborator(c, slug);
    if ("response" in gate) return gate.response;
    await store.revokeAgentToken(slug, gate.collaboratorId);
    return c.json({ ok: true });
  });

  /** The admin can disconnect an invited person's agent without revoking the person. */
  app.delete("/api/decks/:slug/collaborators/:id/agent-token", auth.requireAuth, async (c) => {
    const revoked = await store.revokeAgentToken(c.req.param("slug"), c.req.param("id"));
    if (!revoked) return c.json({ error: "No agent connected" }, 404);
    return c.json({ ok: true });
  });

  app.get("/api/decks/:slug/collab/stream", async (c) => {
    const slug = c.req.param("slug");
    const gate = await requireDeckRole(c, slug, ["admin", "editor", "reviewer"]);
    if ("response" in gate) return gate.response;

    const sessionId = (c.req.query("sessionId") || "").trim();
    const role = gate.access.role;
    const actorId = gate.access.actor?.actorId ?? ADMIN_ACTOR_ID;
    const collaboratorId = gate.access.collaboratorId;
    c.header("Cache-Control", "no-cache, no-transform");
    c.header("X-Accel-Buffering", "no");

    // Re-checked with every keep-alive ping: the stream ends once its owner's
    // access does (revoked, invite expired, signed out, deck deleted).
    const stillAllowed = async (): Promise<boolean> => {
      const manifest = await store.getDeckManifest(slug);
      if (!manifest) return false;
      const access = await auth.resolveDeckAccess(slug, manifest, c, store);
      if (!access.allowed) return false;
      if (role === "admin") return access.role === "admin";
      return (access.role === "editor" || access.role === "reviewer") && access.collaboratorId === collaboratorId;
    };

    return streamSSE(c, async (stream) => {
      type EndReason = "client" | "graceful" | "overflow";
      let ended: EndReason | null = null;
      let resolveEnded!: (reason: EndReason) => void;
      const endedPromise = new Promise<EndReason>((resolve) => {
        resolveEnded = resolve;
      });
      let unsubscribe = () => {};
      let keepAlive: ReturnType<typeof setInterval> | undefined;
      let pendingBytes = 0;

      const end = (reason: EndReason) => {
        if (ended) return;
        ended = reason;
        if (keepAlive) clearInterval(keepAlive);
        unsubscribe();
        if (sessionId) {
          collab.removePresence(slug, sessionId, actorId);
        }
        resolveEnded(reason);
      };

      // Writes are not awaited one by one, so a client that stops reading
      // would make them pile up. Count what is queued and drop the stream
      // once it is too far behind; an event on an empty queue always goes out.
      const deliver = (frame: Uint8Array) => {
        if (ended) return;
        if (pendingBytes > 0 && pendingBytes + frame.byteLength > collab.limits.maxBacklogBytes) {
          end("overflow");
          return;
        }
        pendingBytes += frame.byteLength;
        void stream.write(frame).then(() => {
          pendingBytes -= frame.byteLength;
        });
      };

      stream.onAbort(() => end("client"));

      await stream.writeSSE({
        event: "presence",
        data: JSON.stringify(presencePayload(collab.listPresence(slug))),
      });

      if (!ended) {
        unsubscribe = collab.subscribe(slug, (event, data) => deliver(encodeCollabFrame(event, data, role)), {
          actorId,
          collaboratorId,
          close: () => end("graceful"),
        });
        keepAlive = setInterval(() => {
          deliver(SSE_PING_FRAME);
          void stillAllowed().then(
            (allowed) => {
              if (!allowed) end("graceful");
            },
            () => undefined, // A transient read error is no reason to drop the stream.
          );
        }, collab.limits.keepAliveMs);
        keepAlive.unref?.();
      }

      const reason = await endedPromise;
      if (reason === "graceful") {
        if (!(await closeStreamWithin(stream, SSE_CLOSE_GRACE_MS))) dropConnection(c, stream);
      } else if (reason === "overflow") {
        dropConnection(c, stream);
      }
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
      if (bodyWasTooLarge(c)) throw new StoreError(413, "Payload too large");
      throw new StoreError(400, "Invalid JSON body");
    }
    const body = parseBody(PresenceBodySchema, rawJson);

    const actor = gate.access.actor ?? {
      actorId: ADMIN_ACTOR_ID,
      name: readDecktronEnv("INVITER_NAME")?.trim() || "Admin",
      color: "#0284c7",
    };

    if (body.leave) {
      // Only one's own sessions can be ended.
      const users = collab.removePresence(slug, body.sessionId, actor.actorId);
      return c.json({ ok: true, ...presencePayload(users) });
    }

    const role: "admin" | "editor" | "reviewer" =
      gate.access.role === "admin" || gate.access.role === "editor" || gate.access.role === "reviewer"
        ? gate.access.role
        : "reviewer";

    // No email: presence reaches every collaborator, emails are for the admin.
    const users = collab.upsertPresence(slug, {
      sessionId: body.sessionId,
      actorId: actor.actorId,
      name: actor.name,
      role,
      color: actor.color,
      slideId: body.slideId ?? null,
      mode: role === "reviewer" ? "viewing" : body.mode ?? "viewing",
      // Whole seconds: enough for "active 3 min ago", and no finer trace of anyone's typing.
      ...(body.idleMs === undefined
        ? {}
        : { lastActiveAt: new Date(Math.floor((Date.now() - body.idleMs) / 1000) * 1000).toISOString() }),
      ...(body.hidden ? { hidden: true } : {}),
    });
    if (!users) {
      return c.json({ error: "This presence session belongs to someone else" }, 403);
    }
    return c.json({ ok: true, ...presencePayload(users) });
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
    if (wantsShareVariant(c, access.role)) {
      const html = redactSlideHtml(slide.html);
      if (isBlankSlideHtml(html)) {
        return c.json({ error: "Slide not found" }, 404);
      }
      return c.json({ ...slide, html, notes: "" });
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
    const comments = wantsShareVariant(c, access.role) ? [] : ((await store.listComments(slug)) ?? []);
    if (c.req.query("format") === "markdown") {
      return c.text(formatCommentsAsMarkdown(slug, comments, manifest.slides), 200, {
        "Content-Type": "text/markdown; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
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
    // The admin may sign comments with any name (the composer's name field,
    // agents, scripts). Collaborators always post as themselves.
    const isAdmin = gate.access.role === "admin";
    const actor = gate.access.actor;
    const comment = await store.addComment(slug, {
      ...body,
      author: isAdmin ? body.author?.trim() || actor?.name : actor?.name,
      authorId: actor?.actorId ?? (isAdmin ? ADMIN_ACTOR_ID : undefined),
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
    const actorId = gate.access.actor?.actorId;
    // Anyone on the deck may resolve or reopen a comment (the review panel
    // offers that to every role); only its author or the admin may reword it.
    const updated = await store.updateComment(slug, id, body, (existing) => {
      if (gate.access.role === "admin") return;
      if (body.body !== undefined && body.body !== existing.body && !ownsComment(existing, actorId)) {
        throw new StoreError(403, "You can only edit the text of your own comments");
      }
    });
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

    // Reviewers delete only what they wrote, judged by the server-set authorId,
    // never by the display name. Editors and the admin manage all feedback.
    const actorId = gate.access.actor?.actorId;
    const deleted = await store.deleteComment(slug, id, (existing) => {
      if (gate.access.role === "reviewer" && !ownsComment(existing, actorId)) {
        throw new StoreError(403, "Reviewers can only delete their own comments");
      }
    });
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

  // The template library's sample images, for the previews in "Add slide".
  app.get("/template-samples/:filename", async (c) => {
    const sample = await store.openTemplateSample(c.req.param("filename"));
    if (!sample) return c.json({ error: "Not found" }, 404);
    return new Response(new Uint8Array(sample.data), {
      headers: {
        "Content-Type": sample.mimeType,
        "Cache-Control": "public, max-age=86400",
        "Content-Security-Policy": "sandbox",
        "X-Content-Type-Options": "nosniff",
      },
    });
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
    // In a deck that marks private content, viewers get only what the share
    // version shows: an original screenshot behind a blurred copy, or an asset
    // no slide uses, could otherwise be fetched by anyone who guesses its
    // name. Invalid names fall through to openAsset, which rejects them.
    if (access.role === "viewer" && AssetFilenameSchema.safeParse(filename).success) {
      const deck = await store.getFullDeck(slug);
      if (deck && deck.slides.some((slide) => hasShareMarkers(slide.html)) && !shareVariantAssets(deck).has(filename)) {
        return c.json({ error: "Asset not found" }, 404);
      }
    }
    // Streamed from disk: memory per request stays at one read buffer, also
    // for a one-byte range of a large video.
    const asset = await store.openAsset(slug, filename);
    if (!asset) {
      return c.json({ error: "Asset not found" }, 404);
    }
    const total = asset.size;
    const fileBody = (start?: number, end?: number): ReadableStream<Uint8Array> | null => {
      if (c.req.method === "HEAD" || total === 0) {
        void asset.handle.close().catch(() => undefined);
        return null;
      }
      const stream = asset.handle.createReadStream(start === undefined ? {} : { start, end });
      return Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>;
    };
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
        await asset.handle.close().catch(() => undefined);
        return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${total}` } });
      }
      return new Response(fileBody(start, end), {
        status: 206,
        headers: {
          ...baseHeaders,
          "Content-Range": `bytes ${start}-${end}/${total}`,
          "Content-Length": String(end - start + 1),
        },
      });
    }
    // Same Content-Length a buffered body had.
    return new Response(fileBody(), {
      status: 200,
      headers: { ...baseHeaders, "Content-Length": String(total) },
    });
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
    const variant = wantsShareVariant(c, access.role) ? "share" : "full";
    // Anonymous viewers always get the share version; the file name only says so when it was asked for.
    const filename = c.req.query("variant") === "share" ? `${slug}-share.html` : `${slug}.html`;
    const headers = {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      // The file carries authored slide HTML and its own player script. It is
      // a download, but should a browser ever render it from this origin, it
      // runs without access to it.
      "Content-Security-Policy": "sandbox allow-scripts allow-popups",
      "X-Content-Type-Options": "nosniff",
    };
    if (c.req.method === "HEAD") {
      return new Response(null, { status: 200, headers });
    }

    // Exports wait their turn (see MAX_CONCURRENT_EXPORTS) and hold a slot
    // until the download is finished or stalls.
    let release: () => void;
    try {
      release = await exportQueue.acquire(c.req.raw.signal);
    } catch (err) {
      if (err instanceof QueueFullError) {
        return c.json({ error: "Too many exports in progress, try again shortly" }, 503, { "Retry-After": "10" });
      }
      return c.json({ error: "Export cancelled" }, 503); // The client went away while waiting.
    }
    let chunks: Array<string | Uint8Array> | null;
    try {
      chunks = await buildStandaloneHtmlChunks(store, slug, variant);
    } catch (err) {
      release();
      throw err;
    }
    if (!chunks) {
      release();
      return c.json({ error: "Deck not found" }, 404);
    }
    // Same Content-Length the whole-string response had, so downloads show progress.
    const length = chunks.reduce(
      (sum, chunk) => sum + (typeof chunk === "string" ? Buffer.byteLength(chunk, "utf8") : chunk.byteLength),
      0,
    );
    return new Response(streamChunks(chunks, { onDone: release, stallMs: EXPORT_STALL_MS }), {
      status: 200,
      headers: { ...headers, "Content-Length": String(length) },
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

  /**
   * Who calls /mcp: the admin with the API token or one of their agent
   * tokens, or an invited person's agent with their own agent token,
   * limited to that deck and role.
   */
  const mcpCaller = async (c: Context): Promise<{ access: McpAccess; agent: AgentIdentity } | null> => {
    const bearer = extractBearerToken(c);
    if (bearer?.startsWith(ADMIN_AGENT_TOKEN_PREFIX)) {
      const found = await store.findAdminAgentToken(bearer);
      if (!found) return null;
      return { access: ADMIN_MCP_ACCESS, agent: adminAgentIdentity(c.req.raw, found) };
    }
    if (bearer?.startsWith(AGENT_TOKEN_PREFIX)) {
      const found = await store.findCollaboratorByAgentToken(bearer);
      if (!found) return null;
      const person = found.collaborator;
      return {
        access: {
          kind: "collaborator",
          slug: found.slug,
          role: person.role,
          collaboratorId: person.id,
          name: person.name || "Guest",
        },
        agent: collaboratorAgentIdentity(c.req.raw, person),
      };
    }
    if (!auth.canMcpAccess(c)) return null;
    return { access: ADMIN_MCP_ACCESS, agent: agentIdentityFromRequest(c.req.raw, clientAddress(c, trustProxyHops)) };
  };

  app.all("/mcp", async (c) => {
    const caller = await mcpCaller(c);
    if (!caller) return c.json({ error: "Unauthorized" }, 401);
    let response: Response | undefined;
    try {
      response = await handleMcpRequest(
        c.req.raw,
        store,
        collab,
        { imageGen, wording, exportQueue },
        caller.agent,
        caller.access,
      );
    } catch (err) {
      if (!bodyWasTooLarge(c)) throw err;
    }
    if (bodyWasTooLarge(c) || !response) {
      return c.json({ error: "Payload too large" }, 413);
    }
    return response;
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
      return c.text("Decktron API server running. Build client with `npm run build:client`.", 404);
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
