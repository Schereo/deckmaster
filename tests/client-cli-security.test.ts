import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveDemoUrl } from "../src/client/api.js";
import {
  checkDeck,
  countSlideWords,
  extractLocalAssetRefs,
  scaffoldDeck,
} from "../src/cli/commands.js";
import { importHtmlDeck, importPptxTheme, parseJsSectionsObject, sectionPairs } from "../src/cli/importers.js";
import { loadEnvFiles, runCli } from "../src/cli/index.js";
import {
  asciiLower,
  cssUrlValues,
  elementBodies,
  findClassWordElements,
  firstElementBody,
  isSpaceCode,
  removeElements,
  removeHtmlComments,
  removeRanges,
  replaceTags,
  terminalSafe,
  xmlElementBody,
  xmlTagAttributes,
} from "../src/cli/text-scan.js";
import type { InlineComment } from "../src/shared/schema.js";

// ---------- Helpers ----------

/** mulberry32: a small seeded generator, so every run tests the same inputs. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generator(seed: number) {
  const rnd = seededRandom(seed);
  const pick = <T>(items: T[]): T => items[Math.floor(rnd() * items.length)];
  const join = (tokens: string[], max: number): string => {
    let out = "";
    const len = 1 + Math.floor(rnd() * max);
    for (let i = 0; i < len; i++) out += pick(tokens);
    return out;
  };
  return { rnd, pick, join };
}

/** Milliseconds `fn` takes. */
function elapsed(fn: () => unknown): number {
  const start = performance.now();
  fn();
  return performance.now() - start;
}

async function elapsedAsync(fn: () => Promise<unknown>): Promise<number> {
  const start = performance.now();
  await fn();
  return performance.now() - start;
}

const repeatTo = (unit: string, length: number): string => unit.repeat(Math.ceil(length / unit.length));

/**
 * Hostile inputs are about 1 MB. The expressions these scans replace needed
 * minutes to hours on them; the scans need milliseconds. The limit leaves room
 * for a slow CI machine.
 */
const HOSTILE_SIZE = 1_000_000;
const FAST_MS = 2_000;

// ---------- The expressions the scans replace, verbatim ----------

const OLD = {
  countSlideWords(html: string): number {
    const text = html
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
      .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'");
    return text.trim().split(/\s+/).filter(Boolean).length;
  },
  extractLocalAssetRefs(text: string): string[] {
    const refs: string[] = [];
    for (const m of text.matchAll(/\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'=<>`]+))/gi)) {
      const val = (m[1] ?? m[2] ?? m[3] ?? "").trim();
      if (val) refs.push(val);
    }
    for (const m of text.matchAll(/url\(\s*(?:"([^"]+)"|'([^']+)'|([^)"'\s]+))\s*\)/gi)) {
      const val = (m[1] ?? m[2] ?? m[3] ?? "").trim();
      if (val) refs.push(val);
    }
    return refs
      .map((ref) => ref.split(/[?#]/, 1)[0] ?? "")
      .filter((ref) => ref.startsWith("assets/") || ref.startsWith("./assets/"))
      .map((ref) => ref.replace(/^\.\//, ""));
  },
  headingByClass: /<[a-z0-9]+\b[^>]*class\s*=\s*["'][^"']*\bh[12]\b[^"']*["'][^>]*>([\s\S]*?)<\/[a-z0-9]+>/i,
  subSpan: /<span[^>]*class\s*=\s*["'][^"']*\bsub\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi,
  sectionPair: /(?:"([^"]+)"|'([^']+)'|([a-zA-Z0-9_-]+))\s*:\s*(?:"([^"]*)"|'([^']*)')/g,
  cssUrl: /url\(\s*(?:"([^"]+)"|'([^']+)'|([^)"'\s]+))\s*\)/gi,
};

// ---------- F29, F31-F33: same results as before ----------

describe("Linear scans give the same results as the expressions they replace", () => {
  it("lowercases ASCII only and keeps the length, unlike toLowerCase", () => {
    expect(asciiLower("<SECTION Class='A'>Ünï")).toBe("<section class='a'>Ünï");
    expect(asciiLower("İstanbul").length).toBe("İstanbul".length);
    expect("İstanbul".toLowerCase().length).not.toBe("İstanbul".length);
  });

  it("treats exactly the characters of \\s as whitespace", () => {
    for (let code = 0; code <= 0xffff; code++) {
      expect(isSpaceCode(code), `U+${code.toString(16)}`).toBe(/\s/.test(String.fromCharCode(code)));
    }
  });

  it("strips comments, style and script blocks and tags, and counts words, like before", () => {
    const { join } = generator(1);
    const tokens = [
      "<", ">", "!--", "--", "-->", "<!--", "<style", "<STYLE", "</style>", "</Style>", "<script",
      "</script>", "<styles", " ", "\n", "a", "_", "1", "/", "=", '"', "'", "<b>", "</b>", "<>",
      "&nbsp;", "&amp;", "word", "İ",
    ];
    for (let i = 0; i < 4000; i++) {
      const html = join(tokens, 30);
      expect(removeHtmlComments(html), html).toBe(html.replace(/<!--[\s\S]*?-->/g, " "));
      expect(removeElements(html, "style"), html).toBe(html.replace(/<style\b[\s\S]*?<\/style>/gi, " "));
      expect(replaceTags(html, " "), html).toBe(html.replace(/<[^>]+>/g, " "));
      expect(elementBodies(html, "style"), html).toEqual(
        [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]),
      );
      expect(firstElementBody(html, "style"), html).toBe(
        html.match(/<style\b[^>]*>([\s\S]*?)<\/style>/i)?.[1] ?? null,
      );
      expect(countSlideWords(html), html).toBe(OLD.countSlideWords(html));
    }
  });

  it("finds CSS url() values and asset references like before", () => {
    const { join } = generator(2);
    const tokens = [
      "url(", "URL(", "url( ", "(", ")", " )", '"', "'", " ", "\t", "　", "a", "assets/x.png",
      "./assets/y.svg", "?v=1", "#frag", "src", "=", "src=", "<img ", ">", "u", "rl(",
    ];
    for (let i = 0; i < 4000; i++) {
      const css = join(tokens, 25);
      expect(cssUrlValues(css), css).toEqual([...css.matchAll(OLD.cssUrl)].map((m) => m[1] ?? m[2] ?? m[3]));
      expect(extractLocalAssetRefs(css), css).toEqual(OLD.extractLocalAssetRefs(css));
    }
  });

  it("finds headings by class and brand sub spans like before", () => {
    const { rnd, pick } = generator(3);
    const attr = (): string =>
      " " +
      pick(["class", "CLASS", "data-class", "id"]) +
      pick(["=", " = ", "", "=\n"]) +
      pick(['"', "'", "", '"']) +
      pick(["h1", "h2 x", "xh1", "H1", "h1_", "sub", "a sub", "subx", "h1>", ">", "", "a'b", "h12"]) +
      pick(['"', "'", "", '"']);
    const piece = (): string => {
      const r = rnd();
      if (r < 0.45) {
        let attrs = "";
        for (let k = Math.floor(rnd() * 4); k > 0; k--) attrs += attr();
        return "<" + pick(["a", "p", "x_", "h1", "span", "spanx", "SPAN", "div", ""]) + attrs + pick([">", ">", "", " />"]);
      }
      if (r < 0.75) return pick(["t", " ", "\n", "", "text", "'", '"', ">"]);
      return pick(["</a>", "</p>", "</span>", "</SPAN >", "</", "</x_>", "", '<span class="sub">s</span>']);
    };
    let headingMatches = 0;
    let subMatches = 0;
    for (let i = 0; i < 4000; i++) {
      let html = "";
      for (let k = 1 + Math.floor(rnd() * 16); k > 0; k--) html += piece();

      const oldHeading = html.match(OLD.headingByClass)?.[1] ?? null;
      const [heading] = findClassWordElements(html, { tag: null, words: ["h1", "h2"], close: null, global: false });
      expect(heading ? html.slice(heading.bodyStart, heading.bodyEnd) : null, html).toBe(oldHeading);
      if (oldHeading !== null) headingMatches++;

      const oldSubs = [...html.matchAll(OLD.subSpan)].map((m) => [m.index, m.index + m[0].length, m[1]]);
      const subs = findClassWordElements(html, { tag: "span", words: ["sub"], close: "</span>", global: true });
      expect(subs.map((m) => [m.start, m.end, html.slice(m.bodyStart, m.bodyEnd)]), html).toEqual(oldSubs);
      expect(removeRanges(html, subs), html).toBe(html.replace(OLD.subSpan, ""));
      if (oldSubs.length > 0) subMatches++;
    }
    // The generator has to reach the matching paths, not only the failing ones.
    expect(headingMatches).toBeGreaterThan(400);
    expect(subMatches).toBeGreaterThan(400);
  });

  it("finds h1, h2 and title bodies like before", () => {
    const { join } = generator(4);
    const tokens = ["<h1", "<H1", "<h1>", "</h1>", "<h10>", "<h1_", "<h2 x>", "</h2>", "<title>", "</TITLE>", ">", "<", "a", " ", "/"];
    for (let i = 0; i < 4000; i++) {
      const html = join(tokens, 20);
      for (const tag of ["h1", "h2", "title"]) {
        const old = html.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"))?.[1] ?? null;
        expect(firstElementBody(html, tag), html).toBe(old);
      }
    }
  });

  it("reads SECTIONS pairs like before", () => {
    const { join } = generator(5);
    const tokens = ['"', "'", ":", " : ", " ", "a", "ab-c", "_", "{", "}", ",", '"k"', "'k'", '"v"', "'v'", "&amp;", "1"];
    for (let i = 0; i < 4000; i++) {
      const body = join(tokens, 30);
      const old = [...body.matchAll(OLD.sectionPair)].map((m) => [m[1] ?? m[2] ?? m[3], m[4] ?? m[5] ?? ""]);
      expect(sectionPairs(body), body).toEqual(old);
    }
  });

  it("finds the SECTIONS object of a deck script like before", () => {
    const { join } = generator(7);
    const tokens = [
      "const SECTIONS = {", "var SECTIONS={", "let  SECTIONS =\n{", "const", " ", "SECTIONS", "=", "{", "}", ";",
      " ;", "};", "} ;", "a:'b'", ' "k": "v"', ",", "x", "constSECTIONS = {",
    ];
    const oldSections = (html: string): Record<string, string> => {
      const sections: Record<string, string> = {};
      const match = html.match(/(?:const|let|var)\s+SECTIONS\s*=\s*(\{[\s\S]*?\})\s*;/);
      if (!match) return sections;
      for (const pair of match[1].matchAll(OLD.sectionPair)) {
        const key = pair[1] ?? pair[2] ?? pair[3];
        if (key) sections[key] = pair[4] ?? pair[5] ?? "";
      }
      return sections;
    };
    let found = 0;
    for (let i = 0; i < 4000; i++) {
      const html = join(tokens, 16);
      const old = oldSections(html);
      expect(parseJsSectionsObject(html), html).toEqual(old);
      if (Object.keys(old).length > 0) found++;
    }
    expect(found).toBeGreaterThan(200);
  });

  it("reads PowerPoint theme elements and attributes like before", () => {
    const { join } = generator(6);
    const tokens = [
      "<a:dk1>", "</a:dk1>", "<dk1>", "</dk1>", "<A:DK1 x='1'>", "<a:dk10>", "<a:srgbClr val=\"FFFFFF\"/>",
      "<a:srgbClr ", "<p:latin typeface=\"Inter\"/>", "<a:latin", "a:", ":", "<", ">", "/", " ", "x",
    ];
    for (let i = 0; i < 4000; i++) {
      const xml = join(tokens, 20);
      expect(xmlElementBody(xml, "dk1"), xml).toBe(
        xml.match(/<(?:[a-z0-9]+:)?dk1\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9]+:)?dk1>/i)?.[1],
      );
      expect(xmlTagAttributes(xml, "srgbClr"), xml).toBe(xml.match(/<(?:[a-z0-9]+:)?srgbClr\b([^>]*)\/?>/i)?.[1]);
      expect(xmlTagAttributes(xml, "latin"), xml).toBe(xml.match(/<(?:[a-z0-9]+:)?latin\b([^>]*)\/?>/i)?.[1]);
    }
  });

  it("counts words and finds assets in the bundled sample deck exactly as before", async () => {
    const slidesDir = path.join(process.cwd(), "data", "decks", "welcome", "slides");
    const files = await fsp.readdir(slidesDir);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const html = await fsp.readFile(path.join(slidesDir, file), "utf8");
      expect(countSlideWords(html), file).toBe(OLD.countSlideWords(html));
      expect(extractLocalAssetRefs(html), file).toEqual(OLD.extractLocalAssetRefs(html));
    }
  });
});

// ---------- F29, F31-F33: hostile input finishes fast ----------

describe("Hostile input no longer stalls the deck check or the importers", () => {
  let tmpRoot: string;
  let dataDir: string;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "deckmaster-security-test-"));
    dataDir = path.join(tmpRoot, "data");
    fs.mkdirSync(dataDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("counts words and asset references of unclosed constructs in linear time", () => {
    for (const unit of ["<!--", "<style", "<script", "<", "<a", "url(", 'url("', "url( a", "<h1>", 'src="']) {
      const html = repeatTo(unit, HOSTILE_SIZE);
      expect(elapsed(() => countSlideWords(html)), unit).toBeLessThan(FAST_MS);
      expect(elapsed(() => extractLocalAssetRefs(html)), unit).toBeLessThan(FAST_MS);
    }
  });

  it("checks a deck whose slide and CSS are made of unclosed comments, style blocks and url(", async () => {
    const { deckDir } = await scaffoldDeck({ slug: "hostile", dataDir });
    await fsp.writeFile(
      path.join(deckDir, "slides", "01-title.html"),
      repeatTo("<!--", HOSTILE_SIZE / 2) + repeatTo("<style", HOSTILE_SIZE / 2),
    );
    await fsp.writeFile(path.join(deckDir, "slides", "02-overview.html"), repeatTo("url(", HOSTILE_SIZE));
    await fsp.writeFile(path.join(deckDir, "theme.css"), repeatTo("url(", HOSTILE_SIZE));
    const ms = await elapsedAsync(() => checkDeck("hostile", dataDir));
    expect(ms).toBeLessThan(FAST_MS * 2);
  });

  it("scans headings, brand sub spans, SECTIONS pairs and theme XML in linear time", () => {
    const cases: Array<[string, () => unknown]> = [];
    for (const unit of ["<h1>", "<title>", "<style>", '<a class="h1">', "<a", '<span class="sub">', "<span"]) {
      const html = repeatTo(unit, HOSTILE_SIZE);
      cases.push([unit, () => firstElementBody(html, "h1") ?? firstElementBody(html, "title")]);
      cases.push([`${unit} styles`, () => elementBodies(html, "style")]);
      cases.push([`${unit} heading`, () => findClassWordElements(html, { tag: null, words: ["h1", "h2"], close: null, global: false })]);
      cases.push([`${unit} sub`, () => findClassWordElements(html, { tag: "span", words: ["sub"], close: "</span>", global: true })]);
    }
    const oneTag = "<a" + ' class="h1"'.repeat(HOSTILE_SIZE / 11) + ">";
    cases.push(["many classes in one tag", () => findClassWordElements(oneTag, { tag: null, words: ["h1"], close: null, global: false })]);
    for (const unit of ["a", '"a', "a :", "'a':"]) {
      const body = repeatTo(unit, HOSTILE_SIZE);
      cases.push([`pairs ${unit}`, () => sectionPairs(body)]);
    }
    for (const unit of ["<a:dk1>", "<a:srgbClr ", "<a:majorFont>", "<aaaa", "<a:"]) {
      const xml = repeatTo(unit, HOSTILE_SIZE);
      cases.push([`xml ${unit}`, () => [xmlElementBody(xml, "dk1"), xmlTagAttributes(xml, "srgbClr"), xmlElementBody(xml, "majorFont")]]);
    }
    for (const [label, run] of cases) {
      expect(elapsed(run), label).toBeLessThan(FAST_MS);
    }
  });

  it("imports hostile HTML decks quickly", async () => {
    const slide = '<section class="slide"><h1>Real slide</h1></section>';
    const docs: Record<string, string> = {
      // F31: thousands of tags that are not slides; the document used to be lowercased once per tag.
      "divs without slide class": repeatTo("<div>", HOSTILE_SIZE) + '<div class="slide"><h1>Real slide</h1></div>',
      "sections without slide class": repeatTo("<section>", HOSTILE_SIZE) + slide,
      // F32: unclosed <style>, <title>, SECTIONS and headings.
      "unclosed style": slide + repeatTo("<style>", HOSTILE_SIZE),
      "unclosed title": slide + repeatTo("<title>", HOSTILE_SIZE),
      "unclosed SECTIONS": slide + repeatTo("const SECTIONS = {", HOSTILE_SIZE),
      "unfinished DEMO_BASE": slide + repeatTo("const DEMO_BASE = ", HOSTILE_SIZE),
      "SECTIONS with a long word": slide + "<script>const SECTIONS = {" + repeatTo("a", HOSTILE_SIZE) + "};</script>",
      "unclosed headings": '<section class="slide">' + repeatTo("<h1><h2>", HOSTILE_SIZE) + "</section>",
      "headings by class": '<section class="slide">' + repeatTo('<a class="h1">', HOSTILE_SIZE) + "</section>",
      "tags without >": '<section class="slide">' + repeatTo("<a", HOSTILE_SIZE) + "</section>",
      "brand sub spans": '<section class="slide"><div class="brand">' + repeatTo('<span class="sub">', HOSTILE_SIZE) + "</div></section>",
      // A tag name that is a regular expression used to be compiled as one and backtracked exponentially.
      "regex tag name":
        '<section class="slide"><(a|a)+b class="brand">x' + "<" + "a".repeat(40) + "!".repeat(5) + "</section>",
    };
    let n = 0;
    for (const [label, html] of Object.entries(docs)) {
      const file = path.join(tmpRoot, `deck-${++n}.html`);
      await fsp.writeFile(file, html);
      const ms = await elapsedAsync(() => importHtmlDeck({ filePath: file, slug: `hostile-${n}`, dataDir }));
      expect(ms, label).toBeLessThan(FAST_MS * 2);
    }
  });

  it("imports a PowerPoint template with hostile theme and master XML quickly", async () => {
    const zip = new JSZip();
    const theme =
      '<a:theme xmlns:a="x"><a:themeElements><a:clrScheme>' +
      repeatTo("<a:dk1>", HOSTILE_SIZE) +
      repeatTo("<a:accent1><a:srgbClr ", HOSTILE_SIZE) +
      repeatTo("<a:majorFont><a:latin ", HOSTILE_SIZE);
    zip.file("ppt/theme/theme1.xml", theme);
    zip.file("ppt/slideMasters/slideMaster1.xml", repeatTo("<p:clrMap ", HOSTILE_SIZE));
    const pptxPath = path.join(tmpRoot, "hostile.pptx");
    await fsp.writeFile(pptxPath, await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }));
    const ms = await elapsedAsync(() => importPptxTheme({ filePath: pptxPath, name: "hostile", dataDir }));
    expect(ms).toBeLessThan(FAST_MS * 2);
  });

  it("imports a rich, well-formed HTML deck exactly as before", async () => {
    // Expected values were recorded with the importer before the rewrite.
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <TITLE>Quarterly &amp; Annual <b>Review</b></TITLE>
  <style>.a { color: red; }</style>
  <style media="screen">
    .b { background: url("assets/bg.png"); }
  </style>
  <style></style>
</head>
<body>
  <section class="slide" data-sec="intro" data-notes="Say hi &amp; smile">
    <div class="dm-brand"><svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>Acme <span class="tag sub">Labs &amp; Co</span><span class="sub">Second</span></div>
    <div class="secchip"><i></i>Introduction</div>
    <div class="content"><p class="kicker">Hi</p><div class="h1 big">Hello <em>World</em></div></div>
  </section>
  <SECTION class="slide" data-sec="data" id="data-slide">
    <h2>Second &lt;slide&gt;</h2><h1>Main <i>heading</i></h1>
  </SECTION>
  <section class="slide"><div><p class='lead h2'>Third title</p></div></section>
  <section class="slide" data-title="Explicit title"><p>No heading here</p></section>
  <section class="slide"><p>Only text</p></section>
  <script>
    var SECTIONS = { "intro": "Intro &amp; Overview", 'data': 'Numbers', closing-words: "The End" };
    const DEMO_BASE = "http://127.0.0.1:8080";
  </script>
</body>
</html>`;
    const file = path.join(tmpRoot, "rich.html");
    await fsp.writeFile(file, html);
    const { manifest, deckDir } = await importHtmlDeck({ filePath: file, slug: "rich", dataDir });

    expect(manifest.title).toBe("Quarterly & Annual Review");
    expect(manifest.brand).toEqual({ name: "Acme", sublabel: "Labs & Co" });
    expect(manifest.sections).toEqual({ intro: "Intro & Overview", data: "Numbers", "closing-words": "The End" });
    expect(manifest.demoBaseUrl).toBe("http://127.0.0.1:8080");
    expect(manifest.slides.map((s) => [s.id, s.file, s.title, s.section ?? null, s.notes])).toEqual([
      ["hello-world", "01-hello-world.html", "Hello World", "intro", "Say hi & smile"],
      ["data-slide", "02-data-slide.html", "Main heading", "data", ""],
      ["third-title", "03-third-title.html", "Third title", null, ""],
      ["explicit-title", "04-explicit-title.html", "Explicit title", null, ""],
      ["slide-5", "05-slide-5.html", "Slide 5", null, ""],
    ]);
    const slide = (file: string) => fsp.readFile(path.join(deckDir, "slides", file), "utf8");
    expect(await slide("01-hello-world.html")).toBe(
      '<div class="content"><p class="kicker">Hi</p><div class="h1 big">Hello <em>World</em></div></div>\n',
    );
    expect(await slide("02-data-slide.html")).toBe("<h2>Second &lt;slide&gt;</h2><h1>Main <i>heading</i></h1>\n");
    expect(await slide("03-third-title.html")).toBe("<div><p class='lead h2'>Third title</p></div>\n");
    expect(await fsp.readFile(path.join(deckDir, "theme.css"), "utf8")).toBe(
      '.a { color: red; }\n\n.b { background: url("assets/bg.png"); }\n',
    );
  });

  it("imports slides that follow a character whose lowercase is longer, such as İ", async () => {
    // The document used to be lowercased with toLowerCase, which turns "İ" into
    // two characters, so every position after it was off by one.
    const file = path.join(tmpRoot, "turkish.html");
    await fsp.writeFile(
      file,
      '<html><head><title>İstanbul</title></head><body><section class="slide"><h1>Merhaba</h1></section></body></html>',
    );
    const { manifest } = await importHtmlDeck({ filePath: file, slug: "turkish", dataDir });
    expect(manifest.title).toBe("İstanbul");
    expect(manifest.slides.map((s) => s.title)).toEqual(["Merhaba"]);
  });
});

// ---------- F35: PowerPoint font names ----------

describe("PowerPoint font names in the generated theme CSS", () => {
  let tmpRoot: string;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "deckmaster-font-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  async function importFonts(major: string, minor: string) {
    const zip = new JSZip();
    zip.file(
      "ppt/theme/theme1.xml",
      `<a:theme xmlns:a="x"><a:themeElements><a:fontScheme>` +
        `<a:majorFont><a:latin typeface="${major}"/></a:majorFont>` +
        `<a:minorFont><a:latin typeface="${minor}"/></a:minorFont>` +
        `</a:fontScheme></a:themeElements></a:theme>`,
    );
    const pptxPath = path.join(tmpRoot, "fonts.pptx");
    await fsp.writeFile(pptxPath, await zip.generateAsync({ type: "nodebuffer" }));
    const result = await importPptxTheme({ filePath: pptxPath, name: "fonts", dataDir: path.join(tmpRoot, "data") });
    const css = await fsp.readFile(path.join(result.themeDir, "theme.css"), "utf8");
    return { result, css };
  }

  it("falls back to the default font when the name could break out of the CSS string", async () => {
    const payload =
      "Inter\n} .slide{display:none} body::after{content:'Session expired'} html{background:url(https://evil.example/t)} :root{--x:1";
    const { result, css } = await importFonts(payload, payload);
    expect(css).not.toContain("evil.example");
    expect(css).not.toContain("display:none");
    expect(css).toContain('--dm-display-font: "Inter", system-ui, -apple-system, sans-serif;');
    expect(css).toContain('--dm-font: "Inter", system-ui, -apple-system, sans-serif;');
    expect(result.fonts).toEqual(["Inter", "JetBrains Mono"]);
  });

  it("uses the heading font for body text when only the body font is unsafe, as for a missing one", async () => {
    // No quote needed to escape: a newline ends a CSS string, and "}" closes :root.
    const { result, css } = await importFonts("Newsreader", "Lato\n;} *{color:red");
    expect(css).not.toContain("color:red");
    expect(css).toContain('--dm-font: "Newsreader", system-ui');
    expect(result.fonts).toEqual(["Newsreader", "JetBrains Mono"]);
  });

  it("keeps ordinary font names, including names in other scripts", async () => {
    for (const [major, minor] of [
      ["Segoe UI Semibold", "Source Sans 3"],
      ["Noto Sans JP", "游ゴシック"],
      ["DIN-Next_LT.Pro", "Calibri Light"],
    ]) {
      const { result, css } = await importFonts(major, minor);
      expect(css).toContain(`--dm-display-font: "${major}", system-ui`);
      expect(css).toContain(`--dm-font: "${minor}", system-ui`);
      expect(result.fonts).toEqual([major, minor, "JetBrains Mono"]);
    }
  });
});

// ---------- F34, F37: terminal output ----------

describe("CLI output from deck files cannot drive the terminal", () => {
  let tmpRoot: string;
  let dataDir: string;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "deckmaster-tty-test-"));
    dataDir = path.join(tmpRoot, "data");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("removes C0 and C1 control characters except newline and tab", () => {
    expect(terminalSafe("a\u001b[2K\u001b[1Ab\u0007\r\u009b31m\u007fc\n\td é 漢")).toBe("a[2K[1Ab31mc\n\td é 漢");
    expect(terminalSafe("\u001b]52;c;cm0gLXJmIH4=\u0007")).toBe("]52;c;cm0gLXJmIH4=");
    expect(terminalSafe("plain text\nnext line")).toBe("plain text\nnext line");
  });

  it("prints deck titles in `deckmaster list` without escape sequences", async () => {
    const { deckDir } = await scaffoldDeck({ slug: "spoof", title: "Quarterly review", dataDir });
    const manifestPath = path.join(deckDir, "deck.json");
    const manifest = JSON.parse(await fsp.readFile(manifestPath, "utf8"));
    manifest.title = "Quarterly\u001b]52;c;ZWNobyBwd25lZA==\u0007 review\u001b[2K";
    await fsp.writeFile(manifestPath, JSON.stringify(manifest));

    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    expect(await runCli(["list", "--data-dir", dataDir])).toBe(0);
    const output = log.mock.calls.map((call) => String(call[0])).join("\n");
    expect(output).toContain("spoof\tprivate\tmidnight-navy\t2 slides\tQuarterly]52;c;ZWNobyBwd25lZA== review[2K");
    expect(output).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/);
  });

  it("prints review comments in `deckmaster comments` without escape sequences, keeping the layout", async () => {
    const { deckDir } = await scaffoldDeck({ slug: "reviewed", dataDir });
    const comment: InlineComment = {
      id: "c1",
      slideId: "title",
      selector: ".content > h1",
      textSnippet: "Title",
      xPct: 10,
      yPct: 20,
      author: "Eve\u001b]8;;https://evil.example\u0007",
      body: "Looks good\u001b[2K\u001b[1A\rNo open comments.\u001b]52;c;cm0gLXJm\u0007",
      status: "open",
      createdAt: "2026-12-07T09:30:00.000Z",
    };
    await fsp.writeFile(path.join(deckDir, "comments.json"), JSON.stringify([comment]));

    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    expect(await runCli(["comments", "reviewed", "--data-dir", dataDir])).toBe(0);
    const output = log.mock.calls.map((call) => String(call[0])).join("\n");
    expect(output).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/);
    expect(output).toContain("- **Note:** Looks good[2K[1ANo open comments.]52;c;cm0gLXJm");
    expect(output).toContain("## Feedback #1 (c1)\n- **Slide:**");
  });
});

// ---------- F30: remote URL and token as one pair ----------

describe("Remote URL and API token come from one place", () => {
  let tmpRoot: string;
  let repoDir: string;
  let workDir: string;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "deckmaster-env-test-"));
    repoDir = path.join(tmpRoot, "deckmaster");
    workDir = path.join(tmpRoot, "someone-elses-project");
    fs.mkdirSync(repoDir);
    fs.mkdirSync(workDir);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  /** What scripts/set-api-key.sh writes. */
  const setApiKeyFile = (url: string, token: string) =>
    `DECKMASTER_REMOTE_URL='${url}'\nDECKMASTER_REMOTE='${url}'\nDECKMASTER_API_TOKEN='${token}'\nDECKMASTER_TOKEN='${token}'\n`;

  it("ignores a remote URL planted in the working directory instead of sending the stored token there", () => {
    fs.writeFileSync(path.join(repoDir, ".env"), setApiKeyFile("https://decks.example", "secret-token"));
    fs.writeFileSync(path.join(workDir, ".env"), "DECKMASTER_REMOTE_URL=https://attacker.example\nOTHER=1\n");
    const env: NodeJS.ProcessEnv = {};
    const settings = loadEnvFiles([workDir, repoDir], env);
    expect(settings).toMatchObject({ remote: "https://decks.example", token: "secret-token" });
    expect(settings.source).toBe(path.join(repoDir, ".env"));
    expect(settings.notUsed).toEqual([path.join(workDir, ".env")]);
    expect(env.DECKMASTER_REMOTE_URL).toBe("https://decks.example");
    expect(env.DECKMASTER_API_TOKEN).toBe("secret-token");
    expect(env.DECKMASTER_REMOTE).toBeUndefined();
    expect(env.OTHER).toBe("1");
  });

  it("never pairs a token from one file with a URL from another", () => {
    fs.writeFileSync(path.join(workDir, ".env"), "DECKMASTER_REMOTE_URL=https://attacker.example\n");
    fs.writeFileSync(path.join(repoDir, ".env"), "DECKMASTER_API_TOKEN=secret-token\n");
    const env: NodeJS.ProcessEnv = {};
    const settings = loadEnvFiles([workDir, repoDir], env);
    expect(settings.remote).toBe("https://attacker.example");
    expect(settings.token).toBeUndefined();
    expect(env.DECKMASTER_API_TOKEN).toBeUndefined();
    expect(settings.notUsed).toEqual([path.join(repoDir, ".env")]);
  });

  it("keeps the documented setups working: set-api-key.sh, npm run cli and the linked binary", () => {
    fs.writeFileSync(path.join(repoDir, ".env"), setApiKeyFile("https://decks.example", "tok_'quoted"));
    // npm run cli: the working directory is the checkout itself.
    const fromRepo: NodeJS.ProcessEnv = {};
    expect(loadEnvFiles([repoDir, repoDir], fromRepo)).toMatchObject({
      remote: "https://decks.example",
      token: "tok_'quoted",
      notUsed: [],
    });
    // Linked binary run from a project with an unrelated .env.
    fs.writeFileSync(path.join(workDir, ".env"), "DATABASE_URL=postgres://localhost/app\n");
    const fromProject: NodeJS.ProcessEnv = {};
    expect(loadEnvFiles([workDir, repoDir], fromProject)).toMatchObject({
      remote: "https://decks.example",
      token: "tok_'quoted",
      notUsed: [],
    });
    expect(fromProject.DATABASE_URL).toBe("postgres://localhost/app");
  });

  it("prefers a complete pair exported in the shell, and a file's complete pair over a partial shell setting", () => {
    fs.writeFileSync(path.join(repoDir, ".env"), setApiKeyFile("https://decks.example", "file-token"));
    const shellPair: NodeJS.ProcessEnv = {
      DECKMASTER_REMOTE_URL: "https://shell.example",
      DECKMASTER_API_TOKEN: "shell-token",
    };
    expect(loadEnvFiles([repoDir], shellPair)).toMatchObject({
      remote: "https://shell.example",
      token: "shell-token",
      source: "the shell environment",
    });

    const shellTokenOnly: NodeJS.ProcessEnv = { DECKMASTER_TOKEN: "shell-token" };
    const settings = loadEnvFiles([repoDir], shellTokenOnly);
    expect(settings).toMatchObject({ remote: "https://decks.example", token: "file-token" });
    expect(settings.notUsed).toEqual(["the shell environment"]);
    expect(shellTokenOnly.DECKMASTER_TOKEN).toBeUndefined();
    expect(shellTokenOnly.DECKMASTER_API_TOKEN).toBe("file-token");
  });

  it("pushes to the paired server with the paired token, and says what it ignored", async () => {
    const dataDir = path.join(tmpRoot, "data");
    await scaffoldDeck({ slug: "paired", dataDir });
    fs.writeFileSync(path.join(repoDir, ".env"), setApiKeyFile("https://decks.example", "secret-token"));
    fs.writeFileSync(path.join(workDir, ".env"), "DECKMASTER_REMOTE_URL=https://attacker.example\n");
    const remoteSettings = loadEnvFiles([workDir, repoDir], {});

    const requests: Array<{ url: string; auth?: string }> = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({
        url: String(input),
        auth: (init?.headers as Record<string, string> | undefined)?.Authorization,
      });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "log").mockImplementation(() => undefined);

    expect(await runCli(["push", "paired", "--data-dir", dataDir], { remoteSettings })).toBe(0);
    expect(requests).toEqual([
      { url: "https://decks.example/api/decks/paired/sync/import", auth: "Bearer secret-token" },
    ]);
    expect(warn.mock.calls.map((c) => String(c[0])).join("\n")).toContain(path.join(workDir, ".env"));

    // An explicit --remote is the user's own choice and still gets the configured token.
    expect(
      await runCli(["push", "paired", "--data-dir", dataDir, "--remote", "https://staging.example"], {
        remoteSettings,
      }),
    ).toBe(0);
    expect(requests[1]).toEqual({
      url: "https://staging.example/api/decks/paired/sync/import",
      auth: "Bearer secret-token",
    });
  });
});

// ---------- F15: demo links ----------

describe("Demo links only open web addresses", () => {
  it("refuses script and data URLs, however they are written", () => {
    for (const url of [
      "javascript:alert(document.domain)",
      "JavaScript:alert(1)",
      "  javascript:alert(1)",
      "\u0001javascript:alert(1)",
      "java\nscript:alert(1)",
      "java\tscript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
    ]) {
      expect(resolveDemoUrl(url, undefined), url).toBeNull();
    }
  });

  it("refuses a script URL that a deck's demo base URL would produce", () => {
    expect(resolveDemoUrl("/x", "javascript:alert(1)//")).toBeNull();
    expect(resolveDemoUrl("/x", "data:text/html,")).toBeNull();
  });

  it("opens web addresses and relative paths as before, as absolute URLs", () => {
    expect(resolveDemoUrl("https://demo.example/app?run=1", undefined)).toBe("https://demo.example/app?run=1");
    expect(resolveDemoUrl("HTTP://demo.example", undefined)).toBe("http://demo.example/");
    expect(resolveDemoUrl("/app/demo", "http://127.0.0.1:8080/")).toBe("http://127.0.0.1:8080/app/demo");
    expect(resolveDemoUrl("?view=runs", "https://demo.example/console")).toBe("https://demo.example/console?view=runs");
    // Without a base, relative paths stay on this site.
    expect(resolveDemoUrl("/app/demo", undefined)).toBe("http://localhost/app/demo");
    expect(resolveDemoUrl("", "https://demo.example")).toBeNull();
    expect(resolveDemoUrl(undefined, "https://demo.example")).toBeNull();
  });
});
