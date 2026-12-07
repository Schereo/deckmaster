import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  checkDeck,
  exportStandaloneHtml,
  getDeckCommentsMarkdown,
  listDecks,
  pullDeck,
  pushDeck,
  scaffoldDeck,
} from "../src/cli/commands.js";
import { importHtmlDeck, importPptxTheme } from "../src/cli/importers.js";
import { loadEnvFiles, parseEnvContent, runCli } from "../src/cli/index.js";
import {
  DeckManifestSchema,
  SyncBundleSchema,
  ThemeManifestSchema,
  type InlineComment,
} from "../src/shared/schema.js";

describe("DeckMaster CLI & Importers", () => {
  let tmpRoot: string;
  let dataDir: string;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "deckmaster-cli-test-"));
    dataDir = path.join(tmpRoot, "data");
    fs.mkdirSync(dataDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("scaffolds a valid deck, lists it, and passes checkDeck", async () => {
    const { deckDir, manifest } = await scaffoldDeck({
      slug: "q4-launch",
      title: "Q4 Product Launch",
      theme: "midnight-navy",
      visibility: "unlisted",
      author: "Tim",
      dataDir,
    });

    expect(DeckManifestSchema.parse(manifest).slug).toBe("q4-launch");
    expect(fs.existsSync(path.join(deckDir, "deck.json"))).toBe(true);
    expect(fs.existsSync(path.join(deckDir, "theme.css"))).toBe(true);
    expect(fs.existsSync(path.join(deckDir, "comments.json"))).toBe(true);
    expect(fs.existsSync(path.join(deckDir, "slides", "01-title.html"))).toBe(true);
    expect(fs.existsSync(path.join(deckDir, "slides", "02-overview.html"))).toBe(true);

    const decks = await listDecks(dataDir);
    expect(decks).toHaveLength(1);
    expect(decks[0]).toMatchObject({
      slug: "q4-launch",
      title: "Q4 Product Launch",
      visibility: "unlisted",
      theme: "midnight-navy",
      slideCount: 2,
    });

    const check = await checkDeck("q4-launch", dataDir);
    expect(check.ok).toBe(true);
    expect(check.errors).toEqual([]);
    expect(check.warnings).toEqual([]);
    expect(check.slideCount).toBe(2);
  });

  it("detects missing assets, forbidden <script> tags, and word density warnings in checkDeck", async () => {
    const { deckDir } = await scaffoldDeck({
      slug: "lint-deck",
      dataDir,
    });

    // 1. Add missing asset reference + CSS url() missing asset
    await fsp.writeFile(
      path.join(deckDir, "slides", "01-title.html"),
      `<div class="content"><img src="assets/missing-chart.png"><div style="background:url('assets/missing-bg.svg')"></div></div>`,
      "utf8",
    );

    // 2. Add <script> tag and >120 words on slide 2
    const manyWords = Array.from({ length: 135 }, (_, i) => `word${i + 1}`).join(" ");
    await fsp.writeFile(
      path.join(deckDir, "slides", "02-overview.html"),
      `<div class="content"><p>${manyWords}</p><script>console.log("xss")</script></div>`,
      "utf8",
    );

    const check = await checkDeck("lint-deck", dataDir);
    expect(check.ok).toBe(false);
    expect(check.errors.some((e) => e.includes("assets/missing-chart.png"))).toBe(true);
    expect(check.errors.some((e) => e.includes("assets/missing-bg.svg"))).toBe(true);
    expect(check.errors.some((e) => e.includes("<script>"))).toBe(true);
    expect(check.warnings.some((w) => w.includes("02-overview.html") && w.includes("135 words"))).toBe(
      true,
    );

    // CLI exits 1 on failure
    const exitCode = await runCli(["check", "lint-deck", "--data-dir", dataDir]);
    expect(exitCode).toBe(1);

    // Fix errors, keep density warning -> passes with exit 0
    await fsp.writeFile(path.join(deckDir, "assets", "chart.png"), Buffer.from([137, 80, 78, 71]));
    await fsp.writeFile(
      path.join(deckDir, "slides", "01-title.html"),
      `<div class="content"><img src="assets/chart.png"></div>`,
      "utf8",
    );
    await fsp.writeFile(
      path.join(deckDir, "slides", "02-overview.html"),
      `<div class="content"><p>${manyWords}</p></div>`,
      "utf8",
    );

    const fixedCheck = await checkDeck("lint-deck", dataDir);
    expect(fixedCheck.ok).toBe(true);
    expect(fixedCheck.errors).toEqual([]);
    expect(fixedCheck.warnings).toHaveLength(1);
    expect(await runCli(["check", "lint-deck", "--data-dir", dataDir])).toBe(0);
  });

  it("imports a multi-slide QCore-style standalone HTML deck with chrome stripping and sibling assets", async () => {
    const fixtureDir = path.join(tmpRoot, "qcore-fixture");
    const fixtureAssets = path.join(fixtureDir, "assets");
    await fsp.mkdir(fixtureAssets, { recursive: true });
    const pngBytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    );
    await fsp.writeFile(path.join(fixtureAssets, "demo.png"), pngBytes);

    const htmlFixture = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>QCore Pipeline Review</title>
  <style>
    :root { --accent: #38bdf8; }
    .pipeline-card { border: 1px solid var(--accent); border-radius: 16px; }
  </style>
</head>
<body>
  <div class="stage">
    <section class="slide active" data-sec="pipeline" data-notes="Walk through &amp; trigger live run view" data-demo="&view=runs" data-demo-label="Open Runs Dashboard">
      <div class="brand">QCore<span class="sub">Quantum Kernel</span></div>
      <div class="secchip"><i></i>Execution Pipeline</div>
      <div class="pageno"><b>01</b> / 2</div>
      <div class="live"><span class="tag">LIVE</span><span>Open Runs Dashboard</span><kbd>D</kbd></div>
      <div class="content">
        <p class="kicker">Pipeline</p>
        <h1 class="h1">Automated Scheduling</h1>
        <div class="pipeline-card">
          <img src="assets/demo.png" alt="Demo screenshot">
        </div>
      </div>
    </section>

    <section class="slide" data-sec="results" data-notes="Summarize latency drop">
      <div class="dm-brand">QCore</div>
      <div class="dm-secchip"><i></i>Results</div>
      <div class="dm-pageno"><b>02</b> / 2</div>
      <div class="content">
        <h2 class="h2">3.4x Faster Execution</h2>
        <p class="sub">Zero manual queue tuning required.</p>
      </div>
    </section>
  </div>
  <script>
    const SECTIONS = { pipeline: "Execution Pipeline", results: "Benchmarks" };
  </script>
</body>
</html>`;

    const htmlFilePath = path.join(fixtureDir, "index.html");
    await fsp.writeFile(htmlFilePath, htmlFixture, "utf8");

    const imported = await importHtmlDeck({
      filePath: htmlFilePath,
      slug: "qcore",
      theme: "midnight-navy",
      visibility: "public",
      dataDir,
    });

    expect(DeckManifestSchema.parse(imported.manifest)).toBeTruthy();
    expect(imported.manifest.title).toBe("QCore Pipeline Review");
    expect(imported.manifest.brand.name).toBe("QCore");
    expect(imported.manifest.brand.sublabel).toBe("Quantum Kernel");
    expect(imported.manifest.sections).toEqual({
      pipeline: "Execution Pipeline",
      results: "Benchmarks",
    });
    expect(imported.manifest.slides).toHaveLength(2);
    expect(imported.manifest.slides[0]).toMatchObject({
      title: "Automated Scheduling",
      section: "pipeline",
      notes: "Walk through & trigger live run view",
      demoUrl: "&view=runs",
      demoLabel: "Open Runs Dashboard",
    });
    expect(imported.copiedAssets).toEqual(["demo.png"]);

    const slide1Html = await fsp.readFile(
      path.join(imported.deckDir, "slides", imported.manifest.slides[0].file),
      "utf8",
    );
    expect(slide1Html).toContain('src="assets/demo.png"');
    expect(slide1Html).toContain("Automated Scheduling");
    expect(slide1Html).not.toContain('class="brand"');
    expect(slide1Html).not.toContain('class="secchip"');
    expect(slide1Html).not.toContain('class="pageno"');
    expect(slide1Html).not.toContain('class="live"');

    const extractedCss = await fsp.readFile(path.join(imported.deckDir, "theme.css"), "utf8");
    expect(extractedCss).toContain(".pipeline-card");

    const check = await checkDeck("qcore", dataDir);
    expect(check.ok).toBe(true);
    expect(check.errors).toEqual([]);
  });

  it("imports OOXML colors, fonts, and media from a synthetic .pptx file", async () => {
    const zip = new JSZip();
    const themeXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="AcmeCorp">
  <a:themeElements>
    <a:clrScheme name="AcmeColors">
      <a:dk1><a:sysClr val="windowText" lastClr="141820"/></a:dk1>
      <a:lt1><a:srgbClr val="FAF8F4"/></a:lt1>
      <a:dk2><a:srgbClr val="1E293B"/></a:dk2>
      <a:lt2><a:srgbClr val="E2E8F0"/></a:lt2>
      <a:accent1><a:srgbClr val="2563EB"/></a:accent1>
      <a:accent2><a:srgbClr val="EA580C"/></a:accent2>
      <a:accent3><a:srgbClr val="F59E0B"/></a:accent3>
      <a:accent4><a:srgbClr val="0D9488"/></a:accent4>
      <a:accent5><a:srgbClr val="7C3AED"/></a:accent5>
      <a:accent6><a:srgbClr val="DB2777"/></a:accent6>
    </a:clrScheme>
    <a:fontScheme name="AcmeFonts">
      <a:majorFont><a:latin typeface="Newsreader"/></a:majorFont>
      <a:minorFont><a:latin typeface="Inter"/></a:minorFont>
    </a:fontScheme>
  </a:themeElements>
</a:theme>`;

    zip.file("ppt/theme/theme1.xml", themeXml);
    zip.file("ppt/media/brand-mark.png", Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));

    const pptxPath = path.join(tmpRoot, "acme.pptx");
    await fsp.writeFile(pptxPath, await zip.generateAsync({ type: "nodebuffer" }));

    const result = await importPptxTheme({
      filePath: pptxPath,
      name: "acme-corp",
      dataDir,
    });

    expect(ThemeManifestSchema.parse(result.manifest)).toBeTruthy();
    expect(result.manifest.colorScheme).toBe("light");
    expect(result.manifest.tokens["--dm-bg"]).toBe("#FAF8F4");
    expect(result.manifest.tokens["--dm-ink"]).toBe("#141820");
    expect(result.manifest.tokens["--dm-accent"]).toBe("#2563EB");
    expect(result.manifest.tokens["--dm-accent-2"]).toBe("#EA580C");
    expect(result.manifest.fonts).toEqual(["Newsreader", "Inter", "JetBrains Mono"]);
    expect(result.extractedMedia).toEqual(["brand-mark.png"]);
    expect(fs.existsSync(path.join(result.themeDir, "assets", "brand-mark.png"))).toBe(true);

    const themeCss = await fsp.readFile(path.join(result.themeDir, "theme.css"), "utf8");
    expect(themeCss).toContain("--dm-accent: #2563EB;");
    expect(themeCss).toContain("[data-sec=");
  });

  it("exports a self-contained standalone HTML document with embedded data URI assets", async () => {
    const themeDir = path.join(dataDir, "themes", "midnight-navy");
    await fsp.mkdir(themeDir, { recursive: true });
    await fsp.writeFile(path.join(themeDir, "theme.css"), `.slide { background: #0B1830; }`, "utf8");

    const { deckDir } = await scaffoldDeck({
      slug: "portable",
      title: "Portable Deck",
      theme: "midnight-navy",
      dataDir,
    });

    const tinyPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    );
    await fsp.writeFile(path.join(deckDir, "assets", "diagram.png"), tinyPng);
    await fsp.writeFile(
      path.join(deckDir, "slides", "01-title.html"),
      `<div class="content"><h1 class="h1">Portable Deck</h1><img src="assets/diagram.png" alt="Diagram"></div>`,
      "utf8",
    );

    const outHtmlPath = path.join(tmpRoot, "dist", "portable.html");
    const exported = await exportStandaloneHtml({
      slug: "portable",
      outPath: outHtmlPath,
      dataDir,
    });

    expect(exported.slideCount).toBe(2);
    expect(exported.assetCount).toBe(1);
    expect(fs.existsSync(outHtmlPath)).toBe(true);

    const html = await fsp.readFile(outHtmlPath, "utf8");
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("Portable Deck");
    expect(html).toContain("background: #0B1830;");
    expect(html).toContain(`data:image/png;base64,${tinyPng.toString("base64")}`);
    expect(html).not.toContain('src="assets/diagram.png"');

    // The share version leaves out private content.
    await fsp.writeFile(
      path.join(deckDir, "slides", "01-title.html"),
      `<div class="content"><h1 class="h1">Portable Deck</h1><p data-private>Gesa Gerding</p><p data-share-only>Beispiel</p></div>`,
      "utf8",
    );
    const shared = await exportStandaloneHtml({ slug: "portable", outPath: "-", dataDir, variant: "share" });
    expect(shared.html).toContain("Portable Deck");
    expect(shared.html).toContain("<p>Beispiel</p>");
    expect(shared.html).not.toContain("Gesa");
  });

  it("formats open review comments as Markdown", async () => {
    const { deckDir } = await scaffoldDeck({
      slug: "review-deck",
      dataDir,
    });

    const comments: InlineComment[] = [
      {
        id: "c-open-1",
        slideId: "title",
        selector: ".content > h1.h1",
        textSnippet: "Review Deck",
        computedStyles: { "font-size": "80px", color: "rgb(255, 255, 255)" },
        xPct: 32.5,
        yPct: 44.0,
        author: "Tim",
        body: "Make headline slightly shorter so it fits on one line.",
        status: "open",
        createdAt: "2026-12-07T09:30:00.000Z",
      },
      {
        id: "c-resolved-1",
        slideId: "overview",
        selector: ".card",
        textSnippet: "Core Problem",
        xPct: 50,
        yPct: 50,
        author: "Tim",
        body: "Already addressed.",
        status: "resolved",
        createdAt: "2026-12-07T09:10:00.000Z",
        resolvedAt: "2026-12-07T09:20:00.000Z",
      },
    ];

    await fsp.writeFile(path.join(deckDir, "comments.json"), JSON.stringify(comments, null, 2), "utf8");

    const md = await getDeckCommentsMarkdown("review-deck", dataDir);
    expect(md).toContain('Review Feedback for Deck "review-deck" (1 open)');
    expect(md).toContain("slides/01-title.html");
    expect(md).toContain("`.content > h1.h1`");
    expect(md).toContain("Make headline slightly shorter so it fits on one line.");
    expect(md).not.toContain("Already addressed.");
  });

  it("pushes and pulls a SyncBundle over HTTP cleanly", async () => {
    const { deckDir } = await scaffoldDeck({
      slug: "sync-demo",
      title: "Sync Demo",
      dataDir,
    });
    await fsp.writeFile(path.join(deckDir, "assets", "badge.svg"), "<svg></svg>", "utf8");

    let storedBundle: unknown = null;
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
      if (auth !== "Bearer secret-token") {
        return new Response("Unauthorized", { status: 401 });
      }
      if (url.endsWith("/api/decks/sync-demo/sync/import") && init?.method === "POST") {
        storedBundle = SyncBundleSchema.parse(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.endsWith("/api/decks/sync-demo/sync/bundle") && init?.method === "GET") {
        return new Response(JSON.stringify(storedBundle), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Not found", { status: 404 });
    };

    const pushRes = await pushDeck({
      slug: "sync-demo",
      remote: "https://example.test",
      token: "secret-token",
      dataDir,
      fetchImpl: mockFetch,
    });
    expect(pushRes).toEqual({ status: 200, slideCount: 2, assetCount: 1 });

    // Pull into a clean second data directory
    const targetDataDir = path.join(tmpRoot, "data-pulled");
    const pullRes = await pullDeck({
      slug: "sync-demo",
      remote: "https://example.test",
      token: "secret-token",
      dataDir: targetDataDir,
      fetchImpl: mockFetch,
    });

    expect(pullRes.slideCount).toBe(2);
    expect(pullRes.assetCount).toBe(1);
    expect(
      await fsp.readFile(path.join(targetDataDir, "decks", "sync-demo", "assets", "badge.svg"), "utf8"),
    ).toBe("<svg></svg>");
    expect((await checkDeck("sync-demo", targetDataDir)).ok).toBe(true);
  });

  it("loads .env and .env.local in priority order and honors DECKMASTER_API_TOKEN / DECKMASTER_REMOTE_URL", async () => {
    const parsed = parseEnvContent(`
# comment line
DECKMASTER_REMOTE_URL="https://slides.example.com"
export DECKMASTER_API_TOKEN='tok_single_'\\''quote'
INLINE_COMMENT=abc # trailing comment
`);
    expect(parsed).toEqual({
      DECKMASTER_REMOTE_URL: "https://slides.example.com",
      DECKMASTER_API_TOKEN: "tok_single_'quote",
      INLINE_COMMENT: "abc",
    });

    const dirA = path.join(tmpRoot, "env-primary");
    const dirB = path.join(tmpRoot, "env-fallback");
    await fsp.mkdir(dirA, { recursive: true });
    await fsp.mkdir(dirB, { recursive: true });

    await fsp.writeFile(
      path.join(dirA, ".env.local"),
      `DECKMASTER_API_TOKEN="from-local"\nLOCAL_ONLY=1\n`,
      "utf8",
    );
    await fsp.writeFile(
      path.join(dirA, ".env"),
      `DECKMASTER_API_TOKEN="from-env"\nDECKMASTER_REMOTE_URL="https://env-a.example"\n`,
      "utf8",
    );
    await fsp.writeFile(
      path.join(dirB, ".env"),
      `DECKMASTER_REMOTE_URL="https://fallback.example"\nFALLBACK_ONLY="yes"\n`,
      "utf8",
    );

    const mockEnv: NodeJS.ProcessEnv = {
      ALREADY_SET: "from-shell",
    };
    const remote = loadEnvFiles([dirA, dirB], mockEnv);

    expect(mockEnv.ALREADY_SET).toBe("from-shell");
    // Remote URL and token are one pair from one file: .env.local sets only a
    // token, so both come from .env, the first file that sets both.
    expect(mockEnv.DECKMASTER_API_TOKEN).toBe("from-env");
    expect(mockEnv.DECKMASTER_REMOTE_URL).toBe("https://env-a.example");
    expect(remote.source).toBe(path.join(dirA, ".env"));
    expect(remote.notUsed).toEqual([path.join(dirA, ".env.local")]);
    // Every other key still layers: .env.local first, then .env, then the next directory.
    expect(mockEnv.LOCAL_ONLY).toBe("1");
    expect(mockEnv.FALLBACK_ONLY).toBe("yes");

    // A .env.local that sets both still overrides .env as a whole.
    await fsp.writeFile(
      path.join(dirA, ".env.local"),
      `DECKMASTER_API_TOKEN="from-local"\nDECKMASTER_REMOTE_URL="https://local.example"\n`,
      "utf8",
    );
    const overridden: NodeJS.ProcessEnv = {};
    expect(loadEnvFiles([dirA, dirB], overridden)).toMatchObject({
      remote: "https://local.example",
      token: "from-local",
      notUsed: [],
    });
  });
});
