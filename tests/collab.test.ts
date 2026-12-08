import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { namespaceSvgIds } from "../src/client/api.js";
import { createApp } from "../src/server/app.js";
import { renderInviteEmail } from "../src/server/mailer.js";
import { DeckStore } from "../src/server/store.js";

function seedCollabWorkspace(seedDir: string): void {
  const themeDir = path.join(seedDir, "themes", "midnight-navy");
  fs.mkdirSync(themeDir, { recursive: true });
  fs.writeFileSync(
    path.join(themeDir, "theme.json"),
    JSON.stringify({
      name: "midnight-navy",
      label: "Midnight Navy",
      description: "Deep navy theme",
      colorScheme: "dark",
      tokens: { "--dm-bg": "#0B1830", "--dm-accent": "#7DD3FC" },
      fonts: ["Lato"],
    }),
  );
  fs.writeFileSync(path.join(themeDir, "theme.css"), ":root { --dm-bg: #0B1830; }\n");

  const now = "2026-12-01T00:00:00.000Z";
  const privDir = path.join(seedDir, "decks", "private-deck");
  fs.mkdirSync(path.join(privDir, "slides"), { recursive: true });
  fs.mkdirSync(path.join(privDir, "assets"), { recursive: true });
  fs.writeFileSync(
    path.join(privDir, "deck.json"),
    JSON.stringify({
      schemaVersion: 1,
      slug: "private-deck",
      title: "Private Collab Deck",
      subtitle: "Confidential walkthrough",
      author: "Tim",
      theme: "midnight-navy",
      visibility: "private",
      slides: [
        {
          id: "01-intro",
          file: "01-intro.html",
          title: "Intro",
          notes: "Note",
          hidden: false,
        },
      ],
      createdAt: now,
      updatedAt: now,
    }),
  );
  fs.writeFileSync(
    path.join(privDir, "slides", "01-intro.html"),
    '<div class="content"><h1 class="h1">Original Heading</h1></div>',
  );
  fs.writeFileSync(path.join(privDir, "comments.json"), "[]");
}

function extractCookies(res: Response): Record<string, string> {
  const getSetCookie = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
  const rawList =
    typeof getSetCookie === "function"
      ? getSetCookie.call(res.headers)
      : [res.headers.get("set-cookie")].filter((x): x is string => Boolean(x));
  const map: Record<string, string> = {};
  for (const line of rawList) {
    const first = line.split(";")[0];
    const eq = first.indexOf("=");
    if (eq > 0) {
      map[first.slice(0, eq).trim()] = first.slice(eq + 1).trim();
    }
  }
  return map;
}

describe("DeckMaster Collaboration, Mail Templates & SVG Isolation", () => {
  let tmpRoot: string;
  let seedDir: string;
  let dataDir: string;
  let clientDir: string;

  const ADMIN_PASSWORD = "collab-admin-secret";
  const API_TOKEN = "collab-api-token";
  const SESSION_SECRET = "collab-session-secret";

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "deckmaster-collab-"));
    seedDir = path.join(tmpRoot, "seed");
    dataDir = path.join(tmpRoot, "data");
    clientDir = path.join(tmpRoot, "client");
    seedCollabWorkspace(seedDir);
    fs.mkdirSync(clientDir, { recursive: true });
    fs.writeFileSync(path.join(clientDir, "index.html"), "<!doctype html><html><body>SPA</body></html>");
  });

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  function createTestApp() {
    return createApp({
      dataDir,
      seedDir,
      clientDir,
      auth: {
        adminPassword: ADMIN_PASSWORD,
        apiToken: API_TOKEN,
        sessionSecret: SESSION_SECRET,
        allowInsecureDev: false,
      },
    });
  }

  it("namespaces SVG IDs and local url(#...) / href='#...' references without touching non-SVG DOM IDs", () => {
    const html = `
      <div id="keep-me">
        <svg viewBox="0 0 100 100">
          <defs>
            <mask id="qmark"><rect width="100" height="100" fill="white" /></mask>
            <symbol id="sym"><circle cx="10" cy="10" r="8" /></symbol>
          </defs>
          <rect width="100" height="100" mask="url(#qmark)" />
          <use href="#sym" />
        </svg>
      </div>`;
    const out = namespaceSvgIds(html, "thumb-1");
    expect(out).toContain('id="keep-me"');
    expect(out).toContain('id="thumb-1-qmark"');
    expect(out).toContain('mask="url(#thumb-1-qmark)"');
    expect(out).toContain('id="thumb-1-sym"');
    expect(out).toContain('href="#thumb-1-sym"');
  });

  it("renders bilingual EN and DE invitation emails cleanly and escapes HTML/XSS inputs", () => {
    const xssMsg = '<script>alert("xss")</script> & <img src=x onerror=alert(1)>';
    const enEditor = renderInviteEmail({
      locale: "en",
      role: "editor",
      inviterName: "Tim",
      recipientEmail: "anna@example.com",
      recipientName: "Anna",
      deckTitle: 'Auditor <Retreat> "2026"',
      deckSubtitle: "Madrid Briefing",
      slideCount: 14,
      inviteUrl: "https://slides.example.com/qcore-manual-audit?invite=abc123",
      personalMessage: xssMsg,
    });
    expect(enEditor.subject).toContain("invited you to collaborate on");
    expect(enEditor.html).toContain("Hi Anna, you have direct access");
    expect(enEditor.html).toContain("Open Presentation in Studio");
    expect(enEditor.html).toContain("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;");
    expect(enEditor.html).not.toContain("<script>alert");

    const deReviewer = renderInviteEmail({
      locale: "de",
      role: "reviewer",
      inviterName: "Tim",
      recipientEmail: "max@example.com",
      deckTitle: "Auditor Retreat Madrid",
      slideCount: 14,
      inviteUrl: "https://slides.example.com/qcore-manual-audit?invite=xyz999",
      personalMessage: "Bitte schau dir Slide 5 an.",
    });
    expect(deReviewer.subject).toContain("hat dich zum Review von");
    expect(deReviewer.html).toContain("Einladung zur Zusammenarbeit");
    expect(deReviewer.html).toContain("Reviewer");
    expect(deReviewer.html).toContain("Bitte schau dir Slide 5 an.");
    expect(deReviewer.text).toContain("https://slides.example.com/qcore-manual-audit?invite=xyz999");
    // Without a name the greeting stays neutral instead of using the address ("max").
    expect(deReviewer.html).toContain("Hallo, du hast direkten Review-Zugang");
    expect(deReviewer.html).not.toContain("Hallo max");
  });

  it("includes explicit dark-mode overrides so dark mail clients stay legible", () => {
    const reviewer = renderInviteEmail({
      locale: "de",
      role: "reviewer",
      inviterName: "Tim",
      recipientEmail: "bot@example.com",
      recipientName: "Test",
      deckTitle: "Haiilo Einführung",
      deckSubtitle: "Kurze Einführung",
      slideCount: 11,
      inviteUrl: "https://slides.example.com/haiilo?invite=tok123",
      personalMessage: "Testmail",
    });
    const editor = renderInviteEmail({
      locale: "en",
      role: "editor",
      inviterName: "Tim",
      recipientEmail: "anna@example.com",
      deckTitle: "Roadmap",
      slideCount: 5,
      inviteUrl: "https://slides.example.com/roadmap?invite=tok456",
    });

    // Opting into light+dark color schemes requires matching dark CSS rules; otherwise
    // Apple Mail inverts #FFFFFF cards while leaving dark slate text unreadable.
    expect(reviewer.html).toContain('<meta name="color-scheme" content="light dark">');
    expect(reviewer.html).toContain('<meta name="supported-color-schemes" content="light dark">');
    expect(reviewer.html).toContain("@media (prefers-color-scheme: dark)");

    const darkBlock = reviewer.html.match(/@media \(prefers-color-scheme: dark\)\s*\{([\s\S]*?)\n    \}/)?.[1] ?? "";
    expect(darkBlock).toContain(".dm-mail-bg");
    expect(darkBlock).toContain(".dm-mail-card");
    expect(darkBlock).toContain(".dm-mail-body");
    expect(darkBlock).toContain(".dm-mail-headline");
    expect(darkBlock).toContain(".dm-mail-lead");
    expect(darkBlock).toContain(".dm-mail-quote");
    expect(darkBlock).toContain(".dm-mail-deck");
    expect(darkBlock).toContain(".dm-mail-pill");
    expect(darkBlock).toContain(".dm-mail-url-box");
    expect(darkBlock).toContain(".dm-mail-footer");
    expect(darkBlock).toContain("#F8FAFC !important");

    // Role badges and card body must carry their theme hooks and explicit light backgrounds.
    expect(reviewer.html).toContain('class="dm-mail-body" style="padding:26px;background-color:#FFFFFF;color:#0F172A;"');
    expect(reviewer.html).toContain("dm-mail-role-reviewer");
    expect(editor.html).toContain("dm-mail-role-editor");
    expect(reviewer.html).toContain('class="dm-mail-url-link"');
  });

  it("enforces invite auth, Editor vs Reviewer permissions, revoke invalidation, 409 conflict checks, and excludes collaborators from SyncBundle", async () => {
    const app = createTestApp();

    // Unauthenticated viewer cannot open private deck or create invites
    const anonRes = await app.request("/api/decks/private-deck");
    expect(anonRes.status).toBe(401);

    const loginRes = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: ADMIN_PASSWORD }),
    });
    const adminCookie = `dm_session=${extractCookies(loginRes).dm_session}`;

    // Admin invites an Editor with DE locale
    const inviteRes = await app.request("/api/decks/private-deck/collaborators/invite", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        email: "coeditor@example.com",
        name: "Elena",
        role: "editor",
        locale: "de",
        sendEmail: false,
      }),
    });
    expect(inviteRes.status).toBe(201);
    const inviteData = (await inviteRes.json()) as {
      collaborator: { id: string; role: string; email: string };
      inviteUrl: string;
      emailPreview: { subject: string };
    };
    expect(inviteData.emailPreview.subject).toContain("hat dich zur Bearbeitung von");
    const inviteToken = new URL(inviteData.inviteUrl).searchParams.get("invite")!;
    expect(inviteToken).toBeTruthy();

    // Public invite preview works without auth
    const previewRes = await app.request(
      `/api/invites/preview?slug=private-deck&token=${encodeURIComponent(inviteToken)}`,
    );
    expect(previewRes.status).toBe(200);
    const previewJson = (await previewRes.json()) as { locale: string; role: string };
    expect(previewJson.locale).toBe("de");
    expect(previewJson.role).toBe("editor");

    // Accepting invite issues dm_collab cookie and redirects to ?edit=1 for editor
    const acceptRes = await app.request("/api/invites/accept", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug: "private-deck", token: inviteToken, name: "Elena R." }),
    });
    expect(acceptRes.status).toBe(200);
    const acceptJson = (await acceptRes.json()) as { redirectUrl: string };
    expect(acceptJson.redirectUrl).toContain("edit=1");
    const collabCookie = `dm_collab=${extractCookies(acceptRes).dm_collab}`;
    expect(collabCookie).not.toContain("undefined");

    // Editor can read private deck, sees accessRole === "editor", and gets slide.revision
    const deckRes = await app.request("/api/decks/private-deck", {
      headers: { Cookie: collabCookie },
    });
    expect(deckRes.status).toBe(200);
    const deckPayload = (await deckRes.json()) as {
      accessRole: string;
      slides: Array<{ id: string; revision: string }>;
    };
    expect(deckPayload.accessRole).toBe("editor");
    const rev1 = deckPayload.slides[0].revision;
    expect(rev1).toBeTruthy();

    // Editor CANNOT change deck visibility or delete deck or list invites (admin-only)
    const forbiddenVis = await app.request("/api/decks/private-deck", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: collabCookie },
      body: JSON.stringify({ visibility: "public" }),
    });
    expect(forbiddenVis.status).toBe(403);

    const forbiddenInvites = await app.request("/api/decks/private-deck/collaborators", {
      headers: { Cookie: collabCookie },
    });
    expect(forbiddenInvites.status).toBe(403);

    // Editor updates slide with valid baseRevision -> succeeds and increments revision
    const editOk = await app.request("/api/decks/private-deck/slides/01-intro", {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: collabCookie },
      body: JSON.stringify({
        html: '<div class="content"><h1 class="h1">Edited by Elena</h1></div>',
        baseRevision: rev1,
      }),
    });
    expect(editOk.status).toBe(200);
    const editOkJson = (await editOk.json()) as { slide: { revision: string } };
    expect(editOkJson.slide.revision).not.toBe(rev1);

    // Concurrent edit using stale rev1 fails cleanly with 409 SLIDE_CONFLICT and serverSlide
    const conflictRes = await app.request("/api/decks/private-deck/slides/01-intro", {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        html: '<div class="content"><h1 class="h1">Stale Tim Edit</h1></div>',
        baseRevision: rev1,
      }),
    });
    expect(conflictRes.status).toBe(409);
    const conflictBody = (await conflictRes.json()) as {
      code: string;
      serverSlide: { html: string; revision: string };
    };
    expect(conflictBody.code).toBe("SLIDE_CONFLICT");
    expect(conflictBody.serverSlide.html).toContain("Edited by Elena");
    expect(conflictBody.serverSlide.revision).toBe(editOkJson.slide.revision);

    // Admin downgrades Elena to Reviewer -> cannot edit slides (403), CAN post/resolve own comment
    const patchRole = await app.request(
      `/api/decks/private-deck/collaborators/${inviteData.collaborator.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: adminCookie },
        body: JSON.stringify({ role: "reviewer" }),
      },
    );
    expect(patchRole.status).toBe(200);

    const reviewerEditAttempt = await app.request("/api/decks/private-deck/slides/01-intro", {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: collabCookie },
      body: JSON.stringify({ html: "<div>nope</div>" }),
    });
    expect(reviewerEditAttempt.status).toBe(403);

    const reviewerComment = await app.request("/api/decks/private-deck/comments", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: collabCookie },
      body: JSON.stringify({
        slideId: "01-intro",
        selector: "h1",
        textSnippet: "Edited by Elena",
        xPct: 20,
        yPct: 30,
        body: "Looks good!",
      }),
    });
    expect(reviewerComment.status).toBe(201);

    // Admin adds a comment, Reviewer cannot delete Admin's comment (403)
    const adminCommentRes = await app.request("/api/decks/private-deck/comments", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        slideId: "01-intro",
        selector: "h1",
        textSnippet: "Edited by Elena",
        xPct: 10,
        yPct: 15,
        body: "Admin note",
      }),
    });
    const adminComment = (await adminCommentRes.json()) as { id: string; comment?: { id: string } };
    const adminCommentId = adminComment.comment?.id ?? adminComment.id;

    const reviewerDeleteAdminComment = await app.request(
      `/api/decks/private-deck/comments/${adminCommentId}`,
      {
        method: "DELETE",
        headers: { Cookie: collabCookie },
      },
    );
    expect(reviewerDeleteAdminComment.status).toBe(403);

    // Admin revokes collaborator -> existing dm_collab cookie immediately loses private deck access
    const revokeRes = await app.request(
      `/api/decks/private-deck/collaborators/${inviteData.collaborator.id}`,
      {
        method: "DELETE",
        headers: { Cookie: adminCookie },
      },
    );
    expect(revokeRes.status).toBe(200);

    const revokedDeckRes = await app.request("/api/decks/private-deck", {
      headers: { Cookie: collabCookie },
    });
    expect([401, 403]).toContain(revokedDeckRes.status);

    // Collaborators metadata must NEVER appear in SyncBundle export
    const store = new DeckStore(dataDir, seedDir);
    const bundle = store.exportSyncBundle("private-deck");
    expect(JSON.stringify(bundle)).not.toContain("coeditor@example.com");
    expect(JSON.stringify(bundle)).not.toContain("collaborators");
  });
  it("creates invite links without an address and only requires one to send by email", async () => {
    const app = createTestApp();
    const json = { "Content-Type": "application/json" };
    const loginRes = await app.request("/api/auth/login", {
      method: "POST",
      headers: json,
      body: JSON.stringify({ password: ADMIN_PASSWORD }),
    });
    const admin = { ...json, Cookie: `dm_session=${extractCookies(loginRes).dm_session}` };
    const invite = (body: object) =>
      app.request("/api/decks/private-deck/collaborators/invite", {
        method: "POST",
        headers: admin,
        body: JSON.stringify({ role: "reviewer", locale: "en", ...body }),
      });

    // Link only: no address, no name. Each link-only invite is its own collaborator.
    const first = await invite({ sendEmail: false });
    expect(first.status).toBe(201);
    const firstData = await first.json();
    expect(firstData.collaborator.email).toBe("");
    expect(firstData.collaborator.name).toBe("");
    expect(firstData.emailSent).toBe(false);
    const second = await (await invite({ email: "", sendEmail: false })).json();
    expect(second.collaborator.id).not.toBe(firstData.collaborator.id);

    // The invitee enters a name when accepting.
    const token = new URL(firstData.inviteUrl).searchParams.get("invite")!;
    const preview = await app.request(`/api/invites/preview?slug=private-deck&token=${encodeURIComponent(token)}`);
    expect(preview.status).toBe(200);
    expect((await preview.json()).email).toBe("");
    const accept = await app.request("/api/invites/accept", {
      method: "POST",
      headers: json,
      body: JSON.stringify({ slug: "private-deck", token, name: "Julius" }),
    });
    expect(accept.status).toBe(200);
    const list = await (await app.request("/api/decks/private-deck/collaborators", { headers: admin })).json();
    const accepted = list.collaborators.find((c: { id: string }) => c.id === firstData.collaborator.id);
    expect(accepted.name).toBe("Julius");

    // A new link for an invite without an address sends nothing.
    const resend = await app.request(`/api/decks/private-deck/collaborators/${second.collaborator.id}/resend`, {
      method: "POST",
      headers: admin,
      body: JSON.stringify({ locale: "en" }),
    });
    expect(resend.status).toBe(200);
    expect((await resend.json()).emailSent).toBe(false);

    // Malformed addresses are still rejected.
    expect((await invite({ email: "not-an-address", sendEmail: false })).status).toBe(400);

    // Sending by email needs an address once mail is set up.
    vi.stubEnv("RESEND_API_KEY", "test-key");
    vi.stubEnv("MAIL_FROM", "Decktron <bot@example.com>");
    try {
      const noAddress = await invite({ sendEmail: true });
      expect(noAddress.status).toBe(400);
      expect((await noAddress.json()).error).toMatch(/email address/i);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("keeps tags and the share token away from collaborators in responses and live events", async () => {
    const app = createTestApp();
    const json = { "Content-Type": "application/json" };

    const loginRes = await app.request("/api/auth/login", {
      method: "POST",
      headers: json,
      body: JSON.stringify({ password: ADMIN_PASSWORD }),
    });
    const adminCookie = `dm_session=${extractCookies(loginRes).dm_session}`;
    const admin = { ...json, Cookie: adminCookie };

    // The admin files the deck under a tag and shares it by link.
    const setup = await app.request("/api/decks/private-deck", {
      method: "PATCH",
      headers: admin,
      body: JSON.stringify({ tags: ["Work"], visibility: "unlisted" }),
    });
    const adminManifest = (await setup.json()).manifest;
    expect(adminManifest.tags).toEqual(["Work"]);
    expect(adminManifest.shareToken).toBeTruthy();

    const inviteRes = await app.request("/api/decks/private-deck/collaborators/invite", {
      method: "POST",
      headers: admin,
      body: JSON.stringify({ email: "editor@example.com", role: "editor", locale: "en", sendEmail: false }),
    });
    const inviteToken = new URL((await inviteRes.json()).inviteUrl).searchParams.get("invite")!;
    const acceptRes = await app.request("/api/invites/accept", {
      method: "POST",
      headers: json,
      body: JSON.stringify({ slug: "private-deck", token: inviteToken, name: "Elena" }),
    });
    const editor = { ...json, Cookie: `dm_collab=${extractCookies(acceptRes).dm_collab}` };

    const expectScrubbed = (manifest: { tags: string[]; shareToken?: string }) => {
      expect(manifest.tags).toEqual([]);
      expect(manifest.shareToken).toBeUndefined();
    };

    const deck = await (await app.request("/api/decks/private-deck", { headers: editor })).json();
    expect(deck.accessRole).toBe("editor");
    expectScrubbed(deck.manifest);

    // Every route an editor can write to answers with a manifest.
    const patched = await app.request("/api/decks/private-deck", {
      method: "PATCH",
      headers: editor,
      body: JSON.stringify({ subtitle: "Edited by a collaborator" }),
    });
    expect(patched.status).toBe(200);
    expectScrubbed((await patched.json()).manifest);

    const forbiddenTags = await app.request("/api/decks/private-deck", {
      method: "PATCH",
      headers: editor,
      body: JSON.stringify({ tags: ["Mine"] }),
    });
    expect(forbiddenTags.status).toBe(403);

    const created = await app.request("/api/decks/private-deck/slides", {
      method: "POST",
      headers: editor,
      body: JSON.stringify({ title: "Added by editor", html: "<div class=\"content\"></div>" }),
    });
    expect(created.status).toBe(201);
    const createdJson = await created.json();
    expectScrubbed(createdJson.manifest);
    const slideIds: string[] = createdJson.manifest.slides.map((sl: { id: string }) => sl.id);

    const upserted = await app.request(`/api/decks/private-deck/slides/${createdJson.slide.id}`, {
      method: "PUT",
      headers: editor,
      body: JSON.stringify({ html: "<div class=\"content\"><p>Changed</p></div>" }),
    });
    expect(upserted.status).toBe(200);
    expectScrubbed((await upserted.json()).manifest);

    const reordered = await app.request("/api/decks/private-deck/slides/reorder", {
      method: "PUT",
      headers: editor,
      body: JSON.stringify({ slideIds: [...slideIds].reverse() }),
    });
    expect(reordered.status).toBe(200);
    expectScrubbed((await reordered.json()).manifest);

    // Live events: the same broadcast reaches the admin in full and the editor scrubbed.
    const openStream = async (headers: Record<string, string>, sessionId: string) => {
      const res = await app.request(`/api/decks/private-deck/collab/stream?sessionId=${sessionId}`, { headers });
      expect(res.status).toBe(200);
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      const nextEvent = async (name: string): Promise<{ manifest: { tags: string[]; shareToken?: string } }> => {
        const deadline = Date.now() + 4000;
        for (;;) {
          const match = buffer.match(new RegExp(`event: ${name}\\ndata: (.*)\\n\\n`));
          if (match) {
            buffer = buffer.slice(match.index! + match[0].length);
            return JSON.parse(match[1]);
          }
          if (Date.now() > deadline) throw new Error(`No ${name} event received`);
          const { value, done } = await reader.read();
          if (done) throw new Error("Stream closed early");
          buffer += decoder.decode(value, { stream: true });
        }
      };
      return { reader, nextEvent };
    };

    const editorStream = await openStream(editor, "editor-tab");
    const adminStream = await openStream(admin, "admin-tab");
    await editorStream.nextEvent("presence");
    await adminStream.nextEvent("presence");

    const deleted = await app.request(`/api/decks/private-deck/slides/${createdJson.slide.id}`, {
      method: "DELETE",
      headers: editor,
    });
    expect(deleted.status).toBe(200);
    expectScrubbed((await deleted.json()).manifest);

    expectScrubbed((await editorStream.nextEvent("slide_deleted")).manifest);
    const adminEvent = await adminStream.nextEvent("slide_deleted");
    expect(adminEvent.manifest.tags).toEqual(["Work"]);
    expect(adminEvent.manifest.shareToken).toBe(adminManifest.shareToken);

    await editorStream.reader.cancel();
    await adminStream.reader.cancel();

    // Nothing the editor did touched what the admin stored.
    const after = (await (await app.request("/api/decks/private-deck", { headers: admin })).json()).manifest;
    expect(after.tags).toEqual(["Work"]);
    expect(after.shareToken).toBe(adminManifest.shareToken);
    expect(after.subtitle).toBe("Edited by a collaborator");
  });
});
