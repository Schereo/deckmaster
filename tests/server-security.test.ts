import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type CreateAppOptions, createApp } from "../src/server/app.js";
import { CollabHub } from "../src/server/collab.js";
import { QueueFullError, SlotQueue, bodyLimitFor } from "../src/server/guards.js";
import { DeckStore, type DeckStoreLimits } from "../src/server/store.js";

/**
 * Regression tests for the security triage (CLAUDE-SECURITY report, findings
 * F3–F28). Each test names the finding it covers.
 */

const ADMIN_PASSWORD = "security-admin-password";
const API_TOKEN = "security-api-token";
const SESSION_SECRET = "security-session-secret";
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
const JSON_HEADERS = { "Content-Type": "application/json" };
const BEARER = { Authorization: `Bearer ${API_TOKEN}` };

function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
}

function seedWorkspace(seedDir: string): void {
  const themeDir = path.join(seedDir, "themes", "midnight-navy");
  writeJson(path.join(themeDir, "theme.json"), { name: "midnight-navy", label: "Midnight Navy" });
  fs.writeFileSync(path.join(themeDir, "theme.css"), ":root { --dm-bg: #0B1830; }\n");
  const now = "2026-12-01T00:00:00.000Z";
  for (const [slug, visibility] of [
    ["public-deck", "public"],
    ["private-deck", "private"],
  ] as const) {
    const deckDir = path.join(seedDir, "decks", slug);
    writeJson(path.join(deckDir, "deck.json"), {
      schemaVersion: 1,
      slug,
      title: slug,
      theme: "midnight-navy",
      visibility,
      slides: [
        { id: "01-intro", file: "01-intro.html", title: "Intro", notes: "", hidden: false },
        { id: "02-more", file: "02-more.html", title: "More", notes: "", hidden: false },
      ],
      createdAt: now,
      updatedAt: now,
    });
    fs.mkdirSync(path.join(deckDir, "slides"), { recursive: true });
    fs.mkdirSync(path.join(deckDir, "assets"), { recursive: true });
    fs.writeFileSync(
      path.join(deckDir, "slides", "01-intro.html"),
      '<div class="content"><h1 class="h1">Hello</h1><img src="assets/logo.png"></div>',
    );
    fs.writeFileSync(path.join(deckDir, "slides", "02-more.html"), '<div class="content"><h2 class="h2">More</h2></div>');
    fs.writeFileSync(path.join(deckDir, "assets", "logo.png"), TINY_PNG);
    fs.writeFileSync(path.join(deckDir, "comments.json"), "[]");
  }
}

function cookiesFrom(res: Response): Record<string, string> {
  const map: Record<string, string> = {};
  for (const line of res.headers.getSetCookie()) {
    const first = line.split(";")[0];
    const eq = first.indexOf("=");
    if (eq > 0) map[first.slice(0, eq).trim()] = first.slice(eq + 1).trim();
  }
  return map;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Reads server-sent events from a response without blocking forever. */
function sse(res: Response) {
  expect(res.status).toBe(200);
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let done = false;
  let pending: Promise<ReadableStreamReadResult<Uint8Array>> | null = null;
  const readChunk = async (ms: number): Promise<void> => {
    pending ??= reader.read();
    const result = await Promise.race([pending, sleep(ms).then(() => null)]);
    if (!result) return;
    pending = null;
    if (result.done) done = true;
    else buffer += decoder.decode(result.value, { stream: true });
  };
  return {
    async next(name: string, ms = 3000): Promise<any> {
      const deadline = Date.now() + ms;
      for (;;) {
        const match = buffer.match(new RegExp(`event: ${name}\\ndata: (.*)\\n\\n`));
        if (match) {
          buffer = buffer.slice((match.index ?? 0) + match[0].length);
          return JSON.parse(match[1]);
        }
        if (done) throw new Error(`Stream ended before a ${name} event`);
        const left = deadline - Date.now();
        if (left <= 0) throw new Error(`No ${name} event`);
        await readChunk(left);
      }
    },
    /** True once the server has ended the stream. */
    async ended(ms = 3000): Promise<boolean> {
      const deadline = Date.now() + ms;
      while (!done) {
        const left = deadline - Date.now();
        if (left <= 0) return false;
        await readChunk(left);
      }
      return true;
    },
    get text() {
      return buffer;
    },
    cancel: () => reader.cancel().catch(() => undefined),
  };
}

describe("Security triage fixes", () => {
  let tmpRoot: string;
  let seedDir: string;
  let dataDir: string;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "deckmaster-security-"));
    seedDir = path.join(tmpRoot, "seed");
    dataDir = path.join(tmpRoot, "data");
    seedWorkspace(seedDir);
  });

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  function makeApp(extra: Partial<CreateAppOptions> = {}, limits: Partial<DeckStoreLimits> = {}) {
    const store = extra.store ?? new DeckStore(dataDir, seedDir, limits);
    const collab = extra.collab ?? new CollabHub();
    const app = createApp({
      dataDir,
      seedDir,
      auth: { adminPassword: ADMIN_PASSWORD, apiToken: API_TOKEN, sessionSecret: SESSION_SECRET, allowInsecureDev: false },
      ...extra,
      store,
      collab,
    });
    return { app, store, collab };
  }

  async function adminHeaders(app: ReturnType<typeof createApp>): Promise<Record<string, string>> {
    const res = await app.request("/api/auth/login", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ password: ADMIN_PASSWORD }),
    });
    expect(res.status).toBe(200);
    return { ...JSON_HEADERS, Cookie: `dm_session=${cookiesFrom(res).dm_session}` };
  }

  async function invite(
    app: ReturnType<typeof createApp>,
    admin: Record<string, string>,
    slug: string,
    role: "editor" | "reviewer",
    name: string,
  ): Promise<{ headers: Record<string, string>; id: string; token: string }> {
    const res = await app.request(`/api/decks/${slug}/collaborators/invite`, {
      method: "POST",
      headers: admin,
      body: JSON.stringify({ email: `${name.toLowerCase()}@example.com`, name, role, sendEmail: false }),
    });
    expect(res.status).toBe(201);
    const data = await res.json();
    const token = new URL(data.inviteUrl).searchParams.get("invite")!;
    const accepted = await app.request("/api/invites/accept", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ slug, token, name }),
    });
    expect(accepted.status).toBe(200);
    return {
      headers: { ...JSON_HEADERS, Cookie: `dm_collab=${cookiesFrom(accepted).dm_collab}` },
      id: data.collaborator.id,
      token,
    };
  }

  async function mcpCall(
    app: ReturnType<typeof createApp>,
    name: string,
    args: Record<string, unknown>,
    auth: Record<string, string> = BEARER,
  ) {
    const res = await mcpRequest(app, "tools/call", { name, arguments: args }, auth);
    expect(res.status).toBe(200);
    return (await res.json()).result as { isError?: boolean; content: Array<{ text: string }> };
  }

  function mcpRequest(
    app: ReturnType<typeof createApp>,
    method: string,
    params: Record<string, unknown>,
    auth: Record<string, string> = BEARER,
  ) {
    return app.request("/mcp", {
      method: "POST",
      headers: { ...JSON_HEADERS, ...auth, Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
  }

  async function mcpTools(app: ReturnType<typeof createApp>, auth: Record<string, string>): Promise<string[]> {
    const res = await mcpRequest(app, "tools/list", {}, auth);
    expect(res.status).toBe(200);
    return ((await res.json()).result.tools as Array<{ name: string }>).map((t) => t.name);
  }

  /** The invited person's own agent token, created in the browser. */
  async function agentToken(app: ReturnType<typeof createApp>, slug: string, person: { headers: Record<string, string> }) {
    const res = await app.request(`/api/decks/${slug}/agent-token`, { method: "POST", headers: person.headers });
    expect(res.status).toBe(201);
    const { token } = (await res.json()) as { token: string };
    return { token, auth: { Authorization: `Bearer ${token}` } };
  }

  it("F5: the insecure dev flag never opens /mcp once an admin password is set", async () => {
    const initialize = {
      method: "POST",
      headers: { ...JSON_HEADERS, Accept: "application/json, text/event-stream" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "1" } },
      }),
    };
    const withPassword = createApp({
      dataDir,
      seedDir,
      auth: { adminPassword: ADMIN_PASSWORD, apiToken: "", sessionSecret: SESSION_SECRET, allowInsecureDev: true },
    });
    expect((await withPassword.request("/mcp", initialize)).status).toBe(401);

    const devOnly = createApp({
      dataDir,
      seedDir,
      auth: { adminPassword: "", apiToken: "", sessionSecret: SESSION_SECRET, allowInsecureDev: true },
    });
    expect((await devOnly.request("/mcp", initialize)).status).toBe(200);
  });

  it("F6/F7/F9/F13/F26: live events from REST and MCP reach collaborators without the share token", async () => {
    const { app } = makeApp();
    const admin = await adminHeaders(app);
    const shared = await app.request("/api/decks/private-deck", {
      method: "PATCH",
      headers: admin,
      body: JSON.stringify({ visibility: "unlisted", tags: ["Work"] }),
    });
    const token = (await shared.json()).manifest.shareToken as string;
    const editor = await invite(app, admin, "private-deck", "editor", "Elena");

    const editorStream = sse(await app.request("/api/decks/private-deck/collab/stream?sessionId=e1", { headers: editor.headers }));
    const adminStream = sse(await app.request("/api/decks/private-deck/collab/stream?sessionId=a1", { headers: admin }));
    await editorStream.next("presence");
    await adminStream.next("presence");

    // MCP: rotating the link broadcasts the new manifest.
    await mcpCall(app, "update_deck_meta", { slug: "private-deck", regenerateShareToken: true });
    const editorDeck = await editorStream.next("deck_updated");
    expect(editorDeck.manifest.shareToken).toBeUndefined();
    expect(editorDeck.manifest.tags).toEqual([]);
    const adminDeck = await adminStream.next("deck_updated");
    expect(adminDeck.manifest.shareToken).toMatch(/^[a-f0-9]{24}$/);
    expect(adminDeck.manifest.shareToken).not.toBe(token);

    await mcpCall(app, "upsert_slide", { slug: "private-deck", slideId: "01-intro", html: "<p>mcp</p>" });
    expect((await editorStream.next("slide_updated")).manifest.shareToken).toBeUndefined();

    // A sync import (CLI push) broadcasts the manifest too.
    const bundle = await (await app.request("/api/decks/private-deck/sync/bundle", { headers: BEARER })).json();
    const pushed = await app.request("/api/decks/private-deck/sync/import", {
      method: "POST",
      headers: { ...JSON_HEADERS, ...BEARER },
      body: JSON.stringify(bundle),
    });
    expect(pushed.status).toBe(200);
    expect((await editorStream.next("sync_imported")).manifest.shareToken).toBeUndefined();
    expect(editorStream.text).not.toContain(adminDeck.manifest.shareToken);

    await editorStream.cancel();
    await adminStream.cancel();
  });

  it("F3: revoking a collaborator ends their open stream after telling them", async () => {
    const { app, collab } = makeApp();
    const admin = await adminHeaders(app);
    const editor = await invite(app, admin, "private-deck", "editor", "Elena");

    const stream = sse(await app.request("/api/decks/private-deck/collab/stream?sessionId=e1", { headers: editor.headers }));
    await stream.next("presence");
    expect(collab.subscriberCount("private-deck")).toBe(1);

    const revoked = await app.request(`/api/decks/private-deck/collaborators/${editor.id}`, {
      method: "DELETE",
      headers: admin,
    });
    expect(revoked.status).toBe(200);
    expect((await stream.next("collaborator_revoked")).collaboratorId).toBe(editor.id);
    expect(await stream.ended()).toBe(true);
    expect(collab.subscriberCount("private-deck")).toBe(0);

    // Later edits cannot reach them, and reconnecting is refused.
    const reconnect = await app.request("/api/decks/private-deck/collab/stream?sessionId=e1", { headers: editor.headers });
    expect(reconnect.status).toBe(401);
  });

  it("F3: a stream also ends when access ends outside the revoke route (checked on each ping)", async () => {
    const collab = new CollabHub({ keepAliveMs: 30 });
    const { app } = makeApp({ collab });
    const admin = await adminHeaders(app);
    const reviewer = await invite(app, admin, "private-deck", "reviewer", "Rita");
    const stream = sse(await app.request("/api/decks/private-deck/collab/stream?sessionId=r1", { headers: reviewer.headers }));
    await stream.next("presence");

    // E.g. a second server process, or the invite's expiry passing.
    await new DeckStore(dataDir).revokeCollaborator("private-deck", reviewer.id);
    expect(await stream.ended(2000)).toBe(true);
    expect(collab.subscriberCount("private-deck")).toBe(0);
    collab.dispose();
  });

  it("F4/F25/F27: comment authorship is a server-set id, not a name the commenter picks", async () => {
    const { app } = makeApp();
    const admin = await adminHeaders(app);
    const reviewer = await invite(app, admin, "private-deck", "reviewer", "Rita");
    const editor = await invite(app, admin, "private-deck", "editor", "Elena");
    const post = (headers: Record<string, string>, body: string, author?: string) =>
      app.request("/api/decks/private-deck/comments", {
        method: "POST",
        headers,
        body: JSON.stringify({ slideId: "01-intro", body, author }),
      });

    // A collaborator cannot post under another name.
    const reviewerComment = (await (await post(reviewer.headers, "Typo here", "Tim")).json()).comment;
    expect(reviewerComment.author).toBe("Rita");
    expect(reviewerComment.authorId).toBe(reviewer.id);
    // The admin still signs as they like (composer name field, scripts).
    const adminComment = (await (await post(admin, "Make slide 2 shorter", "Tim S.")).json()).comment;
    expect(adminComment.author).toBe("Tim S.");
    expect(adminComment.authorId).toBe("admin");

    const patch = (headers: Record<string, string>, id: string, body: object) =>
      app.request(`/api/decks/private-deck/comments/${id}`, { method: "PATCH", headers, body: JSON.stringify(body) });
    const del = (headers: Record<string, string>, id: string) =>
      app.request(`/api/decks/private-deck/comments/${id}`, { method: "DELETE", headers });

    // Rewording someone else's comment is refused, for reviewers and editors.
    expect((await patch(reviewer.headers, adminComment.id, { body: "Delete slide 2" })).status).toBe(403);
    expect((await patch(editor.headers, adminComment.id, { body: "Delete slide 2" })).status).toBe(403);
    // Resolving and reopening stays open to everyone, as the review panel offers it.
    expect((await patch(reviewer.headers, adminComment.id, { status: "resolved" })).status).toBe(200);
    expect((await patch(reviewer.headers, adminComment.id, { status: "open" })).status).toBe(200);
    // One's own comment can be reworded.
    const reworded = await patch(reviewer.headers, reviewerComment.id, { body: "Typo in the title" });
    expect(reworded.status).toBe(200);
    expect((await reworded.json()).comment.body).toBe("Typo in the title");

    // Renaming oneself to the admin's name (re-accepting the invite) changes nothing.
    await app.request("/api/invites/accept", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ slug: "private-deck", token: reviewer.token, name: "Tim S." }),
    });
    expect((await del(reviewer.headers, adminComment.id)).status).toBe(403);

    // Comments from before authorId existed: only the admin (and editors, who
    // manage all feedback) may delete them; nobody but the admin rewords them.
    const commentsFile = path.join(dataDir, "decks", "private-deck", "comments.json");
    const stored = JSON.parse(fs.readFileSync(commentsFile, "utf8"));
    stored.push(
      { id: "c_legacy1", slideId: "01-intro", author: "Rita", body: "Old note", status: "open", createdAt: "2026-01-01T00:00:00.000Z" },
      { id: "c_legacy2", slideId: "01-intro", author: "Tim", body: "Old admin note", status: "open", createdAt: "2026-01-01T00:00:00.000Z" },
    );
    fs.writeFileSync(commentsFile, JSON.stringify(stored));
    expect((await app.request("/api/decks/private-deck", { headers: admin })).status).toBe(200);
    expect((await del(reviewer.headers, "c_legacy1")).status).toBe(403);
    expect((await patch(editor.headers, "c_legacy1", { body: "x" })).status).toBe(403);
    expect((await patch(admin, "c_legacy1", { body: "Edited by admin" })).status).toBe(200);
    expect((await del(editor.headers, "c_legacy1")).status).toBe(200);
    expect((await del(admin, "c_legacy2")).status).toBe(200);

    // Own comments can be deleted; editors may still delete any comment.
    expect((await del(reviewer.headers, reviewerComment.id)).status).toBe(200);
    expect((await del(editor.headers, adminComment.id)).status).toBe(200);

    // MCP comments are the admin's.
    const viaMcp = await mcpCall(app, "add_comment", { slug: "private-deck", slideId: "01-intro", body: "From an agent" });
    expect(JSON.parse(viaMcp.content[0].text).authorId).toBe("admin");
  });

  it("F28/F24: presence carries no emails, sessions belong to their owner and are capped per person", async () => {
    const collab = new CollabHub({ maxPresenceSessionsPerActor: 3 });
    const { app } = makeApp({ collab });
    const admin = await adminHeaders(app);
    const editor = await invite(app, admin, "private-deck", "editor", "Elena");
    const reviewer = await invite(app, admin, "private-deck", "reviewer", "Rita");
    const presence = (headers: Record<string, string>, body: object) =>
      app.request("/api/decks/private-deck/collab/presence", { method: "POST", headers, body: JSON.stringify(body) });

    const adminStream = sse(await app.request("/api/decks/private-deck/collab/stream?sessionId=a1", { headers: admin }));
    await adminStream.next("presence");
    const joined = await presence(editor.headers, { sessionId: "elena-tab", slideId: "01-intro", mode: "editing" });
    const users = (await joined.json()).users;
    expect(users).toHaveLength(1);
    expect(users[0]).not.toHaveProperty("email");
    expect((await adminStream.next("presence")).users[0]).not.toHaveProperty("email");
    expect(JSON.stringify(collab.listPresence("private-deck"))).not.toContain("@example.com");

    // Someone else cannot take over or end that session.
    expect((await presence(reviewer.headers, { sessionId: "elena-tab", slideId: null })).status).toBe(403);
    await presence(reviewer.headers, { sessionId: "elena-tab", leave: true });
    const stillThere = collab.listPresence("private-deck").find((u) => u.sessionId === "elena-tab");
    expect(stillThere?.actorId).toBe(editor.id);
    // Not by opening a stream under that session id and dropping it either.
    const hijack = sse(await app.request("/api/decks/private-deck/collab/stream?sessionId=elena-tab", { headers: reviewer.headers }));
    await hijack.next("presence");
    await hijack.cancel();
    await sleep(20);
    expect(collab.listPresence("private-deck").some((u) => u.sessionId === "elena-tab")).toBe(true);

    // Many session ids from one person: only the newest few are kept.
    for (let i = 0; i < 6; i++) {
      expect((await presence(reviewer.headers, { sessionId: `rita-${i}`, slideId: null })).status).toBe(200);
    }
    const ritas = collab.listPresence("private-deck").filter((u) => u.actorId === reviewer.id);
    expect(ritas.map((u) => u.sessionId)).toEqual(["rita-3", "rita-4", "rita-5"]);
    await adminStream.cancel();
    collab.dispose();
  });

  it("offers the template library over MCP as a head start, never instead of own HTML", async () => {
    const { app, store } = makeApp();
    const parse = (r: { content: Array<{ text: string }> }) => JSON.parse(r.content[0].text);

    const catalog = parse(await mcpCall(app, "list_templates", {}));
    expect(catalog.note).toMatch(/not molds/);
    const ids = catalog.templates.map((t: { id: string }) => t.id);
    expect(ids).toContain("claim-evidence");
    const blocks = parse(await mcpCall(app, "list_templates", { kind: "block" })).templates;
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks.every((t: { kind: string }) => t.kind === "block")).toBe(true);
    const entry = catalog.templates.find((t: { id: string }) => t.id === "claim-evidence");
    expect(entry.fill).toBe("claim, context?, points[2-4]{head, body}, source?, reveal?");

    const details = parse(await mcpCall(app, "get_template", { id: "claim-evidence" }));
    expect(details.fillSchema.properties.points.maxItems).toBe(4);
    expect(details.html).toContain("t-claim-evidence");
    expect((await mcpCall(app, "get_template", { id: "nope" })).isError).toBe(true);

    // A fill that does not fit says why.
    const bad = await mcpCall(app, "render_template", { id: "claim-evidence", fill: { claim: "Too few", points: [] } });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toMatch(/points/);

    // Built from a template: ordinary slide HTML, the title taken from the claim.
    const fill = {
      claim: "Parallel review cuts the wait <em>in half</em>.",
      points: [
        { head: "Pilot district", body: "Median permit time fell from 11 to 5 weeks." },
        { head: "No extra staff", body: "The same reviewers, working at the same time." },
      ],
    };
    const created = parse(await mcpCall(app, "create_slide", { slug: "private-deck", template: "claim-evidence", fill }));
    expect(created.title).toBe("Parallel review cuts the wait in half.");
    const saved = await store.getSlide("private-deck", created.id);
    expect(saved?.html).toContain('class="content t-claim-evidence');
    expect(saved?.html).toContain("<em>in half</em>");

    // Free HTML still works, and the two do not mix.
    expect((await mcpCall(app, "create_slide", { slug: "private-deck", title: "Own", html: "<div class=\"content\"><h2>Mine</h2></div>" })).isError).toBeFalsy();
    expect((await mcpCall(app, "create_slide", { slug: "private-deck", html: "<p>x</p>", template: "claim-evidence", fill })).isError).toBe(true);
    expect((await mcpCall(app, "create_slide", { slug: "private-deck", html: "<p>x</p>" })).isError).toBe(true);
    const block = parse(await mcpCall(app, "get_template", { id: blocks[0].id }));
    const asSlide = await mcpCall(app, "create_slide", { slug: "private-deck", template: block.id, fill: block.example });
    expect(asSlide.isError).toBe(true);
    expect(asSlide.content[0].text).toMatch(/is a block/);
    const rendered = parse(await mcpCall(app, "render_template", { id: block.id, fill: block.example }));
    expect(rendered.html).toContain(`t-${block.id}`);
  });

  it("lets an invited editor's agent use the library, but not a reviewer's", async () => {
    const { app } = makeApp();
    const admin = await adminHeaders(app);
    const elena = await invite(app, admin, "private-deck", "editor", "Elena");
    const rita = await invite(app, admin, "private-deck", "reviewer", "Rita");
    const elenaTools = await mcpTools(app, (await agentToken(app, "private-deck", elena)).auth);
    const ritaTools = await mcpTools(app, (await agentToken(app, "private-deck", rita)).auth);
    expect(elenaTools).toEqual(expect.arrayContaining(["list_templates", "get_template", "render_template"]));
    expect(ritaTools).not.toContain("list_templates");
  });

  it("presence tells active people from open tabs, with the server's clock", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-11T10:00:00.000Z"));
      const collab = new CollabHub();
      const { app } = makeApp({ collab });
      const admin = await adminHeaders(app);
      const editor = await invite(app, admin, "private-deck", "editor", "Elena");
      const presence = (body: object) =>
        app.request("/api/decks/private-deck/collab/presence", {
          method: "POST",
          headers: editor.headers,
          body: JSON.stringify(body),
        });

      // Last input 5 minutes ago, tab in front; whole seconds only.
      const res = await presence({ sessionId: "elena-tab", slideId: "01-intro", idleMs: 300_400 });
      const body = await res.json();
      expect(body.now).toBe("2026-12-11T10:00:00.000Z");
      expect(body.users[0]).toMatchObject({ lastActiveAt: "2026-12-11T09:54:59.000Z" });
      expect(body.users[0]).not.toHaveProperty("hidden");

      // Nonsense is refused rather than stored.
      expect((await presence({ sessionId: "elena-tab", idleMs: -5 })).status).toBe(400);

      // A tab in the background outlives the normal timeout: its heartbeats come slower.
      await presence({ sessionId: "elena-tab", idleMs: 0, hidden: true });
      vi.setSystemTime(new Date("2026-12-11T10:01:30.000Z"));
      expect(collab.listPresence("private-deck")[0]).toMatchObject({ hidden: true });
      vi.setSystemTime(new Date("2026-12-11T10:02:40.000Z"));
      expect(collab.listPresence("private-deck")).toHaveLength(0);

      // A tab in front without heartbeats goes after 45 s.
      await presence({ sessionId: "elena-tab", idleMs: 0 });
      vi.setSystemTime(new Date("2026-12-11T10:03:30.000Z"));
      expect(collab.listPresence("private-deck")).toHaveLength(0);
      collab.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows what the MCP agent is doing to people with the deck open", async () => {
    const collab = new CollabHub();
    const { app } = makeApp({ collab });
    const admin = await adminHeaders(app);
    const editor = await invite(app, admin, "private-deck", "editor", "Elena");

    // Nobody has the deck open: nothing is kept.
    await mcpCall(app, "get_slide", { slug: "private-deck", slideId: "01-intro" });
    expect(collab.listPresence("private-deck")).toEqual([]);

    const stream = sse(await app.request("/api/decks/private-deck/collab/stream?sessionId=a1", { headers: admin }));
    await stream.next("presence");

    await mcpCall(app, "get_slide", { slug: "private-deck", slideId: "02-more" });
    const reading = (await stream.next("presence")).users.find((u: { kind?: string }) => u.kind === "agent");
    // On the API token it is the admin's agent: editors follow their own agents only.
    expect(reading).toMatchObject({ slideId: "02-more", mode: "editing", activity: "Reading slide", name: "AI Agent", actorId: "admin" });
    expect(reading.sessionId).toMatch(/^mcp-agent:[0-9a-f]{12}$/);

    await mcpCall(app, "upsert_slide", { slug: "private-deck", slideId: "02-more", html: "<h2>More, new</h2>" });
    const edited = (await stream.next("presence")).users.find((u: { kind?: string }) => u.kind === "agent");
    expect(edited).toMatchObject({ slideId: "02-more", activity: "Edited slide" });
    const update = await stream.next("slide_updated");
    expect(update.source).toBe("agent");
    expect(update.agent).toMatchObject({ sessionId: reading.sessionId, name: "AI Agent", actorId: "admin" });
    expect(update.slide.id).toBe("02-more");

    // Deck-wide work keeps no slide.
    await mcpCall(app, "check_deck", { slug: "private-deck" });
    const checking = (await stream.next("presence")).users.find((u: { kind?: string }) => u.kind === "agent");
    expect(checking).toMatchObject({ slideId: null, activity: "Checking the deck" });

    // People cannot pose as the agent.
    const posing = await app.request("/api/decks/private-deck/collab/presence", {
      method: "POST",
      headers: editor.headers,
      body: JSON.stringify({ sessionId: reading.sessionId, slideId: null }),
    });
    expect(posing.status).toBe(403);
    expect(collab.listPresence("private-deck").find((u) => u.sessionId === reading.sessionId)?.kind).toBe("agent");
    // Nor sign it out, not even the admin it belongs to.
    const leaving = await app.request("/api/decks/private-deck/collab/presence", {
      method: "POST",
      headers: admin,
      body: JSON.stringify({ sessionId: reading.sessionId, leave: true }),
    });
    expect(leaving.status).toBe(200);
    expect(collab.listPresence("private-deck").find((u) => u.sessionId === reading.sessionId)?.kind).toBe("agent");

    await stream.cancel();
    collab.dispose();
  });

  it("tells several agents apart by the name they give, else by their program", async () => {
    const collab = new CollabHub();
    const { app } = makeApp({ collab });
    const admin = await adminHeaders(app);
    const stream = sse(await app.request("/api/decks/private-deck/collab/stream?sessionId=a1", { headers: admin }));
    await stream.next("presence");

    const call = (url: string, headers: Record<string, string>) =>
      app.request(url, {
        method: "POST",
        headers: { ...JSON_HEADERS, ...BEARER, Accept: "application/json, text/event-stream", ...headers },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "get_slide", arguments: { slug: "private-deck", slideId: "01-intro" } },
        }),
      });
    const agents = async () =>
      (await stream.next("presence")).users.filter((u: { kind?: string }) => u.kind === "agent") as Array<{
        name: string;
        sessionId: string;
        color: string;
      }>;

    expect((await call("/mcp", { "X-Decktron-Agent": "Tim's Claude" })).status).toBe(200);
    await agents();
    expect((await call("/mcp", { "User-Agent": "codex-cli/1.2" })).status).toBe(200);
    await agents();
    // Any name fits in the URL; headers carry only Latin-1.
    expect((await call(`/mcp?agent=${encodeURIComponent("Jörg’s Claude")}`, {})).status).toBe(200);
    const three = await agents();
    expect(three.map((u) => u.name).sort()).toEqual(["Codex", "Jörg’s Claude", "Tim's Claude"]);
    expect(new Set(three.map((u) => u.sessionId)).size).toBe(3);
    // UTF-8 bytes in the header are read as text.
    expect((await call("/mcp", { "X-Decktron-Agent": Buffer.from("Zoë", "utf8").toString("latin1") })).status).toBe(200);
    expect((await agents()).some((u) => u.name === "Zoë")).toBe(true);
    // Names are cleaned: no control characters or bidi overrides reach other people.
    expect((await call(`/mcp?agent=${encodeURIComponent("Ev\u202eil\u0007")}`, {})).status).toBe(200);
    expect((await agents()).some((u) => u.name === "Evil")).toBe(true);

    await stream.cancel();
    collab.dispose();
  });

  it("an invited person's own agent token opens only their deck, with their role", async () => {
    const collab = new CollabHub();
    const { app } = makeApp({ collab });
    const admin = await adminHeaders(app);
    const elena = await invite(app, admin, "private-deck", "editor", "Elena");
    const rita = await invite(app, admin, "private-deck", "reviewer", "Rita");
    const elenaAgent = await agentToken(app, "private-deck", elena);
    const ritaAgent = await agentToken(app, "private-deck", rita);
    expect(elenaAgent.token.startsWith("dm_agt.private-deck.")).toBe(true);

    // The token is shown once and only its hash is kept.
    const status = await app.request("/api/decks/private-deck/agent-token", { headers: elena.headers });
    expect(await status.json()).toMatchObject({ connected: true });
    const listed = await (await app.request("/api/decks/private-deck/collaborators", { headers: admin })).json();
    expect(JSON.stringify(listed)).not.toContain(elenaAgent.token);
    expect(JSON.stringify(listed)).not.toContain("agentTokenHash");

    // Only the tools that person may use in the browser are offered.
    const editorTools = await mcpTools(app, elenaAgent.auth);
    expect(editorTools).toEqual(expect.arrayContaining(["get_deck", "upsert_slide", "create_slide", "add_comment", "upload_asset"]));
    for (const adminOnly of ["create_deck", "delete_deck", "copy_deck", "generate_image", "improve_wording", "delete_asset"]) {
      expect(editorTools).not.toContain(adminOnly);
    }
    const reviewerTools = await mcpTools(app, ritaAgent.auth);
    expect(reviewerTools).toEqual(expect.arrayContaining(["get_deck", "get_slide", "add_comment", "resolve_comment"]));
    expect(reviewerTools).not.toContain("upsert_slide");
    expect(reviewerTools).not.toContain("update_deck_meta");
    const sneaky = await mcpCall(app, "upsert_slide", { slug: "private-deck", slideId: "02-more", html: "<h2>x</h2>" }, ritaAgent.auth);
    expect(sneaky.isError).toBe(true);

    // One deck only.
    const decks = JSON.parse((await mcpCall(app, "list_decks", {}, elenaAgent.auth)).content[0].text).decks;
    expect(decks.map((d: { slug: string }) => d.slug)).toEqual(["private-deck"]);
    const other = await mcpCall(app, "get_deck", { slug: "public-deck" }, elenaAgent.auth);
    expect(other.isError).toBe(true);
    expect(other.content[0].text).toContain("only opens the deck");
    const otherWrite = await mcpCall(app, "upsert_slide", { slug: "public-deck", slideId: "01-intro", html: "<h2>x</h2>" }, elenaAgent.auth);
    expect(otherWrite.isError).toBe(true);

    // Admin-only deck fields stay hidden and fixed.
    const deck = JSON.parse((await mcpCall(app, "get_deck", { slug: "private-deck" }, elenaAgent.auth)).content[0].text);
    expect(deck.manifest.shareToken).toBeUndefined();
    expect(deck.manifest.tags).toEqual([]);
    const share = await mcpCall(app, "update_deck_meta", { slug: "private-deck", visibility: "public" }, elenaAgent.auth);
    expect(share.isError).toBe(true);
    const retitled = await mcpCall(app, "update_deck_meta", { slug: "private-deck", title: "Elena’s title" }, elenaAgent.auth);
    expect(retitled.isError).toBeFalsy();
    const edited = await mcpCall(app, "upsert_slide", { slug: "private-deck", slideId: "02-more", html: "<h2>By Elena’s agent</h2>" }, elenaAgent.auth);
    expect(edited.isError).toBeFalsy();

    // Comments: written as the person, with the same rules as in the browser.
    const own = JSON.parse(
      (await mcpCall(app, "add_comment", { slug: "private-deck", slideId: "01-intro", body: "Typo here", author: "Admin" }, ritaAgent.auth))
        .content[0].text,
    );
    expect(own).toMatchObject({ author: "Rita", authorId: rita.id });
    const admins = JSON.parse(
      (await mcpCall(app, "add_comment", { slug: "private-deck", slideId: "01-intro", body: "Admin note" })).content[0].text,
    );
    const reword = await mcpCall(app, "update_comment", { slug: "private-deck", commentId: admins.id, body: "Changed" }, ritaAgent.auth);
    expect(reword.isError).toBe(true);
    const resolved = await mcpCall(app, "update_comment", { slug: "private-deck", commentId: admins.id, status: "resolved" }, ritaAgent.auth);
    expect(resolved.isError).toBeFalsy();
    const deleteOthers = await mcpCall(app, "delete_comment", { slug: "private-deck", commentId: admins.id }, ritaAgent.auth);
    expect(deleteOthers.isError).toBe(true);
    const deleteOwn = await mcpCall(app, "delete_comment", { slug: "private-deck", commentId: own.id }, ritaAgent.auth);
    expect(deleteOwn.isError).toBeFalsy();

    // The token works on /mcp only, never on the REST API.
    for (const [method, url] of [
      ["GET", "/api/decks/private-deck/collaborators"],
      ["GET", "/api/decks/private-deck/check"],
      ["POST", "/api/decks"],
    ] as const) {
      const res = await app.request(url, { method, headers: { ...JSON_HEADERS, ...elenaAgent.auth }, body: method === "POST" ? "{}" : undefined });
      expect(res.status).toBe(401);
    }
    collab.dispose();
  });

  it("the admin makes a token per agent instead of handing out the API token", async () => {
    const collab = new CollabHub();
    const { app } = makeApp({ collab });
    const admin = await adminHeaders(app);

    // Only the admin can make them.
    expect((await app.request("/api/agent-tokens", { method: "POST", headers: JSON_HEADERS, body: "{}" })).status).toBe(401);
    const elena = await invite(app, admin, "private-deck", "editor", "Elena");
    expect((await app.request("/api/agent-tokens", { method: "POST", headers: elena.headers, body: "{}" })).status).toBe(403);

    const res = await app.request("/api/agent-tokens", {
      method: "POST",
      headers: admin,
      body: JSON.stringify({ name: "Tim's Claude" }),
    });
    expect(res.status).toBe(201);
    const { token, agentToken } = (await res.json()) as { token: string; agentToken: { id: string; name: string } };
    expect(token.startsWith("dm_adm.")).toBe(true);
    expect(agentToken.name).toBe("Tim's Claude");
    const auth = { Authorization: `Bearer ${token}` };

    // Listed by name, never with the token or its hash.
    const listed = await (await app.request("/api/agent-tokens", { headers: admin })).json();
    expect(listed.tokens).toEqual([expect.objectContaining({ id: agentToken.id, name: "Tim's Claude" })]);
    expect(JSON.stringify(listed)).not.toContain(token);
    expect(JSON.stringify(listed)).not.toContain("tokenHash");

    // Full admin access over MCP, under the token's name whatever the agent sends.
    const tools = await mcpTools(app, auth);
    expect(tools).toEqual(expect.arrayContaining(["create_deck", "delete_deck", "upsert_theme"]));
    const decks = JSON.parse((await mcpCall(app, "list_decks", {}, auth)).content[0].text).decks;
    expect(decks.length).toBeGreaterThan(1);
    const stream = sse(await app.request("/api/decks/private-deck/collab/stream?sessionId=a1", { headers: admin }));
    await stream.next("presence");
    await mcpCall(app, "get_slide", { slug: "private-deck", slideId: "01-intro" }, { ...auth, "X-Decktron-Agent": "Someone else" });
    const agent = (await stream.next("presence")).users.find((u: { kind?: string }) => u.kind === "agent");
    expect(agent).toMatchObject({ name: "Tim's Claude", role: "editor" });
    await stream.cancel();

    // It is no key to the REST API, and cannot make more tokens.
    expect((await app.request("/api/agent-tokens", { headers: auth })).status).toBe(401);
    expect((await app.request("/api/decks/private-deck/collaborators", { headers: auth })).status).toBe(401);

    // Tampered tokens fail; revoked ones stop at once.
    const tampered = token.slice(0, -2) + (token.endsWith("AA") ? "BB" : "AA");
    expect((await mcpRequest(app, "tools/list", {}, { Authorization: `Bearer ${tampered}` })).status).toBe(401);
    expect((await app.request(`/api/agent-tokens/${agentToken.id}`, { method: "DELETE", headers: admin })).status).toBe(200);
    expect((await mcpRequest(app, "tools/list", {}, auth)).status).toBe(401);
    expect((await app.request(`/api/agent-tokens/${agentToken.id}`, { method: "DELETE", headers: admin })).status).toBe(404);
    collab.dispose();
  });

  it("an invited person's agent shows as theirs and stops with their invitation", async () => {
    const collab = new CollabHub();
    const { app } = makeApp({ collab });
    const admin = await adminHeaders(app);
    const elena = await invite(app, admin, "private-deck", "editor", "Elena");
    const rita = await invite(app, admin, "private-deck", "reviewer", "Rita");
    const elenaAgent = await agentToken(app, "private-deck", elena);
    const stream = sse(await app.request("/api/decks/private-deck/collab/stream?sessionId=a1", { headers: admin }));
    await stream.next("presence");

    // Named after the person, whatever the agent claims to be.
    await mcpCall(app, "get_slide", { slug: "private-deck", slideId: "01-intro" }, { ...elenaAgent.auth, "X-Decktron-Agent": "Admin" });
    const agent = (await stream.next("presence")).users.find((u: { kind?: string }) => u.kind === "agent");
    expect(agent).toMatchObject({ name: "Elena's agent", role: "editor", actorId: elena.id });
    expect(agent.sessionId).toMatch(/^mcp-agent:/);

    // A new token replaces the old one.
    const ritaFirst = await agentToken(app, "private-deck", rita);
    const ritaSecond = await agentToken(app, "private-deck", rita);
    expect((await mcpRequest(app, "tools/list", {}, ritaFirst.auth)).status).toBe(401);
    expect((await mcpRequest(app, "tools/list", {}, ritaSecond.auth)).status).toBe(200);
    // The person or the admin can disconnect it.
    expect((await app.request("/api/decks/private-deck/agent-token", { method: "DELETE", headers: rita.headers })).status).toBe(200);
    expect((await mcpRequest(app, "tools/list", {}, ritaSecond.auth)).status).toBe(401);
    const ritaThird = await agentToken(app, "private-deck", rita);
    const byAdmin = await app.request(`/api/decks/private-deck/collaborators/${rita.id}/agent-token`, { method: "DELETE", headers: admin });
    expect(byAdmin.status).toBe(200);
    expect((await mcpRequest(app, "tools/list", {}, ritaThird.auth)).status).toBe(401);
    // Only invited people have agent tokens; the admin's agent uses the API token.
    expect((await app.request("/api/decks/private-deck/agent-token", { method: "POST", headers: admin })).status).toBe(403);

    // Tampered or made-up tokens get nowhere.
    const tampered = elenaAgent.token.slice(0, -2) + (elenaAgent.token.endsWith("AA") ? "BB" : "AA");
    expect((await mcpRequest(app, "tools/list", {}, { Authorization: `Bearer ${tampered}` })).status).toBe(401);
    const forged = elenaAgent.token.replace("private-deck", "public-deck");
    expect((await mcpRequest(app, "tools/list", {}, { Authorization: `Bearer ${forged}` })).status).toBe(401);

    // Removing the person ends their agent too, including its presence.
    const revoked = await app.request(`/api/decks/private-deck/collaborators/${elena.id}`, { method: "DELETE", headers: admin });
    expect(revoked.status).toBe(200);
    expect(collab.listPresence("private-deck").some((u) => u.kind === "agent")).toBe(false);
    expect((await mcpRequest(app, "tools/list", {}, elenaAgent.auth)).status).toBe(401);

    await stream.cancel();
    collab.dispose();
  });

  it("F16: a stream that stops reading is dropped once its backlog is too large", async () => {
    const collab = new CollabHub({ maxBacklogBytes: 4096 });
    const { app } = makeApp({ collab });
    const admin = await adminHeaders(app);
    const stalled = sse(await app.request("/api/decks/private-deck/collab/stream?sessionId=a1", { headers: admin }));
    expect(collab.subscriberCount("private-deck")).toBe(1);

    // The client reads nothing while events arrive.
    for (let i = 0; i < 5; i++) {
      collab.broadcast("private-deck", "comment_added", { comment: { body: "x".repeat(3000) } });
    }
    await sleep(10);
    expect(collab.subscriberCount("private-deck")).toBe(0);
    expect(await stalled.ended()).toBe(true);

    // A single event larger than the limit still reaches a client that keeps up.
    const reading = sse(await app.request("/api/decks/private-deck/collab/stream?sessionId=a2", { headers: admin }));
    await reading.next("presence");
    collab.broadcast("private-deck", "comment_added", { comment: { body: "y".repeat(10_000) } });
    expect((await reading.next("comment_added")).comment.body).toHaveLength(10_000);
    await reading.cancel();
    collab.dispose();
  });

  it("F16: one person's live streams per deck are capped, the oldest giving way", async () => {
    const collab = new CollabHub({ maxStreamsPerActor: 2 });
    const { app } = makeApp({ collab });
    const admin = await adminHeaders(app);
    const editor = await invite(app, admin, "private-deck", "editor", "Elena");
    const open = async (sid: string) => {
      const stream = sse(await app.request(`/api/decks/private-deck/collab/stream?sessionId=${sid}`, { headers: editor.headers }));
      await stream.next("presence");
      return stream;
    };
    const first = await open("t1");
    const second = await open("t2");
    const third = await open("t3");
    expect(await first.ended()).toBe(true);
    expect(collab.subscriberCount("private-deck")).toBe(2);
    // The others keep working.
    collab.broadcast("private-deck", "comment_deleted", { id: "c_1" });
    expect((await third.next("comment_deleted")).id).toBe("c_1");
    expect((await second.next("comment_deleted")).id).toBe("c_1");
    await second.cancel();
    await third.cancel();
    collab.dispose();

    // With a cap of one, the replacement stream still receives events.
    const single = new CollabHub({ maxStreamsPerActor: 1 });
    const solo = makeApp({ collab: single });
    const soloAdmin = await adminHeaders(solo.app);
    const old = sse(await solo.app.request("/api/decks/private-deck/collab/stream?sessionId=o", { headers: soloAdmin }));
    await old.next("presence");
    const fresh = sse(await solo.app.request("/api/decks/private-deck/collab/stream?sessionId=n", { headers: soloAdmin }));
    await fresh.next("presence");
    expect(await old.ended()).toBe(true);
    single.broadcast("private-deck", "comment_deleted", { id: "c_2" });
    expect((await fresh.next("comment_deleted")).id).toBe("c_2");
    await fresh.cancel();
    single.dispose();
  });

  it("F17: request bodies are limited per route without buffering for anonymous callers", async () => {
    const { app } = makeApp();
    const admin = await adminHeaders(app);
    const reviewer = await invite(app, admin, "private-deck", "reviewer", "Rita");

    expect(bodyLimitFor("POST", "/api/decks/x/assets")).toBeGreaterThan(25 * 1024 * 1024);
    expect(bodyLimitFor("POST", "/api/decks/x/sync/import")).toBeGreaterThan(512 * 1024 * 1024);
    expect(bodyLimitFor("POST", "/mcp")).toBeGreaterThan(512 * 1024 * 1024);
    expect(bodyLimitFor("PUT", "/api/decks/x/slides/s1")).toBeGreaterThan(32 * 1024 * 1024);

    // Without Content-Length the body is counted while it is read.
    const presence = await app.request("/api/decks/private-deck/collab/presence", {
      method: "POST",
      headers: reviewer.headers,
      body: JSON.stringify({ sessionId: "s", pad: "x".repeat(20 * 1024) }),
    });
    expect(presence.status).toBe(413);
    const comment = await app.request("/api/decks/private-deck/comments", {
      method: "POST",
      headers: reviewer.headers,
      body: JSON.stringify({ slideId: "01-intro", body: "hi", pad: "x".repeat(300 * 1024) }),
    });
    expect(comment.status).toBe(413);
    const deckMeta = await app.request("/api/decks", {
      method: "POST",
      headers: admin,
      body: JSON.stringify({ title: "Big", pad: "x".repeat(1100 * 1024) }),
    });
    expect(deckMeta.status).toBe(413);

    // A declared Content-Length over the limit is refused at once, even anonymously.
    const declared = await app.request("/api/decks/private-deck/slides/01-intro", {
      method: "PUT",
      headers: { ...JSON_HEADERS, "Content-Length": String(200 * 1024 * 1024) },
      body: "{}",
    });
    expect(declared.status).toBe(413);
    // An anonymous body to a private deck is refused before it is read.
    const anonymous = await app.request("/api/decks/private-deck/slides/01-intro", {
      method: "PUT",
      headers: JSON_HEADERS,
      body: JSON.stringify({ html: "x".repeat(2 * 1024 * 1024) }),
    });
    expect(anonymous.status).toBe(401);

    // Real content still fits: a 2 MB slide, a 1 MB asset, a normal comment.
    const bigSlide = await app.request("/api/decks/private-deck/slides/01-intro", {
      method: "PUT",
      headers: admin,
      body: JSON.stringify({ html: `<div>${"<p>lorem ipsum</p>".repeat(120_000)}</div>` }),
    });
    expect(bigSlide.status).toBe(200);
    const form = new FormData();
    form.append("file", new File([new Uint8Array(1024 * 1024)], "photo.png", { type: "image/png" }));
    const upload = await app.request("/api/decks/private-deck/assets", { method: "POST", headers: BEARER, body: form });
    expect(upload.status).toBe(201);
    const okComment = await app.request("/api/decks/private-deck/comments", {
      method: "POST",
      headers: reviewer.headers,
      body: JSON.stringify({
        slideId: "01-intro",
        body: "Please check",
        computedStyles: { fontSize: "56px", fontWeight: "800", color: "rgb(255, 255, 255)", backgroundColor: "rgba(0, 0, 0, 0)", padding: "0px" },
      }),
    });
    expect(okComment.status).toBe(201);
  });

  it("F17: cookie-authenticated writes from another site are refused, bearer and same-origin ones are not", async () => {
    const { app } = makeApp();
    const admin = await adminHeaders(app);
    const create = (headers: Record<string, string>, title: string) =>
      app.request("/api/decks", { method: "POST", headers, body: JSON.stringify({ title }) });

    expect((await create({ ...admin, "Sec-Fetch-Site": "cross-site" }, "A")).status).toBe(403);
    expect((await create({ ...admin, "Sec-Fetch-Site": "same-site" }, "B")).status).toBe(403);
    expect((await create({ ...admin, "Sec-Fetch-Site": "same-origin" }, "C")).status).toBe(201);
    expect((await create({ ...admin, "Sec-Fetch-Site": "none" }, "D")).status).toBe(201);
    expect((await create(admin, "E")).status).toBe(201); // CLI, curl, older browsers
    expect((await create({ ...JSON_HEADERS, ...BEARER, "Sec-Fetch-Site": "cross-site" }, "F")).status).toBe(201);
    expect((await create({ ...admin, ...BEARER, "Sec-Fetch-Site": "cross-site" }, "G")).status).toBe(201);
    // Reads are untouched.
    expect((await app.request("/api/decks", { headers: { ...admin, "Sec-Fetch-Site": "cross-site" } })).status).toBe(200);
  });

  it("F12: failed logins are throttled per client; a known browser and the right password get through", async () => {
    let clock = 1_000_000;
    const { app } = makeApp({ loginThrottle: { freeFailures: 3, now: () => clock } });
    const login = (password: string, headers: Record<string, string> = {}, ip = "203.0.113.7") =>
      app.request(
        "/api/auth/login",
        { method: "POST", headers: { ...JSON_HEADERS, ...headers }, body: JSON.stringify({ password }) },
        { incoming: { socket: { remoteAddress: ip } } },
      );

    // The admin's own browser signs in once and is remembered.
    const first = await login(ADMIN_PASSWORD, {}, "198.51.100.1");
    const device = cookiesFrom(first).dm_device;
    expect(device).toBeTruthy();
    expect(first.headers.getSetCookie().find((c) => c.startsWith("dm_device="))).toContain("Path=/api/auth");

    for (let i = 0; i < 3; i++) expect((await login("guess")).status).toBe(401);
    expect((await login("guess")).status).toBe(401); // starts a 1 s wait
    const blocked = await login(ADMIN_PASSWORD);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBe("1");
    // Waits double and never exceed the cap.
    clock += 1_100;
    expect((await login("guess")).status).toBe(401);
    expect((await login("guess")).headers.get("retry-after")).toBe("2");

    // Someone else at the same address does not lock out the admin's browser.
    expect((await login(ADMIN_PASSWORD, { Cookie: `dm_device=${device}` })).status).toBe(200);
    // Other addresses are unaffected; a forged device cookie counts as no cookie.
    expect((await login(ADMIN_PASSWORD, {}, "198.51.100.2")).status).toBe(200);
    expect((await login(ADMIN_PASSWORD, { Cookie: "dm_device=forged.value" })).status).toBe(429);

    // After the wait the right password works and clears the count.
    clock += 2_100;
    expect((await login(ADMIN_PASSWORD)).status).toBe(200);
    for (let i = 0; i < 3; i++) expect((await login("guess")).status).toBe(401);

    for (let i = 0; i < 30; i++) {
      clock += 120_000;
      await login("guess");
    }
    expect(Number((await login("guess")).headers.get("retry-after") ?? "0")).toBeLessThanOrEqual(60);
  });

  it("F12: X-Forwarded-For counts only behind DECKMASTER_TRUST_PROXY", async () => {
    const fail = (app: ReturnType<typeof createApp>, xff: string) =>
      app.request(
        "/api/auth/login",
        { method: "POST", headers: { ...JSON_HEADERS, "X-Forwarded-For": xff }, body: JSON.stringify({ password: "no" }) },
        { incoming: { socket: { remoteAddress: "127.0.0.1" } } },
      );

    // Without the opt-in the header is ignored: one proxy address, one bucket.
    const direct = makeApp({ trustProxyHops: 0, loginThrottle: { freeFailures: 1 } }).app;
    expect((await fail(direct, "192.0.2.1")).status).toBe(401);
    expect((await fail(direct, "192.0.2.1")).status).toBe(401);
    expect((await fail(direct, "192.0.2.99")).status).toBe(429);

    // Behind one trusted proxy, the address it appended (rightmost) counts;
    // what a client puts in front of it is ignored.
    const proxied = makeApp({ trustProxyHops: 1, loginThrottle: { freeFailures: 1 } }).app;
    expect((await fail(proxied, "spoofed, 192.0.2.1")).status).toBe(401);
    expect((await fail(proxied, "other-spoof, 192.0.2.1")).status).toBe(401);
    expect((await fail(proxied, "192.0.2.1")).status).toBe(429);
    expect((await fail(proxied, "192.0.2.2")).status).toBe(401);
    // IPv6 clients are counted per /64.
    expect((await fail(proxied, "2001:db8:1:2::1")).status).toBe(401);
    expect((await fail(proxied, "2001:db8:1:2::abcd")).status).toBe(401);
    expect((await fail(proxied, "2001:db8:1:2:ffff::1")).status).toBe(429);
  });

  it("F12: failed invite redemptions are throttled too", async () => {
    const { app } = makeApp({ inviteThrottle: { freeFailures: 2 } });
    const accept = () =>
      app.request("/api/invites/accept", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ slug: "private-deck", token: "dm_inv_wrong" }),
      });
    expect((await accept()).status).toBe(401);
    expect((await accept()).status).toBe(401);
    expect((await accept()).status).toBe(401);
    expect((await accept()).status).toBe(429);
    expect((await app.request("/api/invites/preview?slug=private-deck&token=x")).status).toBe(429);
    expect((await app.request("/api/invites/preview?slug=no-such-deck&token=x")).status).toBe(429);
  });

  it("F12: a valid invite goes through even while failures from the same address wait", async () => {
    const { app } = makeApp({ inviteThrottle: { freeFailures: 1 } });
    const admin = await adminHeaders(app);
    const fail = () =>
      app.request("/api/invites/accept", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ slug: "private-deck", token: "dm_inv_wrong" }),
      });
    await fail();
    await fail();
    expect((await fail()).status).toBe(429);
    // invite() accepts its fresh link from the same (test) address and expects 200.
    const reviewer = await invite(app, admin, "private-deck", "reviewer", "Rita");
    const preview = await app.request(`/api/invites/preview?slug=private-deck&token=${reviewer.token}`);
    expect(preview.status).toBe(200);
    expect((await fail()).status).toBe(429);
  });

  it("F8: a duplicate starts without the source's collaborators and temp files", async () => {
    const { app } = makeApp();
    const admin = await adminHeaders(app);
    const editor = await invite(app, admin, "private-deck", "editor", "Elena");
    fs.writeFileSync(path.join(dataDir, "decks", "private-deck", ".tmp-leftover"), "partial");
    fs.writeFileSync(path.join(dataDir, "decks", "private-deck", "assets", ".tmp-upload"), "partial");

    const copy = await app.request("/api/decks/private-deck/duplicate", {
      method: "POST",
      headers: admin,
      body: JSON.stringify({ slug: "private-deck-copy" }),
    });
    expect(copy.status).toBe(201);
    const copyDir = path.join(dataDir, "decks", "private-deck-copy");
    expect(fs.existsSync(path.join(copyDir, "collaborators.json"))).toBe(false);
    expect(fs.existsSync(path.join(copyDir, ".tmp-leftover"))).toBe(false);
    expect(fs.existsSync(path.join(copyDir, "assets", ".tmp-upload"))).toBe(false);
    expect(fs.existsSync(path.join(copyDir, "assets", "logo.png"))).toBe(true);

    const reuse = await app.request("/api/invites/accept", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ slug: "private-deck-copy", token: editor.token }),
    });
    expect(reuse.status).toBe(401);
    expect((await app.request("/api/decks/private-deck-copy", { headers: editor.headers })).status).toBe(401);
  });

  it("F10: asset uploads have a per-deck quota and keep a free-disk margin", async () => {
    const { app } = makeApp({}, { maxAssetsPerDeck: 3, maxAssetBytesPerDeck: 4096 });
    const admin = await adminHeaders(app);
    const editor = await invite(app, admin, "private-deck", "editor", "Elena");
    const upload = (name: string, size: number) => {
      const form = new FormData();
      form.append("file", new File([new Uint8Array(size)], name, { type: "image/png" }));
      return app.request("/api/decks/private-deck/assets", { method: "POST", headers: { Cookie: editor.headers.Cookie }, body: form });
    };
    expect((await upload("a.png", 1000)).status).toBe(201);
    expect((await upload("b.png", 1000)).status).toBe(201); // logo.png + a + b = 3 files
    expect((await upload("c.png", 10)).status).toBe(507);
    expect((await upload("a.png", 2000)).status).toBe(201); // replacing does not count twice
    expect((await upload("a.png", 3100)).status).toBe(507); // 3100 + b (1000) + logo (67) > 4096 bytes
    expect((await upload("a.png", 3000)).status).toBe(201); // 4067 bytes fit

    const full = makeApp({}, { minFreeDiskBytes: Number.MAX_SAFE_INTEGER });
    const form = new FormData();
    form.append("file", new File([TINY_PNG], "x.png", { type: "image/png" }));
    const refused = await full.app.request("/api/decks/public-deck/assets", { method: "POST", headers: BEARER, body: form });
    expect(refused.status).toBe(507);
    // Writes that free or barely use space keep working on a full disk.
    expect((await full.app.request("/api/decks/public-deck/assets/logo.png", { method: "DELETE", headers: BEARER })).status).toBe(200);
    const note = await full.app.request("/api/decks/public-deck/comments", {
      method: "POST",
      headers: { ...JSON_HEADERS, ...BEARER },
      body: JSON.stringify({ slideId: "01-intro", body: "still works" }),
    });
    expect(note.status).toBe(201);
  });

  it("F14: comment style hints are bounded, old oversized ones still load, and comments per deck are capped", async () => {
    const { app } = makeApp({}, { maxCommentsPerDeck: 3 });
    const admin = await adminHeaders(app);
    const post = (computedStyles?: Record<string, string>) =>
      app.request("/api/decks/private-deck/comments", {
        method: "POST",
        headers: admin,
        body: JSON.stringify({ slideId: "01-intro", body: "note", computedStyles }),
      });
    const tooMany = Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`k${i}`, "1px"]));
    expect((await post(tooMany)).status).toBe(400);
    expect((await post({ color: "x".repeat(300) })).status).toBe(400);
    expect((await post({ ["k".repeat(80)]: "1px" })).status).toBe(400);

    // A comment stored before the bound keeps loading, minus the oversized hint.
    const commentsFile = path.join(dataDir, "decks", "private-deck", "comments.json");
    fs.writeFileSync(
      commentsFile,
      JSON.stringify([
        {
          id: "c_old",
          slideId: "01-intro",
          author: "Tim",
          body: "Old",
          status: "open",
          createdAt: "2026-01-01T00:00:00.000Z",
          computedStyles: tooMany,
        },
      ]),
    );
    const deck = await (await app.request("/api/decks/private-deck", { headers: admin })).json();
    expect(deck.comments).toHaveLength(1);
    expect(deck.comments[0].computedStyles).toBeUndefined();

    expect((await post({ color: "red" })).status).toBe(201);
    expect((await post()).status).toBe(201);
    expect((await post()).status).toBe(413);
    expect((await app.request("/api/decks/private-deck/comments/c_old", { method: "DELETE", headers: admin })).status).toBe(200);
    expect((await post()).status).toBe(201);
  });

  it("F14: the comment file size is capped but resolving and deleting always work", async () => {
    const { app } = makeApp({}, { maxCommentsFileBytes: 12_000 });
    const admin = await adminHeaders(app);
    const ids: string[] = [];
    for (;;) {
      const res = await app.request("/api/decks/private-deck/comments", {
        method: "POST",
        headers: admin,
        body: JSON.stringify({ slideId: "01-intro", body: "x".repeat(3000) }),
      });
      if (res.status !== 201) {
        expect(res.status).toBe(413);
        break;
      }
      ids.push((await res.json()).comment.id);
      expect(ids.length).toBeLessThan(10);
    }
    expect(ids.length).toBeGreaterThan(1);
    const del = await app.request(`/api/decks/private-deck/comments/${ids[0]}`, { method: "DELETE", headers: admin });
    expect(del.status).toBe(200);
  });

  it("F21/F22: slide HTML and deck CSS are capped on every write path", async () => {
    const { app } = makeApp({}, { maxSlideHtmlBytes: 5000 });
    const admin = await adminHeaders(app);
    const big = "<p>" + "x".repeat(6000) + "</p>";

    const put = await app.request("/api/decks/private-deck/slides/01-intro", {
      method: "PUT",
      headers: admin,
      body: JSON.stringify({ html: big }),
    });
    expect(put.status).toBe(413);
    const create = await app.request("/api/decks/private-deck/slides", {
      method: "POST",
      headers: admin,
      body: JSON.stringify({ title: "Big", html: big }),
    });
    expect(create.status).toBe(413);
    const mcp = await mcpCall(app, "upsert_slide", { slug: "private-deck", slideId: "09-big", html: big });
    expect(mcp.isError).toBe(true);
    const bundle = await (await app.request("/api/decks/private-deck/sync/bundle", { headers: BEARER })).json();
    bundle.slides["01-intro.html"] = big;
    const push = await app.request("/api/decks/private-deck/sync/import", {
      method: "POST",
      headers: { ...JSON_HEADERS, ...BEARER },
      body: JSON.stringify(bundle),
    });
    expect(push.status).toBe(413);
    // Nothing was half-written.
    expect(fs.readFileSync(path.join(dataDir, "decks", "private-deck", "slides", "01-intro.html"), "utf8")).toContain("Hello");

    // Deck CSS: the 2 MB theme cap for edits.
    const twoMb = 2 * 1024 * 1024;
    const css = (bytes: number) => `.slide{}/*${"x".repeat(bytes - 12)}*/`;
    const patchCss = (deckCss: string) =>
      app.request("/api/decks/private-deck", { method: "PATCH", headers: admin, body: JSON.stringify({ deckCss }) });
    expect((await patchCss(css(twoMb))).status).toBe(200);
    expect((await patchCss(css(twoMb + 1))).status).toBe(413);
    // A deck whose CSS is already larger (e.g. from an HTML import) stays editable at that size.
    fs.writeFileSync(path.join(dataDir, "decks", "private-deck", "theme.css"), css(3 * 1024 * 1024));
    expect((await patchCss(css(3 * 1024 * 1024))).status).toBe(200);
    expect((await patchCss(css(3 * 1024 * 1024 - 100))).status).toBe(200);
    expect((await patchCss(css(3 * 1024 * 1024))).status).toBe(413);
  });

  it("F14/F21/F22: the anonymous deck list reads nothing of decks it cannot show", async () => {
    const { app } = makeApp();
    // Unreadable files in the private deck would fail any read of them.
    const privateDir = path.join(dataDir, "decks", "private-deck");
    const list = await app.request("/api/decks");
    expect(list.status).toBe(200);
    fs.writeFileSync(path.join(privateDir, "comments.json"), "{ not json");
    fs.rmSync(path.join(privateDir, "slides", "01-intro.html"));
    fs.mkdirSync(path.join(privateDir, "slides", "01-intro.html"));
    const anonymous = await app.request("/api/decks");
    expect(anonymous.status).toBe(200);
    expect((await anonymous.json()).decks.map((d: { slug: string }) => d.slug)).toEqual(["public-deck"]);
    expect((await app.request("/api/decks", { headers: BEARER })).status).toBe(500);
  });

  it("F18/F20/F23: the HTML export reads only referenced assets, once, and substitutes in one pass", async () => {
    const { app, store } = makeApp();
    const assetsDir = path.join(dataDir, "decks", "public-deck", "assets");
    await store.ensureSeeded();
    // A file whose base64 is literally "assets/x", next to an asset named "x":
    // re-scanning inserted data would expand it a second time.
    fs.writeFileSync(path.join(assetsDir, "blob.bin"), Buffer.from("assets/x", "base64"));
    fs.writeFileSync(path.join(assetsDir, "x"), Buffer.from("X"));
    fs.writeFileSync(path.join(assetsDir, "unused.mp4"), new Uint8Array(4096));
    fs.writeFileSync(
      path.join(dataDir, "decks", "public-deck", "slides", "02-more.html"),
      '<img src="assets/logo.png"><a href="assets/blob.bin">b</a><img src="./assets/logo.png"><img src="assets/x">',
    );

    const reads: string[] = [];
    const original = store.readAsset.bind(store);
    vi.spyOn(store, "readAsset").mockImplementation(async (slug, filename) => {
      reads.push(filename);
      return original(slug, filename);
    });

    const res = await app.request("/api/decks/public-deck/export/html");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="public-deck.html"');
    const html = await res.text();
    expect(reads.sort()).toEqual(["blob.bin", "logo.png", "x"]);

    const logoUri = `data:image/png;base64,${TINY_PNG.toString("base64")}`;
    expect(html.split(logoUri)).toHaveLength(4); // three references, three copies in the file
    expect(html).not.toContain("assets/logo.png");
    expect(html).toContain('href="data:application/octet-stream;base64,assets/x"');
    expect(html).toContain(`src="data:application/octet-stream;base64,${Buffer.from("X").toString("base64")}"`);
    expect(html).toContain("const playSlide");
  });

  it("F23: exports queue for a slot instead of all running at once", async () => {
    const queue = new SlotQueue(1, 1);
    const release1 = await queue.acquire();
    let second = false;
    const waiting = queue.acquire().then((release) => {
      second = true;
      return release;
    });
    await expect(queue.acquire()).rejects.toBeInstanceOf(QueueFullError);
    await sleep(5);
    expect(second).toBe(false);
    release1();
    (await waiting)();
    expect(second).toBe(true);
    const aborted = new AbortController();
    const held = await queue.acquire();
    const cancelled = queue.acquire(aborted.signal);
    aborted.abort();
    await expect(cancelled).rejects.toThrow();
    expect(queue.waitingCount).toBe(0);
    held();

    // Over HTTP: a download holds its slot until it has been read.
    const { app } = makeApp({ exportQueue: new SlotQueue(1, 0) });
    const first = await app.request("/api/decks/public-deck/export/html");
    expect(first.status).toBe(200);
    expect((await app.request("/api/decks/public-deck/export/html")).status).toBe(503);
    await first.text();
    expect((await app.request("/api/decks/public-deck/export/html")).status).toBe(200);
  });

  it("F19/F11: assets are streamed from disk with ranges and keep their isolation headers", async () => {
    const { app, store } = makeApp();
    await store.ensureSeeded();
    const video = Buffer.alloc(300_000);
    for (let i = 0; i < video.length; i++) video[i] = i % 251;
    fs.writeFileSync(path.join(dataDir, "decks", "public-deck", "assets", "clip.mp4"), video);
    const readAsset = vi.spyOn(store, "readAsset");

    const one = await app.request("/decks/public-deck/assets/clip.mp4", { headers: { Range: "bytes=1000-1000" } });
    expect(one.status).toBe(206);
    expect(one.headers.get("content-range")).toBe(`bytes 1000-1000/${video.length}`);
    expect(one.headers.get("content-length")).toBe("1");
    expect([...new Uint8Array(await one.arrayBuffer())]).toEqual([video[1000]]);

    const full = await app.request("/decks/public-deck/assets/clip.mp4");
    expect(full.status).toBe(200);
    expect(full.headers.get("content-length")).toBe(String(video.length));
    expect(full.headers.get("content-type")).toBe("video/mp4");
    expect(full.headers.get("accept-ranges")).toBe("bytes");
    expect(full.headers.get("content-security-policy")).toBe("sandbox");
    expect(full.headers.get("x-content-type-options")).toBe("nosniff");
    expect(Buffer.from(await full.arrayBuffer()).equals(video)).toBe(true);

    const tail = await app.request("/decks/public-deck/assets/clip.mp4", { headers: { Range: "bytes=-10" } });
    expect(Buffer.from(await tail.arrayBuffer()).equals(video.subarray(video.length - 10))).toBe(true);
    expect((await app.request("/decks/public-deck/assets/clip.mp4", { headers: { Range: "bytes=400000-" } })).status).toBe(416);
    expect((await app.request("/decks/public-deck/assets/nope.png")).status).toBe(404);
    expect(readAsset).not.toHaveBeenCalled();

    const markdown = await app.request("/api/decks/public-deck/comments?format=markdown");
    expect(markdown.headers.get("x-content-type-options")).toBe("nosniff");
  });
});
