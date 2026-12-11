import crypto from "node:crypto";
import type { Context, MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import type { ActorInfo, DeckAccessRole, DeckManifest } from "../shared/schema.js";
import { ADMIN_ACTOR_ID } from "../shared/presence.js";
import { readDecktronEnv } from "./env.js";
import type { DeckStore } from "./store.js";

const SESSION_COOKIE_NAME = "dm_session";
const SESSION_MAX_AGE_SECONDS = 604800; // 7 days
const COLLAB_COOKIE_NAME = "dm_collab";
const COLLAB_MAX_AGE_SECONDS = 1209600; // 14 days
const DEVICE_COOKIE_NAME = "dm_device";
const DEVICE_MAX_AGE_SECONDS = 34560000; // 400 days, the most browsers keep a cookie

export interface CollaboratorGrant {
  slug: string;
  collabId: string;
  exp: number;
}

export interface DeckAccessResult {
  allowed: boolean;
  role: DeckAccessRole | "none";
  actor?: ActorInfo;
  collaboratorId?: string;
}

export interface AuthConfigOptions {
  adminPassword?: string;
  apiToken?: string;
  sessionSecret?: string;
  allowInsecureDev?: boolean;
}

export interface AuthStatus {
  authenticated: boolean;
  authConfigured: boolean;
  allowInsecureDev: boolean;
  hasPassword: boolean;
}

export interface AuthService {
  readonly authConfigured: boolean;
  readonly allowInsecureDev: boolean;
  readonly hasPassword: boolean;
  readonly hasApiToken: boolean;
  verifyLogin(credentials: { password?: unknown; token?: unknown }): boolean;
  createSessionCookieValue(): string;
  verifySessionCookieValue(value: string | undefined): boolean;
  setSessionCookie(c: Context): void;
  clearSessionCookie(c: Context): void;
  /** Marks this browser as one that signed in successfully (see getDeviceId). */
  issueDeviceCookie(c: Context): void;
  /** The signed device id of a browser that signed in before, if any. */
  getDeviceId(c: Context): string | null;
  hasValidSession(c: Context): boolean;
  hasValidBearerToken(c: Context): boolean;
  isAuthenticated(c: Context): boolean;
  canMcpAccess(c: Context): boolean;
  canViewDeck(manifest: Pick<DeckManifest, "visibility" | "shareToken">, c: Context): boolean;
  getCollaboratorGrants(c: Context): CollaboratorGrant[];
  grantCollaboratorCookie(c: Context, grant: CollaboratorGrant): void;
  clearCollaboratorCookie(c: Context): void;
  resolveDeckAccess(
    slug: string,
    manifest: Pick<DeckManifest, "visibility" | "shareToken">,
    c: Context,
    store: DeckStore,
  ): Promise<DeckAccessResult>;
  getStatus(c: Context): AuthStatus;
  requireAuth: MiddlewareHandler;
  requireMcpAuth: MiddlewareHandler;
}

/**
 * Constant-time string comparison over equal-length SHA-256 digests so string
 * lengths never leak via timing side channels.
 */
export function timingSafeStringEqual(a: string, b: string): boolean {
  const digestA = crypto.createHash("sha256").update(a, "utf8").digest();
  const digestB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

function isHttpsRequest(c: Context): boolean {
  const forwardedProto = c.req.header("x-forwarded-proto");
  if (forwardedProto) {
    const firstProto = forwardedProto.split(",")[0]?.trim().toLowerCase();
    if (firstProto === "https") return true;
  }
  return c.req.url.startsWith("https://");
}

function deriveSessionKey(sessionSecret: string, adminPassword: string, apiToken: string): Buffer {
  if (sessionSecret) {
    return Buffer.from(sessionSecret, "utf8");
  }
  const seed = adminPassword || apiToken;
  if (seed) {
    return crypto.createHash("sha256").update(`deckmaster-session:${seed}`, "utf8").digest();
  }
  return crypto.randomBytes(32);
}

export function extractBearerToken(c: Context): string | null {
  const authHeader = c.req.header("authorization");
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1]?.trim();
  return token ? token : null;
}

/**
 * Creates the server authentication helper and Hono middlewares from explicit
 * options or environment variables.
 */
export function createAuthService(options?: AuthConfigOptions): AuthService {
  const adminPassword = options?.adminPassword ?? readDecktronEnv("ADMIN_PASSWORD") ?? "";
  const apiToken = options?.apiToken ?? readDecktronEnv("API_TOKEN") ?? "";
  const sessionSecret = options?.sessionSecret ?? readDecktronEnv("SESSION_SECRET") ?? "";
  const allowInsecureDevEnv = readDecktronEnv("ALLOW_INSECURE_DEV");
  const allowInsecureDev =
    options?.allowInsecureDev ??
    (allowInsecureDevEnv === "true" || allowInsecureDevEnv === "1");

  const hasPassword = adminPassword.length > 0;
  const hasApiToken = apiToken.length > 0;
  const authConfigured = hasPassword || hasApiToken;
  const signingKey = deriveSessionKey(sessionSecret, adminPassword, apiToken);

  const createSessionCookieValue = (): string => {
    const now = Date.now();
    const payloadObj = {
      role: "admin",
      iat: now,
      exp: now + SESSION_MAX_AGE_SECONDS * 1000,
      nonce: crypto.randomBytes(8).toString("hex"),
    };
    const payload = Buffer.from(JSON.stringify(payloadObj), "utf8").toString("base64url");
    const sig = crypto.createHmac("sha256", signingKey).update(payload, "utf8").digest("base64url");
    return `${payload}.${sig}`;
  };

  const verifySessionCookieValue = (value: string | undefined): boolean => {
    if (!value || !authConfigured) return false;
    const dotIndex = value.indexOf(".");
    if (dotIndex <= 0 || dotIndex !== value.lastIndexOf(".")) return false;

    const payload = value.slice(0, dotIndex);
    const sig = value.slice(dotIndex + 1);
    if (!payload || !sig) return false;

    const expectedSig = crypto
      .createHmac("sha256", signingKey)
      .update(payload, "utf8")
      .digest("base64url");

    if (!timingSafeStringEqual(sig, expectedSig)) {
      return false;
    }

    try {
      const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
        role?: unknown;
        exp?: unknown;
      };
      return (
        parsed.role === "admin" &&
        typeof parsed.exp === "number" &&
        Number.isFinite(parsed.exp) &&
        Date.now() < parsed.exp
      );
    } catch {
      return false;
    }
  };

  const setSessionCookie = (c: Context): void => {
    const cookieVal = createSessionCookieValue();
    const parts = [
      `${SESSION_COOKIE_NAME}=${cookieVal}`,
      "HttpOnly",
      "Path=/",
      "SameSite=Lax",
      `Max-Age=${SESSION_MAX_AGE_SECONDS}`,
    ];
    if (isHttpsRequest(c)) {
      parts.push("Secure");
    }
    c.header("Set-Cookie", parts.join("; "), { append: true });
  };

  const clearSessionCookie = (c: Context): void => {
    const parts = [
      `${SESSION_COOKIE_NAME}=`,
      "HttpOnly",
      "Path=/",
      "SameSite=Lax",
      "Max-Age=0",
    ];
    if (isHttpsRequest(c)) {
      parts.push("Secure");
    }
    c.header("Set-Cookie", parts.join("; "), { append: true });
  };

  const signCollabGrants = (grants: CollaboratorGrant[]): string => {
    const payloadObj = {
      type: "collab",
      grants: grants.slice(0, 20),
    };
    const payload = Buffer.from(JSON.stringify(payloadObj), "utf8").toString("base64url");
    const sig = crypto.createHmac("sha256", signingKey).update(payload, "utf8").digest("base64url");
    return `${payload}.${sig}`;
  };

  const getCollaboratorGrants = (c: Context): CollaboratorGrant[] => {
    const raw = getCookie(c, COLLAB_COOKIE_NAME);
    if (!raw) return [];
    const dotIndex = raw.indexOf(".");
    if (dotIndex <= 0 || dotIndex !== raw.lastIndexOf(".")) return [];
    const payload = raw.slice(0, dotIndex);
    const sig = raw.slice(dotIndex + 1);
    if (!payload || !sig) return [];

    const expectedSig = crypto
      .createHmac("sha256", signingKey)
      .update(payload, "utf8")
      .digest("base64url");
    if (!timingSafeStringEqual(sig, expectedSig)) return [];

    try {
      const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
        type?: unknown;
        grants?: unknown;
      };
      if (parsed.type !== "collab" || !Array.isArray(parsed.grants)) return [];
      const now = Date.now();
      return parsed.grants.filter(
        (g): g is CollaboratorGrant =>
          Boolean(g) &&
          typeof g === "object" &&
          typeof (g as CollaboratorGrant).slug === "string" &&
          typeof (g as CollaboratorGrant).collabId === "string" &&
          typeof (g as CollaboratorGrant).exp === "number" &&
          Number.isFinite((g as CollaboratorGrant).exp) &&
          (g as CollaboratorGrant).exp > now,
      );
    } catch {
      return [];
    }
  };

  const grantCollaboratorCookie = (c: Context, grant: CollaboratorGrant): void => {
    const existing = getCollaboratorGrants(c).filter((g) => g.slug !== grant.slug);
    existing.push(grant);
    const cookieVal = signCollabGrants(existing);
    const parts = [
      `${COLLAB_COOKIE_NAME}=${cookieVal}`,
      "HttpOnly",
      "Path=/",
      "SameSite=Lax",
      `Max-Age=${COLLAB_MAX_AGE_SECONDS}`,
    ];
    if (isHttpsRequest(c)) {
      parts.push("Secure");
    }
    c.header("Set-Cookie", parts.join("; "), { append: true });
  };

  const clearCollaboratorCookie = (c: Context): void => {
    const parts = [
      `${COLLAB_COOKIE_NAME}=`,
      "HttpOnly",
      "Path=/",
      "SameSite=Lax",
      "Max-Age=0",
    ];
    if (isHttpsRequest(c)) {
      parts.push("Secure");
    }
    c.header("Set-Cookie", parts.join("; "), { append: true });
  };

  /**
   * A browser that has signed in successfully before gets a long-lived,
   * signed device id. Failed logins are throttled per device for such a
   * browser instead of per address, so someone guessing passwords from the
   * same address (or through the same reverse proxy) cannot lock it out.
   * It grants nothing by itself and is only sent to /api/auth.
   */
  const issueDeviceCookie = (c: Context): void => {
    const payload = Buffer.from(
      JSON.stringify({ type: "device", id: crypto.randomBytes(12).toString("base64url") }),
      "utf8",
    ).toString("base64url");
    const sig = crypto.createHmac("sha256", signingKey).update(payload, "utf8").digest("base64url");
    const parts = [
      `${DEVICE_COOKIE_NAME}=${payload}.${sig}`,
      "HttpOnly",
      "Path=/api/auth",
      "SameSite=Lax",
      `Max-Age=${DEVICE_MAX_AGE_SECONDS}`,
    ];
    if (isHttpsRequest(c)) {
      parts.push("Secure");
    }
    c.header("Set-Cookie", parts.join("; "), { append: true });
  };

  const getDeviceId = (c: Context): string | null => {
    const raw = getCookie(c, DEVICE_COOKIE_NAME);
    if (!raw || !authConfigured) return null;
    const dotIndex = raw.indexOf(".");
    if (dotIndex <= 0 || dotIndex !== raw.lastIndexOf(".")) return null;
    const payload = raw.slice(0, dotIndex);
    const sig = raw.slice(dotIndex + 1);
    const expectedSig = crypto.createHmac("sha256", signingKey).update(payload, "utf8").digest("base64url");
    if (!sig || !timingSafeStringEqual(sig, expectedSig)) return null;
    try {
      const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { type?: unknown; id?: unknown };
      return parsed.type === "device" && typeof parsed.id === "string" && parsed.id ? parsed.id : null;
    } catch {
      return null;
    }
  };

  const hasValidSession = (c: Context): boolean => {
    const cookie = getCookie(c, SESSION_COOKIE_NAME);
    return verifySessionCookieValue(cookie);
  };

  const hasValidBearerToken = (c: Context): boolean => {
    if (!hasApiToken) return false;
    const token = extractBearerToken(c);
    if (!token) return false;
    return timingSafeStringEqual(token, apiToken);
  };

  const isAuthenticated = (c: Context): boolean => {
    if (hasValidSession(c)) return true;
    if (hasValidBearerToken(c)) return true;
    return !authConfigured && allowInsecureDev;
  };

  const canMcpAccess = (c: Context): boolean => {
    if (hasApiToken) {
      return hasValidBearerToken(c);
    }
    // Same rule as isAuthenticated: the dev flag opens nothing once an admin
    // password is set.
    return !authConfigured && allowInsecureDev;
  };

  const verifyLogin = (credentials: { password?: unknown; token?: unknown }): boolean => {
    if (!authConfigured) {
      return allowInsecureDev;
    }
    if (hasPassword && typeof credentials.password === "string" && credentials.password.length > 0) {
      if (timingSafeStringEqual(credentials.password, adminPassword)) {
        return true;
      }
    }
    if (hasApiToken && typeof credentials.token === "string" && credentials.token.length > 0) {
      if (timingSafeStringEqual(credentials.token, apiToken)) {
        return true;
      }
    }
    if (!hasPassword && hasApiToken && typeof credentials.password === "string" && credentials.password.length > 0) {
      if (timingSafeStringEqual(credentials.password, apiToken)) {
        return true;
      }
    }
    return false;
  };

  const canViewDeck = (
    manifest: Pick<DeckManifest, "visibility" | "shareToken">,
    c: Context,
  ): boolean => {
    if (manifest.visibility === "public") return true;
    if (isAuthenticated(c)) return true;
    if (manifest.visibility === "unlisted" && manifest.shareToken) {
      const providedToken = c.req.query("token");
      if (typeof providedToken === "string" && providedToken.length > 0) {
        return timingSafeStringEqual(providedToken, manifest.shareToken);
      }
    }
    return false;
  };

  const resolveDeckAccess = async (
    slug: string,
    manifest: Pick<DeckManifest, "visibility" | "shareToken">,
    c: Context,
    store: DeckStore,
  ): Promise<DeckAccessResult> => {
    if (isAuthenticated(c)) {
      return {
        allowed: true,
        role: "admin",
        actor: {
          actorId: ADMIN_ACTOR_ID,
          name: readDecktronEnv("INVITER_NAME")?.trim() || "Admin",
          color: "#0284c7",
        },
      };
    }

    const grant = getCollaboratorGrants(c).find((g) => g.slug === slug);
    if (grant) {
      const collab = await store.findCollaboratorById(slug, grant.collabId);
      if (collab) {
        return {
          allowed: true,
          role: collab.role,
          collaboratorId: collab.id,
          actor: {
            actorId: collab.id,
            name: collab.name || collab.email.split("@")[0] || "Collaborator",
            email: collab.email,
            color: collab.color || "#c026d3",
          },
        };
      }
    }

    if (canViewDeck(manifest, c)) {
      return { allowed: true, role: "viewer" };
    }

    return { allowed: false, role: "none" };
  };

  const getStatus = (c: Context): AuthStatus => ({
    authenticated: isAuthenticated(c),
    authConfigured,
    allowInsecureDev,
    hasPassword,
  });

  const requireAuth: MiddlewareHandler = async (c, next) => {
    if (!isAuthenticated(c)) {
      if (getCollaboratorGrants(c).length > 0) {
        return c.json({ error: "Admin access required" }, 403);
      }
      return c.json({ error: "Unauthorized" }, 401);
    }
    await next();
  };

  const requireMcpAuth: MiddlewareHandler = async (c, next) => {
    if (!canMcpAccess(c)) {
      return c.json({ error: "Unauthorized" }, 401);
    }
    await next();
  };

  return {
    authConfigured,
    allowInsecureDev,
    hasPassword,
    hasApiToken,
    verifyLogin,
    createSessionCookieValue,
    verifySessionCookieValue,
    setSessionCookie,
    clearSessionCookie,
    issueDeviceCookie,
    getDeviceId,
    hasValidSession,
    hasValidBearerToken,
    isAuthenticated,
    canMcpAccess,
    canViewDeck,
    getCollaboratorGrants,
    grantCollaboratorCookie,
    clearCollaboratorCookie,
    resolveDeckAccess,
    getStatus,
    requireAuth,
    requireMcpAuth,
  };
}
