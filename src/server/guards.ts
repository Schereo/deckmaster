import net from "node:net";
import type { Context, MiddlewareHandler } from "hono";
import { readDecktronEnv } from "./env.js";

/**
 * Request guards shared by the routes in app.ts: request body limits, the
 * same-site check for cookie-authenticated writes, failed-attempt throttling
 * and a small FIFO queue for expensive work.
 */

const KiB = 1024;
const MiB = 1024 * KiB;

// ---------- Request body limits ----------

/**
 * Body limits per route, each above the largest body that route legitimately
 * receives (the reasoning is next to each value).
 */
export const BODY_LIMITS = Object.freeze({
  /** Login, logout, invite preview/accept: a password or token and a name. */
  auth: 16 * KiB,
  /** Presence heartbeats and leave beacons: a session id and a slide id. */
  presence: 16 * KiB,
  /**
   * Comments: body ≤ 4,000 chars, selector and snippet ≤ 500 each, ≤ 32
   * computed styles ≤ 320 chars each. About 16 KB as raw text, at most ~100 KB
   * even if every character needed JSON escaping.
   */
  comments: 256 * KiB,
  /** Every other JSON route (deck metadata, invites, wording, image prompts…). */
  json: 1 * MiB,
  /** Theme CSS is capped at 2 MiB; allow for JSON escaping of quotes and newlines. */
  theme: 8 * MiB,
  /**
   * Slide create/update and deck PATCH: slide HTML is capped at 32 MiB and a
   * deck's CSS may be as large as an imported HTML file's styles. HTML grows by
   * ~10–20% when JSON-escaped; 48 MiB leaves room on top.
   */
  content: 48 * MiB,
  /** Multipart uploads: one file of at most 25 MiB plus form framing. */
  upload: 26 * MiB,
  /** HTML import: a 25 MiB document, JSON-escaped (pathological quoting can double it). */
  importHtml: 64 * MiB,
  /**
   * Sync bundle import (CLI push) and MCP (import_deck_bundle carries the same
   * bundle). A bundle has every slide and every asset as base64 in one JSON
   * body; V8 cannot parse a JSON text above ~512 MiB (its string limit), so no
   * bundle beyond that has ever worked. 600 MiB stays above that ceiling.
   */
  bundle: 600 * MiB,
});

/** Which limit applies to a request. Requests without a body are not affected. */
export function bodyLimitFor(method: string, path: string): number {
  if (path.startsWith("/api/auth/") || path.startsWith("/api/invites/")) return BODY_LIMITS.auth;
  if (path === "/mcp" || path === "/mcp/") return BODY_LIMITS.bundle;
  if (/^\/api\/decks\/[^/]+\/sync\/import$/.test(path)) return BODY_LIMITS.bundle;
  if (path === "/api/import/html") return BODY_LIMITS.importHtml;
  if (path === "/api/import/pptx-theme") return BODY_LIMITS.upload;
  if (method === "POST" && /^\/api\/decks\/[^/]+\/assets$/.test(path)) return BODY_LIMITS.upload;
  if (/^\/api\/decks\/[^/]+\/slides(?:\/[^/]+)?$/.test(path)) return BODY_LIMITS.content;
  if (method === "PATCH" && /^\/api\/decks\/[^/]+$/.test(path)) return BODY_LIMITS.content;
  if (/^\/api\/themes\/[^/]+$/.test(path)) return BODY_LIMITS.theme;
  if (/^\/api\/decks\/[^/]+\/collab\/presence$/.test(path)) return BODY_LIMITS.presence;
  if (/^\/api\/decks\/[^/]+\/comments(?:\/[^/]+)?$/.test(path)) return BODY_LIMITS.comments;
  return BODY_LIMITS.json;
}

const oversizedRequests = new WeakSet<Context>();

/** True once this request's body was cut off for exceeding its limit. */
export function bodyWasTooLarge(c: Context): boolean {
  return oversizedRequests.has(c);
}

/**
 * Enforces {@link bodyLimitFor} without reading anything up front: a declared
 * Content-Length above the limit is refused at once, and a body without one
 * is wrapped in a counter that fails the read as soon as it passes the limit.
 * Unlike hono's bodyLimit this never buffers a body before the route has
 * checked who is asking, so an anonymous caller cannot make the server hold a
 * large upload aimed at an admin-only route.
 */
export function limitRequestBodies(onTooLarge: (c: Context) => Response): MiddlewareHandler {
  return async (c, next) => {
    const raw = c.req.raw;
    if (!raw.body) return next();
    const maxBytes = bodyLimitFor(c.req.method, c.req.path);
    const declared = raw.headers.get("content-length");
    if (declared !== null && !raw.headers.has("transfer-encoding")) {
      const length = Number(declared);
      // Node's HTTP parser never delivers more than the declared length.
      if (!Number.isFinite(length) || length > maxBytes) {
        oversizedRequests.add(c);
        return onTooLarge(c);
      }
      return next();
    }
    let seen = 0;
    const counter = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        seen += chunk.byteLength;
        if (seen > maxBytes) {
          oversizedRequests.add(c);
          controller.error(new Error("Request body too large"));
          return;
        }
        controller.enqueue(chunk);
      },
    });
    c.req.raw = new Request(raw, {
      body: raw.body.pipeThrough(counter),
      duplex: "half",
    } as RequestInit);
    return next();
  };
}

// ---------- Same-site request check ----------

const AUTH_COOKIE = /(?:^|;\s*)(?:dm_session|dm_collab)=/;

/**
 * Refuses state-changing requests that carry Decktron's login cookies and
 * that the browser marks as coming from another site, including a sibling
 * subdomain or another port (`Sec-Fetch-Site: same-site`), which SameSite=Lax
 * cookies do not stop. Requests without the header (CLI, MCP clients, curl,
 * old browsers), with a valid API token, or without the cookies pass through.
 */
export function rejectCrossSiteCookieWrites(hasValidBearerToken: (c: Context) => boolean): MiddlewareHandler {
  return async (c, next) => {
    const method = c.req.method;
    if (method === "GET" || method === "HEAD" || method === "OPTIONS") return next();
    const site = c.req.header("sec-fetch-site");
    if (!site || site === "same-origin" || site === "none") return next();
    if (!AUTH_COOKIE.test(c.req.header("cookie") ?? "")) return next();
    if (hasValidBearerToken(c)) return next();
    return c.json({ error: "Cross-site request refused" }, 403);
  };
}

// ---------- Client address ----------

/** `DECKTRON_TRUST_PROXY` (or legacy `DECKMASTER_TRUST_PROXY`): how many reverse proxies in front append to X-Forwarded-For. */
export function trustProxyHopsFromEnv(value = readDecktronEnv("TRUST_PROXY")): number {
  const raw = (value ?? "").trim().toLowerCase();
  if (raw === "true" || raw === "yes") return 1;
  const hops = Number(raw);
  return Number.isInteger(hops) && hops > 0 && hops <= 10 ? hops : 0;
}

function normalizeAddress(raw: string): string {
  let ip = raw.trim();
  const bracketed = ip.match(/^\[([^\]]+)\](?::\d+)?$/);
  if (bracketed) ip = bracketed[1];
  const v4WithPort = ip.match(/^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/);
  if (v4WithPort) ip = v4WithPort[1];
  if (/^::ffff:/i.test(ip) && net.isIPv4(ip.slice(7))) return ip.slice(7);
  if (!net.isIPv6(ip)) return ip;
  // One IPv6 user usually holds a whole /64; key on that prefix.
  const [head, tail] = ip.split("%")[0].split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const width = (groups: string[]) => groups.reduce((n, g) => n + (g.includes(".") ? 2 : 1), 0);
  const fill = tail === undefined ? [] : Array(Math.max(0, 8 - width(left) - width(right))).fill("0");
  const groups = [...left, ...fill, ...right];
  return `${groups
    .slice(0, 4)
    .map((g) => (parseInt(g, 16) || 0).toString(16))
    .join(":")}::/64`;
}

/**
 * The address a request came from: the socket's peer, or, behind
 * `trustProxyHops` reverse proxies, the address the outermost of them saw
 * (counted from the right of X-Forwarded-For, so values a client sends itself
 * are ignored). Without the opt-in X-Forwarded-For is never read: anyone can
 * send it.
 */
export function clientAddress(c: Context, trustProxyHops: number): string {
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  const socketAddress = env?.incoming?.socket?.remoteAddress ?? "unknown";
  if (trustProxyHops > 0) {
    const chain = (c.req.header("x-forwarded-for") ?? "")
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    if (chain.length > 0) {
      return normalizeAddress(chain[Math.max(0, chain.length - trustProxyHops)]);
    }
  }
  return normalizeAddress(socketAddress);
}

// ---------- Failed-attempt throttle ----------

export interface ThrottleOptions {
  /** Failures allowed in a window before any delay. */
  freeFailures: number;
  /** A key's failures are forgotten this long after its last one. */
  windowMs: number;
  /** First delay after the free failures; doubles with each further failure. */
  baseDelayMs: number;
  /** Longest delay, however many failures. */
  maxDelayMs: number;
  /** Keys remembered at most (oldest are forgotten first). */
  maxKeys: number;
  now?: () => number;
}

interface ThrottleEntry {
  failures: number;
  lastFailureAt: number;
  blockedUntil: number;
}

/**
 * In-memory throttle for failed attempts per key. After `freeFailures`
 * failures in a window, the key must wait before its next attempt, starting
 * at `baseDelayMs` and doubling up to `maxDelayMs`. Attempts during the wait
 * are refused without being checked or counted, so the wait never grows past
 * `maxDelayMs`. A success forgets the key.
 */
export class FailureThrottle {
  private readonly entries = new Map<string, ThrottleEntry>();
  private readonly options: ThrottleOptions;

  constructor(options: ThrottleOptions) {
    this.options = options;
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  private current(key: string): ThrottleEntry | undefined {
    const entry = this.entries.get(key);
    if (entry && this.now() - entry.lastFailureAt > this.options.windowMs) {
      this.entries.delete(key);
      return undefined;
    }
    return entry;
  }

  /** Seconds the key still has to wait, or 0 if it may try now. */
  retryAfterSeconds(key: string): number {
    const entry = this.current(key);
    if (!entry) return 0;
    const wait = entry.blockedUntil - this.now();
    return wait > 0 ? Math.ceil(wait / 1000) : 0;
  }

  /** Records a failure; returns true when it starts a wait. */
  recordFailure(key: string): boolean {
    const now = this.now();
    const entry = this.current(key) ?? { failures: 0, lastFailureAt: now, blockedUntil: 0 };
    entry.failures += 1;
    entry.lastFailureAt = now;
    const over = entry.failures - this.options.freeFailures;
    if (over > 0) {
      const delay = Math.min(this.options.baseDelayMs * 2 ** Math.min(over - 1, 30), this.options.maxDelayMs);
      entry.blockedUntil = now + delay;
    }
    // Re-insert so the map stays ordered by last failure.
    this.entries.delete(key);
    this.entries.set(key, entry);
    while (this.entries.size > this.options.maxKeys) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    return over > 0;
  }

  recordSuccess(key: string): void {
    this.entries.delete(key);
  }
}

// ---------- FIFO slots for expensive work ----------

export class QueueFullError extends Error {
  constructor() {
    super("Too many requests are waiting");
    this.name = "QueueFullError";
  }
}

/**
 * At most `maxActive` holders at once; further callers wait in order, up to
 * `maxWaiting` of them. A waiter whose request is aborted leaves the queue.
 */
export class SlotQueue {
  private active = 0;
  private readonly waiting: Array<{ grant: () => void; reject: (err: Error) => void }> = [];

  constructor(
    readonly maxActive: number,
    readonly maxWaiting: number,
  ) {}

  get activeCount(): number {
    return this.active;
  }

  get waitingCount(): number {
    return this.waiting.length;
  }

  /** Resolves with a release function once a slot is free. */
  acquire(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) return Promise.reject(new Error("Request aborted"));
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      this.active -= 1;
      this.next();
    };
    if (this.active < this.maxActive) {
      this.active += 1;
      return Promise.resolve(release);
    }
    if (this.waiting.length >= this.maxWaiting) {
      return Promise.reject(new QueueFullError());
    }
    return new Promise<() => void>((resolve, reject) => {
      const waiter = {
        grant: () => {
          signal?.removeEventListener("abort", onAbort);
          this.active += 1;
          resolve(release);
        },
        reject,
      };
      const onAbort = () => {
        const idx = this.waiting.indexOf(waiter);
        if (idx !== -1) this.waiting.splice(idx, 1);
        reject(new Error("Request aborted"));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.waiting.push(waiter);
    });
  }

  /** Runs `fn` in a slot. */
  async run<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const release = await this.acquire(signal);
    try {
      return await fn();
    } finally {
      release();
    }
  }

  private next(): void {
    while (this.active < this.maxActive && this.waiting.length > 0) {
      this.waiting.shift()?.grant();
    }
  }
}
