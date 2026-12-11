import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import JSZip from "jszip";
import { createApp } from "../src/server/app.js";
import { readDecktronEnv } from "../src/server/env.js";
import { flushGitCommits, scheduleGitCommit } from "../src/server/git-sync.js";
import { DeckStore, safeResolve } from "../src/server/store.js";
import { CodexError } from "../src/server/codex.js";
import type { ImageGenerator } from "../src/server/image-gen.js";
import type { WordingService } from "../src/server/wording.js";
import { assertPptxWithinLimits } from "../src/server/operations.js";
import { FullDeckPayloadSchema, SyncBundleSchema } from "../src/shared/schema.js";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

const STANDALONE_HTML = `<!doctype html>
<html><head><title>Imported Talk</title><style>.x { color: red; }</style></head>
<body>
  <section class="slide" data-sec="intro" data-notes="Say hello"><div class="content"><h1 class="h1">Hello</h1></div></section>
  <section class="slide" data-sec="end"><div class="content"><h2 class="h2">Bye</h2></div></section>
</body></html>`;

async function buildPptx(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    "ppt/theme/theme1.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Acme">
  <a:themeElements>
    <a:clrScheme name="Acme">
      <a:dk1><a:srgbClr val="141820"/></a:dk1><a:lt1><a:srgbClr val="FAF8F4"/></a:lt1>
      <a:dk2><a:srgbClr val="1E293B"/></a:dk2><a:lt2><a:srgbClr val="E2E8F0"/></a:lt2>
      <a:accent1><a:srgbClr val="2563EB"/></a:accent1><a:accent2><a:srgbClr val="EA580C"/></a:accent2>
      <a:accent3><a:srgbClr val="F59E0B"/></a:accent3><a:accent4><a:srgbClr val="0D9488"/></a:accent4>
      <a:accent5><a:srgbClr val="7C3AED"/></a:accent5><a:accent6><a:srgbClr val="DB2777"/></a:accent6>
    </a:clrScheme>
    <a:fontScheme name="Acme">
      <a:majorFont><a:latin typeface="Newsreader"/></a:majorFont>
      <a:minorFont><a:latin typeface="Inter"/></a:minorFont>
    </a:fontScheme>
  </a:themeElements>
</a:theme>`,
  );
  zip.file("ppt/media/brand-mark.png", TINY_PNG);
  return zip.generateAsync({ type: "nodebuffer" });
}

function seedFixtureWorkspace(seedDir: string): void {
  const themeDir = path.join(seedDir, "themes", "midnight-navy");
  fs.mkdirSync(themeDir, { recursive: true });
  fs.writeFileSync(
    path.join(themeDir, "theme.json"),
    JSON.stringify(
      {
        name: "midnight-navy",
        label: "Midnight Navy",
        description: "Deep navy theme",
        colorScheme: "dark",
        tokens: { "--dm-bg": "#0B1830", "--dm-accent": "#7DD3FC" },
        fonts: ["Lato", "Inter"],
      },
      null,
      2,
    ),
  );
  fs.writeFileSync(
    path.join(themeDir, "theme.css"),
    ":root { --dm-bg: #0B1830; --dm-accent: #7DD3FC; }\n",
  );

  const now = "2026-12-01T00:00:00.000Z";
  const publicDeckDir = path.join(seedDir, "decks", "public-demo");
  fs.mkdirSync(path.join(publicDeckDir, "slides"), { recursive: true });
  fs.mkdirSync(path.join(publicDeckDir, "assets"), { recursive: true });
  fs.writeFileSync(
    path.join(publicDeckDir, "deck.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        slug: "public-demo",
        title: "Public Demo Deck",
        subtitle: "Seeded public deck",
        author: "Tim",
        theme: "midnight-navy",
        visibility: "public",
        brand: { name: "DeckMaster", sublabel: "Demo" },
        sections: { intro: "Introduction" },
        demoBaseUrl: "",
        tokens: {},
        slides: [
          {
            id: "01-intro",
            file: "01-intro.html",
            title: "Welcome",
            section: "intro",
            notes: "Opening remarks",
            hidden: false,
          },
          {
            id: "02-hidden",
            file: "02-hidden.html",
            title: "Hidden Slide",
            notes: "",
            hidden: true,
          },
        ],
        createdAt: now,
        updatedAt: now,
      },
      null,
      2,
    ),
  );
  fs.writeFileSync(
    path.join(publicDeckDir, "slides", "01-intro.html"),
    '<div class="content fill"><h1 class="h1">Public Demo</h1><img src="assets/logo.png" /></div>',
  );
  fs.writeFileSync(
    path.join(publicDeckDir, "slides", "02-hidden.html"),
    '<div class="content"><h2 class="h2">Secret Slide</h2></div>',
  );
  fs.writeFileSync(path.join(publicDeckDir, "assets", "logo.png"), TINY_PNG);
  fs.writeFileSync(path.join(publicDeckDir, "comments.json"), "[]");

  const privateDeckDir = path.join(seedDir, "decks", "private-roadmap");
  fs.mkdirSync(path.join(privateDeckDir, "slides"), { recursive: true });
  fs.mkdirSync(path.join(privateDeckDir, "assets"), { recursive: true });
  fs.writeFileSync(
    path.join(privateDeckDir, "deck.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        slug: "private-roadmap",
        title: "Private Roadmap",
        subtitle: "Internal only",
        author: "Tim",
        theme: "midnight-navy",
        visibility: "private",
        slides: [
          {
            id: "01-roadmap",
            file: "01-roadmap.html",
            title: "Roadmap",
            notes: "",
            hidden: false,
          },
        ],
        createdAt: now,
        updatedAt: "2026-12-02T00:00:00.000Z",
      },
      null,
      2,
    ),
  );
  fs.writeFileSync(
    path.join(privateDeckDir, "slides", "01-roadmap.html"),
    '<div class="content"><h1 class="h1">Confidential</h1></div>',
  );
  fs.writeFileSync(path.join(privateDeckDir, "comments.json"), "[]");
}

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get("set-cookie");
  if (!setCookie) {
    throw new Error("Missing Set-Cookie header");
  }
  const match = setCookie.match(/dm_session=([^;]+)/);
  if (!match) {
    throw new Error(`dm_session not found in Set-Cookie: ${setCookie}`);
  }
  return `dm_session=${match[1]}`;
}

async function mcpPost(
  app: ReturnType<typeof createApp>,
  payload: Record<string, unknown>,
  headers: Record<string, string> = {},
): Promise<Response> {
  return app.request("/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...headers,
    },
    body: JSON.stringify(payload),
  });
}

describe("DeckMaster Backend Server", () => {
  let tmpRoot: string;
  let seedDir: string;
  let dataDir: string;
  let clientDir: string;

  const ADMIN_PASSWORD = "test-admin-password";
  const API_TOKEN = "test-api-token-12345";
  const SESSION_SECRET = "test-session-secret";

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "deckmaster-test-"));
    seedDir = path.join(tmpRoot, "seed");
    dataDir = path.join(tmpRoot, "data");
    clientDir = path.join(tmpRoot, "client");

    seedFixtureWorkspace(seedDir);
    fs.mkdirSync(path.join(clientDir, "assets"), { recursive: true });
    fs.writeFileSync(path.join(clientDir, "index.html"), "<!doctype html><html><body>SPA</body></html>");
    fs.writeFileSync(path.join(clientDir, "assets", "app.js"), "console.log('deckmaster');");
  });

  afterEach(() => {
    delete process.env.GIT_AUTOCOMMIT;
    delete process.env.GIT_AUTOPUSH;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  function createTestApp(allowInsecureDev = false) {
    return createApp({
      dataDir,
      seedDir,
      clientDir,
      auth: {
        adminPassword: ADMIN_PASSWORD,
        apiToken: API_TOKEN,
        sessionSecret: SESSION_SECRET,
        allowInsecureDev,
      },
    });
  }

  async function loginAsAdmin(app: ReturnType<typeof createApp>): Promise<string> {
    const res = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: ADMIN_PASSWORD }),
    });
    expect(res.status).toBe(200);
    return extractSessionCookie(res);
  }

  it("responds to health check and auth status", async () => {
    const app = createTestApp();

    const healthRes = await app.request("/api/health");
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ ok: true, version: "0.1.0" });

    const statusBefore = await app.request("/api/auth/status");
    expect(statusBefore.status).toBe(200);
    expect(await statusBefore.json()).toEqual({
      authenticated: false,
      authConfigured: true,
      allowInsecureDev: false,
      hasPassword: true,
    });
  });

  it("supports login cookie, secure flag over https, session auth, and logout", async () => {
    const app = createTestApp();

    const badLogin = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "wrong-password" }),
    });
    expect(badLogin.status).toBe(401);

    const loginRes = await app.request("/api/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-proto": "https",
      },
      body: JSON.stringify({ password: ADMIN_PASSWORD }),
    });
    expect(loginRes.status).toBe(200);
    const setCookie = loginRes.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Path=/");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Max-Age=604800");
    expect(setCookie).toContain("Secure");

    const cookie = extractSessionCookie(loginRes);
    const statusAfter = await app.request("/api/auth/status", {
      headers: { Cookie: cookie },
    });
    expect((await statusAfter.json()).authenticated).toBe(true);

    const logoutRes = await app.request("/api/auth/logout", {
      method: "POST",
      headers: { Cookie: cookie },
    });
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("rejects unauthorized mutations and private deck access, while isolating public/unlisted/private decks", async () => {
    const app = createTestApp();

    // Unauthenticated list only returns public decks
    const unauthList = await app.request("/api/decks");
    expect(unauthList.status).toBe(200);
    const unauthListJson = await unauthList.json();
    expect(unauthListJson.decks).toHaveLength(1);
    expect(unauthListJson.decks[0].slug).toBe("public-demo");

    // Public deck is readable unauthenticated (and assets/slides/comments/export work)
    const publicRes = await app.request("/api/decks/public-demo");
    expect(publicRes.status).toBe(200);
    const publicJson = FullDeckPayloadSchema.parse(await publicRes.json());
    expect(publicJson.manifest.title).toBe("Public Demo Deck");

    // Private deck is blocked unauthenticated
    expect((await app.request("/api/decks/private-roadmap")).status).toBe(401);
    expect((await app.request("/api/decks/private-roadmap/slides/01-roadmap")).status).toBe(401);
    expect((await app.request("/api/decks/private-roadmap/comments")).status).toBe(401);
    expect((await app.request("/api/decks/private-roadmap/export/html")).status).toBe(401);

    // Unauthenticated mutations fail with 401
    const unauthCreate = await app.request("/api/decks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug: "hacked", title: "Hacked" }),
    });
    expect(unauthCreate.status).toBe(401);
    expect(await unauthCreate.json()).toEqual({ error: "Unauthorized" });

    // Authenticated via cookie can view private deck and switch to unlisted with auto shareToken
    const cookie = await loginAsAdmin(app);
    const authPrivate = await app.request("/api/decks/private-roadmap", {
      headers: { Cookie: cookie },
    });
    expect(authPrivate.status).toBe(200);

    const patchUnlisted = await app.request("/api/decks/private-roadmap", {
      method: "PATCH",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ visibility: "unlisted" }),
    });
    expect(patchUnlisted.status).toBe(200);
    const unlistedPayload = await patchUnlisted.json();
    const shareToken: string = unlistedPayload.manifest.shareToken;
    expect(shareToken).toMatch(/^[a-f0-9]{24}$/);

    // Unlisted deck still hidden from unauth list & unauth access without valid token
    expect((await (await app.request("/api/decks")).json()).decks).toHaveLength(1);
    expect((await app.request("/api/decks/private-roadmap")).status).toBe(401);
    expect((await app.request("/api/decks/private-roadmap?token=wrong")).status).toBe(401);

    // Unlisted deck works with matching ?token=<shareToken> and strips shareToken from unauth response
    const sharedRes = await app.request(`/api/decks/private-roadmap?token=${shareToken}`);
    expect(sharedRes.status).toBe(200);
    const sharedJson = await sharedRes.json();
    expect(sharedJson.manifest.slug).toBe("private-roadmap");
    expect(sharedJson.manifest.shareToken).toBeUndefined();

    // Regenerating token invalidates old token
    const regenRes = await app.request("/api/decks/private-roadmap", {
      method: "PATCH",
      headers: { Authorization: `Bearer ${API_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ regenerateShareToken: true }),
    });
    const newToken = (await regenRes.json()).manifest.shareToken;
    expect(newToken).toMatch(/^[a-f0-9]{24}$/);
    expect(newToken).not.toBe(shareToken);
    expect((await app.request(`/api/decks/private-roadmap?token=${shareToken}`)).status).toBe(401);
    expect((await app.request(`/api/decks/private-roadmap?token=${newToken}`)).status).toBe(200);
  });

  it("supports themes listing, deck lifecycle, slide CRUD + reorder, and comments CRUD", async () => {
    const app = createTestApp();
    const cookie = await loginAsAdmin(app);
    const headers = { Cookie: cookie, "Content-Type": "application/json" };

    const themesRes = await app.request("/api/themes");
    expect(themesRes.status).toBe(200);
    expect((await themesRes.json()).themes.map((t: { name: string }) => t.name)).toContain(
      "midnight-navy",
    );
    expect((await app.request("/api/themes/midnight-navy")).status).toBe(200);
    expect((await app.request("/api/themes/does-not-exist")).status).toBe(404);

    // Create deck with starter slides
    const createRes = await app.request("/api/decks", {
      method: "POST",
      headers,
      body: JSON.stringify({
        slug: "launch-deck",
        title: "Launch Deck",
        subtitle: "Q1 Release",
        visibility: "public",
      }),
    });
    expect(createRes.status).toBe(201);
    const created = FullDeckPayloadSchema.parse(await createRes.json());
    expect(created.slides).toHaveLength(2);
    expect(created.slides[0].id).toBe("01-title");

    // Update deck meta & deckCss
    const patchRes = await app.request("/api/decks/launch-deck", {
      method: "PATCH",
      headers,
      body: JSON.stringify({
        title: "Launch Deck v2",
        tokens: { "--dm-accent": "#38BDF8" },
        deckCss: ".custom-banner { color: #38BDF8; }",
      }),
    });
    expect(patchRes.status).toBe(200);
    const patched = await patchRes.json();
    expect(patched.manifest.title).toBe("Launch Deck v2");
    expect(patched.deckCss).toContain(".custom-banner");

    // Create slide
    const addSlideRes = await app.request("/api/decks/launch-deck/slides", {
      method: "POST",
      headers,
      body: JSON.stringify({
        id: "03-metrics",
        title: "Metrics",
        html: '<div class="content"><h2 class="h2">99.9%</h2></div>',
        notes: "Highlight SLA",
        insertAfterId: "01-title",
      }),
    });
    expect(addSlideRes.status).toBe(201);
    const addedSlidePayload = await addSlideRes.json();
    expect(addedSlidePayload.slide.id).toBe("03-metrics");
    expect(addedSlidePayload.manifest.slides.map((s: { id: string }) => s.id)).toEqual([
      "01-title",
      "03-metrics",
      "02-content",
    ]);

    // Upsert existing slide
    const upsertRes = await app.request("/api/decks/launch-deck/slides/03-metrics", {
      method: "PUT",
      headers,
      body: JSON.stringify({
        html: '<div class="content"><h2 class="h2">99.99%</h2></div>',
        title: "Updated Metrics",
      }),
    });
    expect(upsertRes.status).toBe(200);
    const upsertedPayload = await upsertRes.json();
    expect(upsertedPayload.slide.html).toContain("99.99%");
    expect(upsertedPayload.manifest.slug).toBe("launch-deck");

    // Reorder slides (must match literal /reorder before /:slideId)
    const reorderRes = await app.request("/api/decks/launch-deck/slides/reorder", {
      method: "PUT",
      headers,
      body: JSON.stringify({
        slideIds: ["03-metrics", "01-title", "02-content"],
      }),
    });
    expect(reorderRes.status).toBe(200);
    const reordered = await reorderRes.json();
    expect(reordered.manifest.slides.map((s: { id: string }) => s.id)).toEqual([
      "03-metrics",
      "01-title",
      "02-content",
    ]);

    // Delete slide
    const delSlideRes = await app.request("/api/decks/launch-deck/slides/02-content", {
      method: "DELETE",
      headers: { Cookie: cookie },
    });
    expect(delSlideRes.status).toBe(200);
    const delSlidePayload = await delSlideRes.json();
    expect(delSlidePayload.manifest.slides.map((s: { id: string }) => s.id)).toEqual([
      "03-metrics",
      "01-title",
    ]);

    // Comments add, filter, resolve, delete
    const addCommentRes = await app.request("/api/decks/launch-deck/comments", {
      method: "POST",
      headers,
      body: JSON.stringify({
        slideId: "03-metrics",
        selector: "h2.h2",
        textSnippet: "99.99%",
        xPct: 25,
        yPct: 40,
        body: "Make this metric larger",
      }),
    });
    expect(addCommentRes.status).toBe(201);
    const { comment } = await addCommentRes.json();
    expect(comment.status).toBe("open");

    const resolveRes = await app.request(`/api/decks/launch-deck/comments/${comment.id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ status: "resolved" }),
    });
    expect(resolveRes.status).toBe(200);
    const { comment: resolved } = await resolveRes.json();
    expect(resolved.status).toBe("resolved");
    expect(resolved.resolvedAt).toBeTruthy();

    const openOnly = await (
      await app.request("/api/decks/launch-deck/comments?status=open")
    ).json();
    expect(openOnly.comments).toHaveLength(0);

    const delCommentRes = await app.request(`/api/decks/launch-deck/comments/${comment.id}`, {
      method: "DELETE",
      headers: { Cookie: cookie },
    });
    expect(delCommentRes.status).toBe(200);

    // Delete deck
    const delDeckRes = await app.request("/api/decks/launch-deck", {
      method: "DELETE",
      headers: { Cookie: cookie },
    });
    expect(delDeckRes.status).toBe(200);
    expect((await app.request("/api/decks/launch-deck")).status).toBe(404);
  });

  it("uploads assets, exports standalone HTML with embedded data URI, and syncs bundles", async () => {
    const app = createTestApp();
    const cookie = await loginAsAdmin(app);

    // Upload asset via multipart/form-data
    const form = new FormData();
    form.append("file", new File([TINY_PNG], "Hero Image (1).png", { type: "image/png" }));

    const uploadRes = await app.request("/api/decks/public-demo/assets", {
      method: "POST",
      headers: { Cookie: cookie },
      body: form,
    });
    expect(uploadRes.status).toBe(201);
    const uploaded = await uploadRes.json();
    expect(uploaded.filename).toBe("hero-image-1.png");
    expect(uploaded.url).toBe("/decks/public-demo/assets/hero-image-1.png");

    // Fetch binary asset
    const assetRes = await app.request("/decks/public-demo/assets/hero-image-1.png");
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await assetRes.arrayBuffer())).toEqual(TINY_PNG);

    // Standalone HTML export embeds data URI asset and omits hidden slides
    const exportRes = await app.request("/api/decks/public-demo/export/html");
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers.get("content-type")).toContain("text/html; charset=utf-8");
    expect(exportRes.headers.get("content-disposition")).toBe(
      'attachment; filename="public-demo.html"',
    );
    const html = await exportRes.text();
    const expectedDataUri = `data:image/png;base64,${TINY_PNG.toString("base64")}`;
    expect(html).toContain(expectedDataUri);
    expect(html).not.toContain("Secret Slide");

    // Export sync bundle and import into a new deck slug
    const bundleRes = await app.request("/api/decks/public-demo/sync/bundle", {
      headers: { Cookie: cookie },
    });
    expect(bundleRes.status).toBe(200);
    const bundle = SyncBundleSchema.parse(await bundleRes.json());
    expect(bundle.assets["logo.png"]).toBe(TINY_PNG.toString("base64"));

    // Slug mismatch rejected
    const mismatchRes = await app.request("/api/decks/cloned-demo/sync/import", {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify(bundle),
    });
    expect(mismatchRes.status).toBe(400);

    // Matching slug succeeds cleanly
    bundle.manifest.slug = "cloned-demo";
    const importRes = await app.request("/api/decks/cloned-demo/sync/import", {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify(bundle),
    });
    expect(importRes.status).toBe(200);
    const imported = FullDeckPayloadSchema.parse(await importRes.json());
    expect(imported.manifest.slug).toBe("cloned-demo");
    expect(imported.slides).toHaveLength(2);
  });

  it("rejects path traversal across store, deck assets, and client assets", async () => {
    const app = createTestApp();

    expect(() => safeResolve(dataDir, "../etc/passwd")).toThrow();
    expect(() => safeResolve(dataDir, "decks/foo\0bar")).toThrow();

    const store = new DeckStore(dataDir, seedDir);
    await store.ensureSeeded();
    await expect(store.readAsset("public-demo", "../deck.json")).rejects.toThrow();
    await expect(store.getSlide("public-demo", "../deck")).rejects.toThrow();

    const traversal1 = await app.request("/decks/public-demo/assets/..%2F..%2Fpackage.json");
    expect(traversal1.status).toBeGreaterThanOrEqual(400);
    expect(traversal1.status).toBeLessThan(500);

    const invalidFilename = await app.request("/decks/public-demo/assets/.hidden");
    expect(invalidFilename.status).toBe(400);

    const traversalDotDot = await app.request("/decks/public-demo/assets/..");
    expect(traversalDotDot.status).toBeGreaterThanOrEqual(400);
    expect(traversalDotDot.status).toBeLessThan(500);

    const traversal3 = await app.request("/api/decks/..%2Fseed");
    expect(traversal3.status).toBeGreaterThanOrEqual(400);
    expect(traversal3.status).toBeLessThan(500);

    const traversal4 = await app.request("/assets/..%2F..%2Fpackage.json");
    expect(traversal4.status).toBe(400);

    const missingClientAsset = await app.request("/assets/does-not-exist.js");
    expect(missingClientAsset.status).toBe(404);

    // Unknown /api/* and /decks/* return 404 JSON rather than SPA index.html
    const unknownApi = await app.request("/api/nonexistent");
    expect(unknownApi.status).toBe(404);
    expect(await unknownApi.json()).toEqual({ error: "Not found" });

    const unknownDecks = await app.request("/decks/public-demo/unknown/route");
    expect(unknownDecks.status).toBe(404);

    // SPA routes serve index.html and static /assets/* serves JS
    const spaRoot = await app.request("/");
    expect(spaRoot.status).toBe(200);
    expect(await spaRoot.text()).toContain("SPA");

    const spaDeck = await app.request("/public-demo");
    expect(spaDeck.status).toBe(200);
    expect(await spaDeck.text()).toContain("SPA");

    const clientJs = await app.request("/assets/app.js");
    expect(clientJs.status).toBe(200);
    expect(await clientJs.text()).toContain("deckmaster");
  });

  it("handles MCP initialize, tools/list, and tools/call over /mcp with Bearer auth", async () => {
    const app = createTestApp();
    const cookie = await loginAsAdmin(app);

    // /mcp rejects unauthenticated and cookie-only requests when API token is configured
    expect(
      (
        await mcpPost(app, {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: "test", version: "1.0.0" },
          },
        })
      ).status,
    ).toBe(401);

    expect(
      (
        await mcpPost(
          app,
          { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
          { Cookie: cookie },
        )
      ).status,
    ).toBe(401);

    const authHeaders = { Authorization: `Bearer ${API_TOKEN}` };

    // 1. initialize
    const initRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "vitest", version: "0.1.0" },
        },
      },
      authHeaders,
    );
    expect(initRes.status).toBe(200);
    const initJson = await initRes.json();
    expect(initJson.result.serverInfo.name).toBe("decktron");

    // 2. tools/list
    const listToolsRes = await mcpPost(
      app,
      { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
      authHeaders,
    );
    expect(listToolsRes.status).toBe(200);
    const listToolsJson = await listToolsRes.json();
    const toolNames = listToolsJson.result.tools.map((t: { name: string }) => t.name);
    expect(toolNames).toEqual(
      expect.arrayContaining([
        "list_themes",
        "list_decks",
        "get_deck",
        "create_deck",
        "update_deck_meta",
        "get_slide",
        "upsert_slide",
        "delete_slide",
        "reorder_slides",
        "list_comments",
        "resolve_comment",
      ]),
    );

    // 3. tools/call -> list_decks
    const listDecksRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "list_decks", arguments: {} },
      },
      authHeaders,
    );
    expect(listDecksRes.status).toBe(200);
    const listDecksJson = await listDecksRes.json();
    const decksPayload = JSON.parse(listDecksJson.result.content[0].text);
    expect(decksPayload.decks.map((d: { slug: string }) => d.slug)).toEqual(
      expect.arrayContaining(["public-demo", "private-roadmap"]),
    );

    // 4. tools/call -> upsert_slide
    const upsertRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "upsert_slide",
          arguments: {
            slug: "public-demo",
            slideId: "03-mcp-added",
            title: "Created via MCP",
            html: '<div class="content"><h2 class="h2">MCP Slide</h2></div>',
            notes: "Generated by AI",
          },
        },
      },
      authHeaders,
    );
    expect(upsertRes.status).toBe(200);
    const upsertJson = await upsertRes.json();
    expect(upsertJson.result.isError).toBeFalsy();
    const slideData = JSON.parse(upsertJson.result.content[0].text);
    expect(slideData.id).toBe("03-mcp-added");
    expect(slideData.html).toContain("MCP Slide");

    // Verify slide persisted in REST API
    const checkSlideRes = await app.request("/api/decks/public-demo/slides/03-mcp-added");
    expect(checkSlideRes.status).toBe(200);
    expect((await checkSlideRes.json()).title).toBe("Created via MCP");

    // 5. Exercise remaining MCP tools end-to-end
    const listThemesRes = await mcpPost(
      app,
      { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "list_themes", arguments: {} } },
      authHeaders,
    );
    expect(JSON.parse((await listThemesRes.json()).result.content[0].text).themes).toHaveLength(1);

    const createDeckMcp = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: {
          name: "create_deck",
          arguments: { slug: "mcp-deck", title: "MCP Deck", visibility: "private" },
        },
      },
      authHeaders,
    );
    expect((await createDeckMcp.json()).result.isError).toBeFalsy();

    const updateMetaMcp = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: {
          name: "update_deck_meta",
          arguments: { slug: "mcp-deck", subtitle: "Updated via MCP", deckCss: ".x { color: red; }" },
        },
      },
      authHeaders,
    );
    expect(JSON.parse((await updateMetaMcp.json()).result.content[0].text).deckCss).toContain(".x");

    const getSlideMcp = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 8,
        method: "tools/call",
        params: { name: "get_slide", arguments: { slug: "mcp-deck", slideId: "01-title" } },
      },
      authHeaders,
    );
    expect(JSON.parse((await getSlideMcp.json()).result.content[0].text).id).toBe("01-title");

    const reorderMcp = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 9,
        method: "tools/call",
        params: {
          name: "reorder_slides",
          arguments: { slug: "mcp-deck", slideIds: ["02-content", "01-title"] },
        },
      },
      authHeaders,
    );
    expect(
      JSON.parse((await reorderMcp.json()).result.content[0].text).slides.map(
        (s: { id: string }) => s.id,
      ),
    ).toEqual(["02-content", "01-title"]);

    // Add a comment via REST then list + resolve via MCP
    const commentRes = await app.request("/api/decks/mcp-deck/comments", {
      method: "POST",
      headers: { ...authHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ slideId: "01-title", body: "Tighten headline" }),
    });
    const { comment: addedComment } = await commentRes.json();

    const listCommentsMcp = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: { name: "list_comments", arguments: { slug: "mcp-deck", status: "open" } },
      },
      authHeaders,
    );
    expect(JSON.parse((await listCommentsMcp.json()).result.content[0].text).count).toBe(1);

    const resolveCommentMcp = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 11,
        method: "tools/call",
        params: {
          name: "resolve_comment",
          arguments: { slug: "mcp-deck", commentId: addedComment.id },
        },
      },
      authHeaders,
    );
    expect(JSON.parse((await resolveCommentMcp.json()).result.content[0].text).status).toBe(
      "resolved",
    );

    const deleteSlideMcp = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 12,
        method: "tools/call",
        params: { name: "delete_slide", arguments: { slug: "mcp-deck", slideId: "02-content" } },
      },
      authHeaders,
    );
    expect(JSON.parse((await deleteSlideMcp.json()).result.content[0].text).ok).toBe(true);

    const getDeckMcp = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 13,
        method: "tools/call",
        params: { name: "get_deck", arguments: { slug: "mcp-deck" } },
      },
      authHeaders,
    );
    expect(JSON.parse((await getDeckMcp.json()).result.content[0].text).slides).toHaveLength(1);
  });

  it("supports allowInsecureDev only when auth is unconfigured and avoids re-seeding", async () => {
    // No password/token + allowInsecureDev=true allows both API and /mcp
    const devApp = createApp({
      dataDir,
      seedDir,
      auth: { adminPassword: "", apiToken: "", sessionSecret: "", allowInsecureDev: true },
    });

    const devStatus = await (await devApp.request("/api/auth/status")).json();
    expect(devStatus).toEqual({
      authenticated: true,
      authConfigured: false,
      allowInsecureDev: true,
      hasPassword: false,
    });

    const mcpNoAuth = await mcpPost(devApp, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      params: {},
    });
    expect(mcpNoAuth.status).toBe(200);

    // Deterministic session secret derived when password is set without explicit sessionSecret
    const derivedApp = createApp({
      dataDir,
      seedDir,
      auth: { adminPassword: "pw-without-session-secret", apiToken: "", sessionSecret: "" },
    });
    const loginRes = await derivedApp.request("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "pw-without-session-secret" }),
    });
    expect(loginRes.status).toBe(200);
    const derivedCookie = extractSessionCookie(loginRes);
    const verified = await derivedApp.request("/api/auth/status", {
      headers: { Cookie: derivedCookie },
    });
    expect((await verified.json()).authenticated).toBe(true);

    // Verify ensureSeeded does not overwrite existing decks
    const store = new DeckStore(dataDir, seedDir);
    await store.ensureSeeded();
    await store.updateDeckManifest("public-demo", { title: "User Edited Title" });
    const store2 = new DeckStore(dataDir, seedDir);
    await store2.ensureSeeded();
    const deck = await store2.getDeckManifest("public-demo");
    expect(deck?.title).toBe("User Edited Title");
  });

  it("commits changes in a git-initialized dataDir when GIT_AUTOCOMMIT=true", async () => {
    const gitDataDir = path.join(tmpRoot, "git-data");
    fs.mkdirSync(gitDataDir, { recursive: true });
    execFileSync("git", ["init"], { cwd: gitDataDir });
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: gitDataDir });
    execFileSync("git", ["config", "user.name", "DeckMaster Test"], { cwd: gitDataDir });

    const store = new DeckStore(gitDataDir, seedDir);
    await store.ensureSeeded();
    await store.createDeck({ slug: "git-deck", title: "Git Deck" });

    process.env.GIT_AUTOCOMMIT = "true";
    scheduleGitCommit(gitDataDir, "feat: add git-deck");
    await flushGitCommits(gitDataDir);

    const logOut = execFileSync("git", ["log", "-1", "--pretty=%s"], {
      cwd: gitDataDir,
      encoding: "utf8",
    }).trim();
    expect(logOut).toBe("feat: add git-deck");
  });

  async function mcpCall(
    app: ReturnType<typeof createApp>,
    name: string,
    args: Record<string, unknown>,
  ): Promise<{ isError?: boolean; content: Array<{ type: string; text?: string; data?: string; mimeType?: string }> }> {
    const res = await mcpPost(
      app,
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
      { Authorization: `Bearer ${API_TOKEN}` },
    );
    expect(res.status).toBe(200);
    return (await res.json()).result;
  }

  function mcpJson<T = any>(result: { content: Array<{ text?: string }> }): T {
    return JSON.parse(result.content[0].text ?? "null") as T;
  }

  it("covers assets, deck checks, markdown comments and imports over REST", async () => {
    const app = createTestApp();
    const auth = { Authorization: `Bearer ${API_TOKEN}` };

    const form = new FormData();
    form.append("file", new File([TINY_PNG], "Logo Mark.PNG", { type: "image/png" }));
    const upload = await app.request("/api/decks/public-demo/assets", { method: "POST", headers: auth, body: form });
    expect(upload.status).toBe(201);
    expect((await upload.json()).filename).toBe("logo-mark.png");

    const list = await app.request("/api/decks/public-demo/assets");
    expect(list.status).toBe(200);
    const listed = (await list.json()).assets as Array<{ filename: string; size: number; mimeType: string; url: string }>;
    expect(listed).toContainEqual({
      filename: "logo-mark.png",
      size: TINY_PNG.length,
      mimeType: "image/png",
      url: "/decks/public-demo/assets/logo-mark.png",
    });
    expect((await app.request("/api/decks/private-roadmap/assets")).status).toBe(401);

    expect((await app.request("/api/decks/public-demo/assets/logo-mark.png", { method: "DELETE" })).status).toBe(401);
    expect((await app.request("/api/decks/public-demo/assets/logo-mark.png", { method: "DELETE", headers: auth })).status).toBe(200);
    expect((await app.request("/api/decks/public-demo/assets/logo-mark.png", { method: "DELETE", headers: auth })).status).toBe(404);

    expect((await app.request("/api/decks/public-demo/check")).status).toBe(401);
    const check = await app.request("/api/decks/public-demo/check", { headers: auth });
    expect(check.status).toBe(200);
    const checkJson = await check.json();
    expect(checkJson.slug).toBe("public-demo");
    expect(typeof checkJson.ok).toBe("boolean");
    expect(JSON.stringify(checkJson)).not.toContain(dataDir);

    const md = await app.request("/api/decks/public-demo/comments?format=markdown");
    expect(md.status).toBe(200);
    expect(md.headers.get("content-type")).toContain("text/markdown");

    const jsonHeaders = { ...auth, "Content-Type": "application/json" };
    const imported = await app.request("/api/import/html", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ slug: "imported-talk", html: STANDALONE_HTML }),
    });
    expect(imported.status).toBe(201);
    const importedJson = await imported.json();
    expect(importedJson.manifest.title).toBe("Imported Talk");
    expect(importedJson.slides).toHaveLength(2);
    expect(
      (await app.request("/api/import/html", {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({ slug: "imported-talk", html: STANDALONE_HTML }),
      })).status,
    ).toBe(409);
    const broken = await app.request("/api/import/html", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ slug: "broken-import", html: "<html><body>no slides</body></html>" }),
    });
    expect(broken.status).toBe(400);
    expect((await broken.json()).error).not.toContain(os.tmpdir());
    expect((await app.request("/api/decks/broken-import", { headers: auth })).status).toBe(404);

    const pptxForm = new FormData();
    pptxForm.append("file", new File([new Uint8Array(await buildPptx())], "acme.pptx"));
    pptxForm.append("name", "acme-brand");
    pptxForm.append("label", "Acme Brand");
    const theme = await app.request("/api/import/pptx-theme", { method: "POST", headers: auth, body: pptxForm });
    expect(theme.status).toBe(201);
    const themeJson = await theme.json();
    expect(themeJson.manifest.name).toBe("acme-brand");
    expect(themeJson.extractedMedia).toHaveLength(1);
    expect((await app.request("/api/themes/acme-brand")).status).toBe(200);

    const dupForm = new FormData();
    dupForm.append("file", new File([new Uint8Array(await buildPptx())], "acme.pptx"));
    dupForm.append("name", "acme-brand");
    expect((await app.request("/api/import/pptx-theme", { method: "POST", headers: auth, body: dupForm })).status).toBe(409);
  });

  it("exposes every authoring capability over MCP", async () => {
    const app = createTestApp();

    const listRes = await mcpPost(
      app,
      { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
      { Authorization: `Bearer ${API_TOKEN}` },
    );
    const toolNames = (await listRes.json()).result.tools.map((t: { name: string }) => t.name);
    expect(toolNames).toEqual(
      expect.arrayContaining([
        "get_theme",
        "delete_deck",
        "create_slide",
        "add_comment",
        "update_comment",
        "delete_comment",
        "list_assets",
        "upload_asset",
        "get_asset",
        "delete_asset",
        "check_deck",
        "export_html",
        "export_deck_bundle",
        "import_deck_bundle",
        "import_html_deck",
        "import_pptx_theme",
      ]),
    );

    expect(mcpJson(await mcpCall(app, "get_theme", { name: "midnight-navy" })).manifest.name).toBe("midnight-navy");

    const created = mcpJson(
      await mcpCall(app, "create_deck", {
        slug: "mcp-full",
        title: "MCP Full",
        author: "Agent",
        brand: { name: "Acme" },
        starterSlides: false,
      }),
    );
    expect(created.manifest.author).toBe("Agent");
    expect(created.manifest.brand.name).toBe("Acme");
    expect(created.slides).toHaveLength(0);

    const second = mcpJson(await mcpCall(app, "create_slide", { slug: "mcp-full", title: "Second" }));
    const first = mcpJson(
      await mcpCall(app, "create_slide", { slug: "mcp-full", title: "First", insertAt: 0, html: "<div>1</div>" }),
    );
    const deck = mcpJson(await mcpCall(app, "get_deck", { slug: "mcp-full" }));
    expect(deck.manifest.slides.map((sl: { id: string }) => sl.id)).toEqual([first.id, second.id]);

    const meta = mcpJson(
      await mcpCall(app, "update_deck_meta", {
        slug: "mcp-full",
        visibility: "unlisted",
        regenerateShareToken: true,
        sections: { intro: "Intro" },
        author: "Someone",
      }),
    );
    expect(meta.manifest.shareToken).toBeTruthy();
    expect(meta.manifest.sections).toEqual({ intro: "Intro" });
    expect(meta.manifest.author).toBe("Someone");

    const comment = mcpJson(await mcpCall(app, "add_comment", { slug: "mcp-full", slideId: first.id, body: "Too long" }));
    const edited = mcpJson(
      await mcpCall(app, "update_comment", { slug: "mcp-full", commentId: comment.id, body: "Shorten", status: "resolved" }),
    );
    expect(edited.body).toBe("Shorten");
    expect(edited.status).toBe("resolved");
    expect((await mcpCall(app, "delete_comment", { slug: "mcp-full", commentId: comment.id })).isError).toBeFalsy();
    expect(mcpJson(await mcpCall(app, "list_comments", { slug: "mcp-full" })).count).toBe(0);

    const uploaded = mcpJson(
      await mcpCall(app, "upload_asset", {
        slug: "mcp-full",
        filename: "chart.png",
        dataBase64: `data:image/png;base64,${TINY_PNG.toString("base64")}`,
      }),
    );
    expect(uploaded.src).toBe("assets/chart.png");
    expect(mcpJson(await mcpCall(app, "list_assets", { slug: "mcp-full" })).assets[0].filename).toBe("chart.png");
    const image = await mcpCall(app, "get_asset", { slug: "mcp-full", filename: "chart.png" });
    expect(image.content[0]).toMatchObject({ type: "image", mimeType: "image/png", data: TINY_PNG.toString("base64") });
    expect((await mcpCall(app, "upload_asset", { slug: "mcp-full", filename: "x.png", dataBase64: "not base64!" })).isError).toBe(true);

    await mcpCall(app, "upsert_slide", {
      slug: "mcp-full",
      slideId: first.id,
      html: '<div class="content"><img src="assets/chart.png" alt=""></div>',
    });
    const exportedHtml = (await mcpCall(app, "export_html", { slug: "mcp-full" })).content[0].text ?? "";
    expect(exportedHtml).toContain("MCP Full");
    expect(exportedHtml).toContain(`data:image/png;base64,`);

    expect(mcpJson(await mcpCall(app, "check_deck", { slug: "mcp-full" })).slug).toBe("mcp-full");

    const bundle = mcpJson(await mcpCall(app, "export_deck_bundle", { slug: "mcp-full" }));
    expect(Object.keys(bundle.assets)).toEqual(["chart.png"]);
    bundle.manifest.title = "Restored";
    expect(mcpJson(await mcpCall(app, "import_deck_bundle", { slug: "mcp-full", bundle })).manifest.title).toBe("Restored");

    expect(mcpJson(await mcpCall(app, "delete_asset", { slug: "mcp-full", filename: "chart.png" })).ok).toBe(true);

    const importedDeck = mcpJson(
      await mcpCall(app, "import_html_deck", { slug: "mcp-imported", html: STANDALONE_HTML, visibility: "private" }),
    );
    expect(importedDeck.slides).toHaveLength(2);

    const importedTheme = mcpJson(
      await mcpCall(app, "import_pptx_theme", { name: "mcp-brand", dataBase64: (await buildPptx()).toString("base64") }),
    );
    expect(importedTheme.manifest.name).toBe("mcp-brand");

    expect(mcpJson(await mcpCall(app, "delete_deck", { slug: "mcp-full" })).ok).toBe(true);
    expect((await mcpCall(app, "get_deck", { slug: "mcp-full" })).isError).toBe(true);
  });

  it("rejects PPTX zip bombs before importing and caps login bodies", async () => {
    const bomb = new JSZip();
    bomb.file("ppt/theme/theme1.xml", "<a:theme/>");
    bomb.file("ppt/media/huge.bin", new Uint8Array(3 * 1024 * 1024), { compression: "DEFLATE" });
    const bombBytes = new Uint8Array(await bomb.generateAsync({ type: "uint8array", compression: "DEFLATE" }));
    expect(bombBytes.byteLength).toBeLessThan(64 * 1024);
    await expect(assertPptxWithinLimits(bombBytes, 1024 * 1024)).rejects.toMatchObject({ statusCode: 413 });
    const masterBomb = new JSZip();
    masterBomb.file("ppt/theme/theme1.xml", "<a:theme/>");
    masterBomb.file("ppt/slideMasters/slideMaster1.xml", "<x/>".repeat(800 * 1024), { compression: "DEFLATE" });
    const masterBytes = new Uint8Array(await masterBomb.generateAsync({ type: "uint8array", compression: "DEFLATE" }));
    await expect(assertPptxWithinLimits(masterBytes, 1024 * 1024)).rejects.toMatchObject({ statusCode: 413 });
    await expect(assertPptxWithinLimits(new Uint8Array(await buildPptx()), 1024 * 1024)).resolves.toBeUndefined();
    await expect(assertPptxWithinLimits(new Uint8Array(await buildPptx()), 1024 * 1024, 0)).rejects.toMatchObject({
      statusCode: 413,
    });
    await expect(assertPptxWithinLimits(new Uint8Array([1, 2, 3]))).rejects.toMatchObject({ statusCode: 400 });

    const app = createTestApp();
    const res = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "x".repeat(32 * 1024) }),
    });
    expect(res.status).toBe(413);
  });

  it("creates, updates and deletes themes over REST and MCP", async () => {
    const app = createTestApp();
    const auth = { Authorization: `Bearer ${API_TOKEN}`, "Content-Type": "application/json" };
    const body = {
      label: "Acme",
      colorScheme: "light",
      tokens: { "--dm-accent": "#502379" },
      fonts: ["Ubuntu"],
      css: ".slide { background: #FAFAFA; }",
    };

    expect((await app.request("/api/themes/acme", { method: "PUT", body: JSON.stringify(body) })).status).toBe(401);
    const created = await app.request("/api/themes/acme", { method: "PUT", headers: auth, body: JSON.stringify(body) });
    expect(created.status).toBe(201);
    const updated = await app.request("/api/themes/acme", {
      method: "PUT",
      headers: auth,
      body: JSON.stringify({ ...body, label: "Acme Studio" }),
    });
    expect(updated.status).toBe(200);
    const fetched = await (await app.request("/api/themes/acme")).json();
    expect(fetched.manifest.label).toBe("Acme Studio");
    expect(fetched.css).toContain("#FAFAFA");

    const mcpSaved = mcpJson(
      await mcpCall(app, "upsert_theme", { name: "acme-dark", label: "Acme Dark", css: ".slide{}" }),
    );
    expect(mcpSaved.created).toBe(true);

    await mcpCall(app, "create_deck", { slug: "uses-acme", title: "Uses Acme", theme: "acme" });
    const inUse = await app.request("/api/themes/acme", { method: "DELETE", headers: auth });
    expect(inUse.status).toBe(409);
    expect((await mcpCall(app, "delete_theme", { name: "acme" })).isError).toBe(true);

    expect(mcpJson(await mcpCall(app, "delete_theme", { name: "acme-dark" })).ok).toBe(true);
    expect((await app.request("/api/themes/acme-dark")).status).toBe(404);
    expect((await app.request("/api/themes/acme-dark", { method: "DELETE", headers: auth })).status).toBe(404);
  });

  it("duplicates a deck as a starting point over REST and MCP", async () => {
    const app = createTestApp();
    const auth = { Authorization: `Bearer ${API_TOKEN}`, "Content-Type": "application/json" };
    await app.request("/api/decks/public-demo/comments", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ slideId: "01-intro", body: "Note" }),
    });

    const res = await app.request("/api/decks/public-demo/duplicate", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ slug: "my-talk", title: "My Talk" }),
    });
    expect(res.status).toBe(201);
    const copy = await res.json();
    expect(copy.manifest.slug).toBe("my-talk");
    expect(copy.manifest.title).toBe("My Talk");
    expect(copy.manifest.visibility).toBe("private");
    expect(copy.comments).toEqual([]);
    expect(copy.slides.length).toBeGreaterThan(0);

    const again = await app.request("/api/decks/public-demo/duplicate", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ slug: "my-talk" }),
    });
    expect(again.status).toBe(409);

    const viaMcp = mcpJson(await mcpCall(app, "duplicate_deck", { slug: "public-demo", newSlug: "second-talk" }));
    expect(viaMcp.manifest.title).toBe("Public Demo Deck");
    expect((await mcpCall(app, "duplicate_deck", { slug: "missing-deck", newSlug: "x-copy" })).isError).toBe(true);
  });

  it("tags decks for filtering and keeps tags to admins", async () => {
    const app = createTestApp();
    const auth = { Authorization: `Bearer ${API_TOKEN}`, "Content-Type": "application/json" };

    const created = await app.request("/api/decks", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        title: "Tagged Talk",
        slug: "tagged-talk",
        tags: ["  Talk ", "Work", "talk", ""],
      }),
    });
    expect(created.status).toBe(201);
    // Trimmed, empty entries dropped, duplicates removed ignoring case.
    expect((await created.json()).manifest.tags).toEqual(["Talk", "Work"]);

    const before = (await (await app.request("/api/decks/public-demo", { headers: auth })).json()).manifest;
    const tagged = await app.request("/api/decks/public-demo", {
      method: "PATCH",
      headers: auth,
      body: JSON.stringify({ tags: ["Private", "Work"] }),
    });
    expect(tagged.status).toBe(200);
    const taggedManifest = (await tagged.json()).manifest;
    expect(taggedManifest.tags).toEqual(["Private", "Work"]);
    // Filing a deck under a tag is not an edit.
    expect(taggedManifest.updatedAt).toBe(before.updatedAt);

    const retitled = await app.request("/api/decks/public-demo", {
      method: "PATCH",
      headers: auth,
      body: JSON.stringify({ title: "Public Demo Deck" }),
    });
    const retitledManifest = (await retitled.json()).manifest;
    expect(retitledManifest.tags).toEqual(["Private", "Work"]);
    expect(retitledManifest.updatedAt).not.toBe(before.updatedAt);

    for (const tags of [["a,b"], ["x".repeat(33)], Array.from({ length: 13 }, (_, i) => `t${i}`)]) {
      const bad = await app.request("/api/decks/public-demo", {
        method: "PATCH",
        headers: auth,
        body: JSON.stringify({ tags }),
      });
      expect(bad.status).toBe(400);
    }

    const adminList = (await (await app.request("/api/decks", { headers: auth })).json()).decks;
    expect(adminList.find((d: { slug: string }) => d.slug === "public-demo").tags).toEqual(["Private", "Work"]);

    // Anonymous visitors can open the public deck but never see how it is filed.
    const anonList = (await (await app.request("/api/decks")).json()).decks;
    expect(anonList.find((d: { slug: string }) => d.slug === "public-demo").tags).toEqual([]);
    const anonDeck = await (await app.request("/api/decks/public-demo")).json();
    expect(anonDeck.manifest.tags).toEqual([]);

    const copy = await app.request("/api/decks/public-demo/duplicate", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ slug: "tagged-copy" }),
    });
    expect((await copy.json()).manifest.tags).toEqual(["Private", "Work"]);

    const viaMcp = mcpJson(await mcpCall(app, "update_deck_meta", { slug: "public-demo", tags: ["Talk"] }));
    expect(viaMcp.manifest.tags).toEqual(["Talk"]);
    const listed = mcpJson(await mcpCall(app, "list_decks", {}));
    expect(listed.decks.find((d: { slug: string }) => d.slug === "public-demo").tags).toEqual(["Talk"]);

    const cleared = await app.request("/api/decks/public-demo", {
      method: "PATCH",
      headers: auth,
      body: JSON.stringify({ tags: [] }),
    });
    expect((await cleared.json()).manifest.tags).toEqual([]);
  });

  it("serves uploaded assets and HTML exports without giving them this origin", async () => {
    const app = createTestApp();
    const auth = { Authorization: `Bearer ${API_TOKEN}` };

    // An SVG with a script is a document when opened directly.
    const form = new FormData();
    form.append(
      "file",
      new File(['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'], "logo.svg", {
        type: "image/svg+xml",
      }),
    );
    const upload = await app.request("/api/decks/public-demo/assets", { method: "POST", headers: auth, body: form });
    expect(upload.status).toBe(201);
    const { filename } = (await upload.json()) as { filename: string };

    const variants: Array<Record<string, string>> = [{}, { Range: "bytes=0-9" }];
    for (const headers of variants) {
      const res = await app.request(`/decks/public-demo/assets/${filename}`, { headers });
      expect([200, 206]).toContain(res.status);
      expect(res.headers.get("content-security-policy")).toBe("sandbox");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    }

    const exported = await app.request("/api/decks/public-demo/export/html");
    expect(exported.status).toBe(200);
    expect(exported.headers.get("content-disposition")).toContain("attachment");
    expect(exported.headers.get("content-security-policy")).toContain("sandbox");
    expect(exported.headers.get("content-security-policy")).not.toContain("allow-same-origin");
  });

  it("gives a slide that keeps a library sample image its own copy, and serves the samples for previews", async () => {
    fs.mkdirSync(path.join(seedDir, "template-samples"), { recursive: true });
    fs.writeFileSync(path.join(seedDir, "template-samples", "sample-photo.svg"), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    fs.writeFileSync(path.join(seedDir, "template-samples", "sample-portrait.svg"), '<svg xmlns="http://www.w3.org/2000/svg"><circle r="1"/></svg>');
    const app = createTestApp();
    const auth = { Authorization: `Bearer ${API_TOKEN}`, "Content-Type": "application/json" };

    // A deck's own file of the same name wins.
    const form = new FormData();
    form.append("file", new File(["<svg xmlns='http://www.w3.org/2000/svg'><rect/></svg>"], "sample-portrait.svg", { type: "image/svg+xml" }));
    const upload = await app.request("/api/decks/public-demo/assets", { method: "POST", headers: { Authorization: auth.Authorization }, body: form });
    expect(upload.status).toBe(201);

    const created = await app.request("/api/decks/public-demo/slides", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        title: "Harbour",
        html: '<div class="content"><img src="assets/sample-photo.svg" alt=""><img src="assets/sample-portrait.svg" alt=""><img src="assets/sample-missing.svg" alt=""></div>',
      }),
    });
    expect(created.status).toBe(201);
    const photo = await app.request("/decks/public-demo/assets/sample-photo.svg");
    expect(photo.status).toBe(200);
    expect(await photo.text()).toBe('<svg xmlns="http://www.w3.org/2000/svg"/>');
    expect(await (await app.request("/decks/public-demo/assets/sample-portrait.svg")).text()).toContain("<rect/>");
    expect((await app.request("/decks/public-demo/assets/sample-missing.svg")).status).toBe(404);

    const preview = await app.request("/template-samples/sample-photo.svg");
    expect(preview.status).toBe(200);
    expect(preview.headers.get("content-type")).toContain("image/svg+xml");
    expect(preview.headers.get("content-security-policy")).toBe("sandbox");
    for (const name of ["deck.json", "..%2Fseed%2Fthemes", "sample-photo.html"]) {
      expect((await app.request(`/template-samples/${name}`)).status).toBe(404);
    }
  });

  it("serves byte ranges of assets for video playback", async () => {
    const app = createTestApp();
    const auth = { Authorization: `Bearer ${API_TOKEN}` };
    const form = new FormData();
    form.append("file", new File([TINY_PNG], "clip.png", { type: "image/png" }));
    expect((await app.request("/api/decks/public-demo/assets", { method: "POST", headers: auth, body: form })).status).toBe(201);

    const full = await app.request("/decks/public-demo/assets/clip.png");
    expect(full.headers.get("accept-ranges")).toBe("bytes");

    const part = await app.request("/decks/public-demo/assets/clip.png", { headers: { Range: "bytes=0-3" } });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe(`bytes 0-3/${TINY_PNG.length}`);
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(new Uint8Array(TINY_PNG.subarray(0, 4)));

    const tail = await app.request("/decks/public-demo/assets/clip.png", { headers: { Range: "bytes=-5" } });
    expect(tail.status).toBe(206);
    expect((await tail.arrayBuffer()).byteLength).toBe(5);

    const beyond = await app.request("/decks/public-demo/assets/clip.png", { headers: { Range: "bytes=999999-" } });
    expect(beyond.status).toBe(416);
  });

  it("generates deck images over MCP and REST, saving them as assets", async () => {
    const calls: Array<{ prompt: string; aspect?: string; refs: number }> = [];
    let failNext = false;
    const imageGen: ImageGenerator = {
      status: () => ({ installed: true, loggedIn: true }),
      async generate(req) {
        calls.push({ prompt: req.prompt, aspect: req.aspect, refs: req.references?.length ?? 0 });
        if (failNext) {
          failNext = false;
          throw new CodexError("quota");
        }
        return { bytes: Buffer.from(TINY_PNG), format: "png", durationMs: 1234 };
      },
    };
    const app = createApp({
      dataDir,
      seedDir,
      clientDir,
      auth: { adminPassword: ADMIN_PASSWORD, apiToken: API_TOKEN, sessionSecret: SESSION_SECRET },
      imageGen,
    });

    const tools = (
      await (
        await mcpPost(app, { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }, { Authorization: `Bearer ${API_TOKEN}` })
      ).json()
    ).result.tools.map((t: { name: string }) => t.name);
    expect(tools).toContain("generate_image");

    const first = mcpJson(
      await mcpCall(app, "generate_image", { slug: "public-demo", prompt: "A calm harbor at dawn, watercolor" }),
    );
    expect(first).toMatchObject({ ok: true, filename: "a-calm-harbor-at-dawn-watercolor.png", aspect: "16:9", mimeType: "image/png" });
    expect(first.src).toBe("assets/a-calm-harbor-at-dawn-watercolor.png");
    const served = await app.request("/decks/public-demo/assets/a-calm-harbor-at-dawn-watercolor.png");
    expect(served.status).toBe(200);

    // Same prompt again: no silent overwrite without an explicit filename
    const second = mcpJson(await mcpCall(app, "generate_image", { slug: "public-demo", prompt: "A calm harbor at dawn, watercolor" }));
    expect(second.filename).toBe("a-calm-harbor-at-dawn-watercolor-2.png");

    // Explicit filename: extension follows the generated format; references are passed through
    const named = mcpJson(
      await mcpCall(app, "generate_image", {
        slug: "public-demo",
        prompt: "Same harbor at night",
        aspect: "1:1",
        filename: "hero.jpg",
        referenceAssets: [first.filename],
      }),
    );
    expect(named.filename).toBe("hero.png");
    expect(calls.at(-1)).toEqual({ prompt: "Same harbor at night", aspect: "1:1", refs: 1 });

    // Missing deck or reference: no generation attempt
    const before = calls.length;
    expect((await mcpCall(app, "generate_image", { slug: "missing-deck", prompt: "x" })).isError).toBe(true);
    const badRef = await mcpCall(app, "generate_image", { slug: "public-demo", prompt: "x", referenceAssets: ["nope.png"] });
    expect(badRef.isError).toBe(true);
    expect(calls.length).toBe(before);

    // Generator errors surface as tool errors / HTTP status
    failNext = true;
    const quota = await mcpCall(app, "generate_image", { slug: "public-demo", prompt: "x" });
    expect(quota.isError).toBe(true);
    expect(quota.content[0].text).toMatch(/usage limit/i);

    const auth = { Authorization: `Bearer ${API_TOKEN}`, "Content-Type": "application/json" };
    const rest = await app.request("/api/decks/public-demo/assets/generate", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ prompt: "Mountains", aspect: "4:3" }),
    });
    expect(rest.status).toBe(201);
    expect((await rest.json()).filename).toBe("mountains.png");

    failNext = true;
    const restQuota = await app.request("/api/decks/public-demo/assets/generate", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ prompt: "Mountains" }),
    });
    expect(restQuota.status).toBe(429);
    expect((await restQuota.json()).code).toBe("quota");

    // Spends the server's quota: admin/API token only
    const anon = await app.request("/api/decks/public-demo/assets/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Mountains" }),
    });
    expect(anon.status).toBe(401);

    const status = await app.request("/api/image-generation/status", { headers: auth });
    expect(await status.json()).toEqual({ installed: true, loggedIn: true });
    expect((await app.request("/api/image-generation/status")).status).toBe(401);
  });

  it("improves wording over MCP and REST, applying only structure-preserving proposals", async () => {
    const seen: Array<{ slides?: number; text?: string; includeNotes?: boolean; instructions?: string }> = [];
    const wording: WordingService = {
      status: () => ({ installed: true, loggedIn: true }),
      async improve(req) {
        seen.push({ slides: req.slides?.length, text: req.text, includeNotes: req.includeNotes, instructions: req.instructions });
        if (req.text !== undefined) return { summary: "Gekürzt.", slides: [], text: "Kürzer." };
        return {
          summary: "Titel geschärft.",
          text: "",
          slides: (req.slides ?? []).map((s, i) =>
            i === 0
              ? { id: s.id, title: "A sharper claim.", html: s.html.replace(/>([^<]+)</, ">Sharper text<"), notes: s.notes ?? "", changes: ["Title"] }
              : { id: s.id, title: s.title, html: `<section>${s.html}</section>`, notes: s.notes ?? "", changes: ["Wrapped"] },
          ),
        };
      },
    };
    const app = createApp({
      dataDir,
      seedDir,
      clientDir,
      auth: { adminPassword: ADMIN_PASSWORD, apiToken: API_TOKEN, sessionSecret: SESSION_SECRET },
      wording,
    });

    const init = await mcpPost(
      app,
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } },
      { Authorization: `Bearer ${API_TOKEN}` },
    );
    expect((await init.json()).result.instructions).toMatch(/prefer the improve_wording tool/);

    const before = await app.request("/api/decks/public-demo", { headers: { Authorization: `Bearer ${API_TOKEN}` } });
    const deckBefore = await before.json();
    const [first, second] = deckBefore.slides;

    const ids = [first.id, second.id];
    expect(mcpJson(await mcpCall(app, "improve_wording", { slug: "public-demo" })).slides).toHaveLength(1); // hidden slide skipped
    const preview = mcpJson(await mcpCall(app, "improve_wording", { slug: "public-demo", slideIds: ids }));
    expect(preview.applied).toBe(0);
    expect(preview.summary).toBe("Titel geschärft.");
    expect(preview.slides[0]).toMatchObject({ id: first.id, changed: true, structureOk: true, applied: false, title: "A sharper claim." });
    expect(preview.slides[0].html).toContain("Sharper text");
    expect(preview.slides[1]).toMatchObject({ id: second.id, changed: true, structureOk: false, applied: false });

    const applied = mcpJson(
      await mcpCall(app, "improve_wording", { slug: "public-demo", slideIds: ids, apply: true, instructions: "kürzer" }),
    );
    expect(applied.applied).toBe(1);
    expect(applied.slides[0].applied).toBe(true);
    expect(applied.slides[0].html).toBeUndefined();
    expect(applied.slides[1].applied).toBe(false);
    expect(seen.at(-1)).toMatchObject({ instructions: "kürzer", includeNotes: undefined });
    const firstNow = await app.request(`/api/decks/public-demo/slides/${first.id}`, { headers: { Authorization: `Bearer ${API_TOKEN}` } });
    const firstSlide = await firstNow.json();
    expect(firstSlide.title ?? firstSlide.slide?.title).toBe("A sharper claim.");
    const secondNow = await app.request(`/api/decks/public-demo/slides/${second.id}`, { headers: { Authorization: `Bearer ${API_TOKEN}` } });
    expect(JSON.stringify(await secondNow.json())).not.toContain("<section>");

    const text = mcpJson(await mcpCall(app, "improve_wording", { text: "Ein sehr langer Satz.", context: "speaker notes" }));
    expect(text).toMatchObject({ ok: true, text: "Kürzer.", summary: "Gekürzt." });
    expect((await mcpCall(app, "improve_wording", {})).isError).toBe(true);
    expect((await mcpCall(app, "improve_wording", { slug: "missing-deck" })).isError).toBe(true);
    expect((await mcpCall(app, "improve_wording", { slug: "public-demo", slideIds: ["nope"] })).isError).toBe(true);

    const auth = { Authorization: `Bearer ${API_TOKEN}`, "Content-Type": "application/json" };
    const rest = await app.request("/api/decks/public-demo/wording", { method: "POST", headers: auth, body: "{}" });
    expect(rest.status).toBe(200);
    expect((await rest.json()).slides).toHaveLength(deckBefore.slides.filter((s: { hidden?: boolean }) => !s.hidden).length);
    const restText = await app.request("/api/wording", { method: "POST", headers: auth, body: JSON.stringify({ text: "Hallo" }) });
    expect((await restText.json()).text).toBe("Kürzer.");
    expect(
      (await app.request("/api/decks/public-demo/wording", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status,
    ).toBe(401);
  });

  it("reads DECKTRON_* env vars with legacy DECKMASTER_* fallback", () => {
    expect(readDecktronEnv("API_TOKEN", { DECKTRON_API_TOKEN: "new", DECKMASTER_API_TOKEN: "old" })).toBe("new");
    expect(readDecktronEnv("API_TOKEN", { DECKMASTER_API_TOKEN: "old" })).toBe("old");
    expect(readDecktronEnv("API_TOKEN", { DECKTRON_API_TOKEN: "", DECKMASTER_API_TOKEN: "old" })).toBe("old");
    expect(readDecktronEnv("API_TOKEN", {})).toBeUndefined();
  });

  it("serves a share version without private content to share links and on request", async () => {
    const app = createTestApp();
    const cookie = await loginAsAdmin(app);

    for (const name of ["real.png", "blur.png", "face.png"]) {
      const form = new FormData();
      form.append("file", new File([TINY_PNG], name, { type: "image/png" }));
      const res = await app.request("/api/decks/public-demo/assets", {
        method: "POST",
        headers: { Cookie: cookie },
        body: form,
      });
      expect(res.status).toBe(201);
    }

    const putSlide = (id: string, html: string, notes: string) =>
      app.request(`/api/decks/public-demo/slides/${id}`, {
        method: "PUT",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ title: id, html, notes }),
      });
    expect(
      (
        await putSlide(
          "profile",
          `<div class="content"><p>Hallo</p><p data-private>Gesa Gerding</p><p data-share-only>Beispielprofil</p><img src="assets/real.png" data-share-src="assets/blur.png" alt=""><img data-private src="assets/face.png" alt=""></div>`,
          "Gesa vorher fragen",
        )
      ).status,
    ).toBe(200);
    expect((await putSlide("chat", `<div class="content" data-private><p>Chat mit Dennis</p></div>`, "")).status).toBe(200);

    // Anonymous viewers of the public deck get the share version.
    const shared = await (await app.request("/api/decks/public-demo")).json();
    expect(shared.accessRole).toBe("viewer");
    expect(shared.manifest.author).toBe("");
    expect(shared.comments).toEqual([]);
    expect(shared.slides.map((s: { id: string }) => s.id)).not.toContain("chat");
    expect(shared.manifest.slides.map((s: { id: string }) => s.id)).not.toContain("chat");
    const profile = shared.slides.find((s: { id: string }) => s.id === "profile");
    expect(profile.html).not.toContain("Gesa");
    expect(profile.html).toContain(`<p>Beispielprofil</p>`);
    expect(profile.html).toContain(`src="assets/blur.png"`);
    expect(profile.html).not.toContain("face.png");
    expect(shared.slides.every((s: { notes: string }) => s.notes === "")).toBe(true);

    expect((await app.request("/api/decks/public-demo/slides/chat")).status).toBe(404);
    const single = await (await app.request("/api/decks/public-demo/slides/profile")).json();
    expect(single.html).not.toContain("Gesa");
    expect(single.notes).toBe("");

    // Assets only private content uses are not served to viewers.
    expect((await app.request("/decks/public-demo/assets/face.png")).status).toBe(404);
    expect((await app.request("/decks/public-demo/assets/real.png")).status).toBe(404);
    expect((await app.request("/decks/public-demo/assets/blur.png")).status).toBe(200);
    expect((await app.request("/decks/public-demo/assets/face.png", { headers: { Cookie: cookie } })).status).toBe(200);

    // The admin sees everything, and can ask for the read-only share version.
    const full = await (await app.request("/api/decks/public-demo", { headers: { Cookie: cookie } })).json();
    expect(full.accessRole).toBe("admin");
    expect(full.slides.find((s: { id: string }) => s.id === "profile").html).toContain("Gesa Gerding");
    expect(full.slides.find((s: { id: string }) => s.id === "profile").notes).toBe("Gesa vorher fragen");
    const preview = await (
      await app.request("/api/decks/public-demo?variant=share", { headers: { Cookie: cookie } })
    ).json();
    expect(preview.accessRole).toBe("viewer");
    expect(JSON.stringify(preview.slides)).not.toContain("Gesa");

    // Standalone export of the share version.
    const shareExport = await app.request("/api/decks/public-demo/export/html?variant=share", {
      headers: { Cookie: cookie },
    });
    expect(shareExport.headers.get("content-disposition")).toBe('attachment; filename="public-demo-share.html"');
    const shareHtml = await shareExport.text();
    expect(shareHtml).not.toContain("Gesa");
    expect(shareHtml).not.toContain("Chat mit Dennis");
    expect(shareHtml).toContain("Beispielprofil");
    const fullHtml = await (
      await app.request("/api/decks/public-demo/export/html", { headers: { Cookie: cookie } })
    ).text();
    expect(fullHtml).toContain("Gesa Gerding");
    expect(fullHtml).toContain("Chat mit Dennis");
  });
});
