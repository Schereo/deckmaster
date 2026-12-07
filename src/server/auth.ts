import crypto from "node:crypto";
import type { Context, MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import type { DeckManifest } from "../shared/schema.js";

const SESSION_COOKIE_NAME = "dm_session";
const SESSION_MAX_AGE_SECONDS = 604800; // 7 days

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
  hasValidSession(c: Context): boolean;
  hasValidBearerToken(c: Context): boolean;
  isAuthenticated(c: Context): boolean;
  canMcpAccess(c: Context): boolean;
  canViewDeck(manifest: Pick<DeckManifest, "visibility" | "shareToken">, c: Context): boolean;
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

function extractBearerToken(c: Context): string | null {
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
  const adminPassword = options?.adminPassword ?? process.env.DECKMASTER_ADMIN_PASSWORD ?? "";
  const apiToken = options?.apiToken ?? process.env.DECKMASTER_API_TOKEN ?? "";
  const sessionSecret = options?.sessionSecret ?? process.env.DECKMASTER_SESSION_SECRET ?? "";
  const allowInsecureDev =
    options?.allowInsecureDev ??
    (process.env.DECKMASTER_ALLOW_INSECURE_DEV === "true" ||
      process.env.DECKMASTER_ALLOW_INSECURE_DEV === "1");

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
    return allowInsecureDev;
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

  const getStatus = (c: Context): AuthStatus => ({
    authenticated: isAuthenticated(c),
    authConfigured,
    allowInsecureDev,
    hasPassword,
  });

  const requireAuth: MiddlewareHandler = async (c, next) => {
    if (!isAuthenticated(c)) {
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
    hasValidSession,
    hasValidBearerToken,
    isAuthenticated,
    canMcpAccess,
    canViewDeck,
    getStatus,
    requireAuth,
    requireMcpAuth,
  };
}
