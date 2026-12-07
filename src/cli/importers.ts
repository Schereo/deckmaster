import fs from "node:fs/promises";
import path from "node:path";
import JSZip from "jszip";
import {
  DeckManifestSchema,
  DeckVisibilitySchema,
  SlideFilenameSchema,
  SlideIdSchema,
  SlugSchema,
  ThemeManifestSchema,
  ThemeNameSchema,
  type DeckManifest,
  type DeckVisibility,
  type SlideEntry,
  type ThemeManifest,
} from "../shared/schema.js";
import { slugify } from "../shared/utils.js";
import { titleFromSlug } from "./commands.js";
import {
  asciiLower,
  elementBodies,
  findClassWordElements,
  firstElementBody,
  isSpaceCode,
  isWordCode,
  removeRanges,
  replaceTags,
  skipSpaces,
  xmlElementBody,
  xmlTagAttributes,
} from "./text-scan.js";

// Imported decks and templates come from third parties, and the server imports
// them on its only thread. Everything that searches a whole document here is a
// linear scan from text-scan.ts; the regular expressions left in this file only
// run on short, bounded strings or cannot backtrack.

export interface ImportPptxThemeOptions {
  filePath: string;
  name: string;
  label?: string;
  dataDir: string;
}

export interface ImportPptxThemeResult {
  themeDir: string;
  manifest: ThemeManifest;
  extractedColors: Record<string, string>;
  fonts: string[];
  extractedMedia: string[];
}

export interface ImportHtmlDeckOptions {
  filePath: string;
  slug: string;
  title?: string;
  theme?: string;
  visibility?: DeckVisibility;
  dataDir: string;
}

export interface ImportHtmlDeckResult {
  deckDir: string;
  manifest: DeckManifest;
  copiedAssets: string[];
}

const CHROME_CLASSES = new Set([
  "brand",
  "dm-brand",
  "secchip",
  "dm-secchip",
  "pageno",
  "dm-pageno",
  "live",
  "dm-live",
]);

const VOID_HTML_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;|&#x27;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)));
}

function stripTags(html: string): string {
  return decodeHtmlEntities(replaceTags(html, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace(/^#/, "");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return [r, g, b];
}

function formatHexRgb(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${clamp(r)}${clamp(g)}${clamp(b)}`.toUpperCase();
}

function mixHex(hexA: string, hexB: string, weightB: number): string {
  const [r1, g1, b1] = parseHexRgb(hexA);
  const [r2, g2, b2] = parseHexRgb(hexB);
  const w = Math.max(0, Math.min(1, weightB));
  return formatHexRgb(r1 + (r2 - r1) * w, g1 + (g2 - g1) * w, b1 + (b2 - b1) * w);
}

function rgbaFromHex(hex: string, alpha: number): string {
  const [r, g, b] = parseHexRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHexRgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function extractColorFromXmlBlock(block: string): string | undefined {
  const srgbAttrs = xmlTagAttributes(block, "srgbClr");
  if (srgbAttrs !== undefined) {
    const valMatch = srgbAttrs.match(/\bval\s*=\s*"([0-9a-fA-F]{6})"/i);
    if (valMatch) {
      return `#${valMatch[1].toUpperCase()}`;
    }
  }

  const attrs = xmlTagAttributes(block, "sysClr");
  if (attrs !== undefined) {
    const lastClrMatch = attrs.match(/\blastClr\s*=\s*"([0-9a-fA-F]{6})"/i);
    if (lastClrMatch) {
      return `#${lastClrMatch[1].toUpperCase()}`;
    }
    const valMatch = attrs.match(/\bval\s*=\s*"([^"]+)"/i);
    if (valMatch?.[1] === "window") return "#FFFFFF";
    if (valMatch?.[1] === "windowText") return "#000000";
  }

  return undefined;
}

/**
 * A font family name as PowerPoint themes write it: letters (any script),
 * digits, spaces, dots, underscores and hyphens. Nothing that can end a CSS
 * string or declaration (quotes, backslashes, newlines, `;`, `}`, `<`).
 */
const SAFE_FONT_NAME = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._-]{0,79}$/u;

/**
 * The template's font name, or undefined when it is missing, a theme reference
 * such as "+mj-lt", or not a plain font name. Callers then use their default.
 */
function extractFontTypeface(themeXml: string, groupTag: "majorFont" | "minorFont"): string | undefined {
  const group = xmlElementBody(themeXml, groupTag);
  if (group === undefined) return undefined;

  const latinAttrs = xmlTagAttributes(group, "latin");
  if (latinAttrs === undefined) return undefined;

  const typefaceMatch = latinAttrs.match(/\btypeface\s*=\s*"([^"]+)"/i);
  const typeface = typefaceMatch?.[1]?.trim();
  if (!typeface || typeface.startsWith("+")) return undefined;
  return SAFE_FONT_NAME.test(typeface) ? typeface : undefined;
}

/** A CSS string literal. Font names are validated already; this is the second lock. */
function cssString(value: string): string {
  const escaped = value
    .replace(/[\\"]/g, "\\$&")
    .replace(/[\u0000-\u001f\u007f]/g, (ch) => `\\${ch.charCodeAt(0).toString(16)} `);
  return `"${escaped}"`;
}

export async function importPptxTheme(
  options: ImportPptxThemeOptions,
): Promise<ImportPptxThemeResult> {
  const themeName = ThemeNameSchema.parse(options.name);
  const resolvedDataDir = path.resolve(options.dataDir);
  const pptxPath = path.resolve(options.filePath);

  const rawZip = await fs.readFile(pptxPath);
  const zip = await JSZip.loadAsync(rawZip);

  const themeEntryName =
    (zip.file("ppt/theme/theme1.xml") ? "ppt/theme/theme1.xml" : undefined) ??
    Object.keys(zip.files)
      .filter((name) => /^ppt\/theme\/theme\d*\.xml$/i.test(name) && !zip.files[name].dir)
      .sort()[0];

  if (!themeEntryName) {
    throw new Error(`No ppt/theme/theme*.xml found in ${pptxPath}`);
  }

  const themeXml = await zip.files[themeEntryName].async("string");
  const slots = [
    "dk1",
    "lt1",
    "dk2",
    "lt2",
    "accent1",
    "accent2",
    "accent3",
    "accent4",
    "accent5",
    "accent6",
  ] as const;

  const extractedColors: Record<string, string> = {};
  for (const slot of slots) {
    const slotBody = xmlElementBody(themeXml, slot);
    if (slotBody !== undefined) {
      const hex = extractColorFromXmlBlock(slotBody);
      if (hex) {
        extractedColors[slot] = hex;
      }
    }
  }

  // Detect whether slideMaster maps bg1 to dk1 (dark template) or lt1 (light template)
  let bgUsesDk1 = false;
  const masterFile = zip.file("ppt/slideMasters/slideMaster1.xml");
  if (masterFile) {
    const masterXml = await masterFile.async("string");
    const clrMapAttrs = xmlTagAttributes(masterXml, "clrMap");
    if (clrMapAttrs !== undefined && /\bbg1\s*=\s*"dk1"/i.test(clrMapAttrs)) {
      bgUsesDk1 = true;
    }
  }

  const lt1 = extractedColors.lt1 ?? "#FFFFFF";
  const dk1 = extractedColors.dk1 ?? "#111827";
  const bg = bgUsesDk1 ? dk1 : lt1;
  const ink = bgUsesDk1 ? lt1 : dk1;
  const colorScheme: "dark" | "light" = relativeLuminance(bg) < 0.45 ? "dark" : "light";

  const accent1 = extractedColors.accent1 ?? (colorScheme === "dark" ? "#7DD3FC" : "#1D4ED8");
  const accent2 = extractedColors.accent2 ?? extractedColors.accent4 ?? accent1;
  const accent3 = extractedColors.accent3 ?? (colorScheme === "dark" ? "#FCD34D" : "#D97706");
  const accent4 = extractedColors.accent4 ?? accent1;
  const accent5 = extractedColors.accent5 ?? accent2;

  const bgDeep = colorScheme === "dark" ? mixHex(bg, "#000000", 0.35) : mixHex(bg, "#000000", 0.06);
  const ink2 = mixHex(ink, bg, 0.22);
  const ink3 = mixHex(ink, bg, 0.46);
  const line = rgbaFromHex(ink, colorScheme === "dark" ? 0.14 : 0.12);
  const card = colorScheme === "dark" ? rgbaFromHex("#FFFFFF", 0.045) : rgbaFromHex("#FFFFFF", 0.78);

  const majorFont = extractFontTypeface(themeXml, "majorFont") ?? "Inter";
  const minorFont = extractFontTypeface(themeXml, "minorFont") ?? majorFont;
  const fonts = Array.from(new Set([majorFont, minorFont, "JetBrains Mono"]));

  const displayFontStack = `${cssString(majorFont)}, system-ui, -apple-system, sans-serif`;
  const bodyFontStack = `${cssString(minorFont)}, system-ui, -apple-system, sans-serif`;
  const monoFontStack = `"JetBrains Mono", ui-monospace, SFMono-Regular, monospace`;

  const tokens: Record<string, string> = {
    "--dm-bg": bg,
    "--dm-bg-deep": bgDeep,
    "--dm-ink": ink,
    "--dm-ink-2": ink2,
    "--dm-ink-3": ink3,
    "--dm-line": line,
    "--dm-card": card,
    "--dm-accent": accent1,
    "--dm-accent-2": accent2,
    "--dm-warn": accent3,
    "--dm-radius": "18px",
    "--dm-font": bodyFontStack,
    "--dm-display-font": displayFontStack,
    "--dm-mono": monoFontStack,
  };

  const label = (options.label ?? "").trim() || titleFromSlug(themeName);
  const manifest = ThemeManifestSchema.parse({
    name: themeName,
    label,
    description: `Imported from ${path.basename(pptxPath)}`,
    colorScheme,
    tokens,
    fonts,
  });

  const themeDir = path.join(resolvedDataDir, "themes", themeName);
  const assetsDir = path.join(themeDir, "assets");
  await fs.mkdir(assetsDir, { recursive: true });

  const extractedMedia: string[] = [];
  const usedNames = new Set<string>();
  const mediaEntries = Object.keys(zip.files)
    .filter((entry) => /^ppt\/media\/.+/i.test(entry) && !zip.files[entry].dir)
    .sort();

  for (const entry of mediaEntries) {
    let base = path.basename(entry).replace(/[^a-zA-Z0-9._-]/g, "-");
    if (!base || base.startsWith(".")) {
      base = `media-${extractedMedia.length + 1}.bin`;
    }
    while (usedNames.has(base)) {
      const ext = path.extname(base);
      const stem = base.slice(0, base.length - ext.length);
      base = `${stem}-2${ext}`;
    }
    usedNames.add(base);
    const data = await zip.files[entry].async("nodebuffer");
    await fs.writeFile(path.join(assetsDir, base), data);
    extractedMedia.push(base);
  }

  const rootVarLines = Object.entries(tokens)
    .map(([k, v]) => `  ${k}: ${v};`)
    .join("\n");

  const themeCss = `:root {
${rootVarLines}
  --dm-sec: var(--dm-accent);
}

.slide {
  background-color: var(--dm-bg);
  background-image:
    radial-gradient(920px 600px at 88% 12%, ${rgbaFromHex(accent1, colorScheme === "dark" ? 0.14 : 0.08)}, transparent 65%),
    radial-gradient(840px 560px at 12% 88%, ${rgbaFromHex(accent2, colorScheme === "dark" ? 0.1 : 0.06)}, transparent 65%);
  color: var(--dm-ink);
}

.slide .kicker {
  color: var(--dm-sec);
}

.slide .h1 em,
.slide .h2 em,
.slide .accent {
  font-style: normal;
  color: var(--dm-accent);
}

.slide[data-sec="problem"],
.slide[data-sec="risk"] {
  --dm-sec: ${accent3};
}

.slide[data-sec="workflow"],
.slide[data-sec="demo"] {
  --dm-sec: ${accent2};
}

.slide[data-sec="architecture"],
.slide[data-sec="solution"] {
  --dm-sec: ${accent4};
}

.slide[data-sec="results"],
.slide[data-sec="metrics"] {
  --dm-sec: ${accent5};
}

.slide.divider,
.slide .divider {
  background-image: radial-gradient(960px 660px at 50% 48%, ${rgbaFromHex(accent1, 0.16)}, transparent 66%);
}

.slide.divider .content,
.slide .divider .content {
  justify-content: center;
}

.slide.closing,
.slide .closing {
  background-image:
    radial-gradient(920px 620px at 80% 20%, ${rgbaFromHex(accent2, 0.16)}, transparent 64%),
    radial-gradient(860px 580px at 18% 82%, ${rgbaFromHex(accent1, 0.16)}, transparent 64%);
}
`;

  await Promise.all([
    fs.writeFile(path.join(themeDir, "theme.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8"),
    fs.writeFile(path.join(themeDir, "theme.css"), themeCss, "utf8"),
  ]);

  return {
    themeDir,
    manifest,
    extractedColors,
    fonts,
    extractedMedia,
  };
}

function findTagEnd(html: string, startIndex: number): number {
  let quote: string | null = null;
  for (let i = startIndex; i < html.length; i++) {
    const ch = html[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

function parseAttributes(attrString: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const match of attrString.matchAll(attrRegex)) {
    const key = match[1].toLowerCase();
    const rawVal = match[2] ?? match[3] ?? match[4] ?? "";
    attrs[key] = decodeHtmlEntities(rawVal);
  }
  return attrs;
}

function hasAnyClass(classAttr: string | undefined, targets: Set<string>): boolean {
  if (!classAttr) return false;
  return classAttr.split(/\s+/).some((cls) => targets.has(cls));
}

/** `<name` at `index`, followed by whitespace, `>`, `/>` or the end: `^<name(?:\s|\/?>|$)`, case-insensitive. */
function isOpenTagAt(html: string, lower: string, index: number, name: string): boolean {
  if (!lower.startsWith(`<${name}`, index)) return false;
  const after = index + 1 + name.length;
  if (after >= html.length) return true;
  const code = html.charCodeAt(after);
  return isSpaceCode(code) || code === 62 || (code === 47 && html.charCodeAt(after + 1) === 62);
}

/** `</name` at `index`, then optional whitespace and `>`: `^<\/name\s*>`, case-insensitive. */
function isCloseTagAt(html: string, lower: string, index: number, name: string): boolean {
  if (!lower.startsWith(`</${name}`, index)) return false;
  let i = index + 2 + name.length;
  while (i < html.length && isSpaceCode(html.charCodeAt(i))) i++;
  return html.charCodeAt(i) === 62;
}

/**
 * `lower` is `asciiLower(html)`, computed once per document by the caller.
 * The tag name comes from the imported file, so it is compared as text: it
 * used to be put into a regular expression, where a name such as `(a+)+b`
 * backtracked exponentially.
 */
function findMatchingCloseTagEnd(html: string, lower: string, tagName: string, bodyStartIndex: number): number {
  let depth = 1;
  let pos = bodyStartIndex;
  const name = asciiLower(tagName);

  while (pos < html.length) {
    const nextLt = html.indexOf("<", pos);
    if (nextLt === -1) return html.length;

    if (html.startsWith("<!--", nextLt)) {
      const endComment = html.indexOf("-->", nextLt + 4);
      pos = endComment === -1 ? html.length : endComment + 3;
      continue;
    }

    if (isCloseTagAt(html, lower, nextLt, name)) {
      const endGt = html.indexOf(">", nextLt);
      if (endGt === -1) return html.length;
      depth -= 1;
      if (depth === 0) {
        return endGt + 1;
      }
      pos = endGt + 1;
      continue;
    }

    if (isOpenTagAt(html, lower, nextLt, name)) {
      const endGt = findTagEnd(html, nextLt + 1);
      if (endGt === -1) return html.length;
      const selfClosing = html[endGt - 1] === "/" || VOID_HTML_TAGS.has(tagName.toLowerCase());
      if (!selfClosing) {
        depth += 1;
      }
      pos = endGt + 1;
      continue;
    }

    pos = nextLt + 1;
  }

  return html.length;
}

interface ExtractedSlideElement {
  attrs: Record<string, string>;
  innerHtml: string;
}

function extractSlideElements(html: string, tagName: "section" | "div"): ExtractedSlideElement[] {
  const results: ExtractedSlideElement[] = [];
  let pos = 0;
  const slideClassSet = new Set(["slide"]);
  const tagPrefix = `<${tagName}`;
  // Lowercased once: doing it per tag made the import quadratic in tag count.
  const lower = asciiLower(html);

  while (pos < html.length) {
    const idx = lower.indexOf(tagPrefix, pos);
    if (idx === -1) break;

    const afterName = html[idx + tagPrefix.length] ?? "";
    if (!/[\s/>]/.test(afterName)) {
      pos = idx + tagPrefix.length;
      continue;
    }

    const openEnd = findTagEnd(html, idx + tagPrefix.length);
    if (openEnd === -1) break;

    const attrString = html.slice(idx + tagPrefix.length, openEnd);
    const attrs = parseAttributes(attrString);

    if (!hasAnyClass(attrs.class, slideClassSet)) {
      pos = openEnd + 1;
      continue;
    }

    const selfClosing = html[openEnd - 1] === "/";
    if (selfClosing) {
      results.push({ attrs, innerHtml: "" });
      pos = openEnd + 1;
      continue;
    }

    const closeEnd = findMatchingCloseTagEnd(html, lower, tagName, openEnd + 1);
    const closingTagLength = `</${tagName}>`.length;
    const innerEnd = Math.max(openEnd + 1, closeEnd - closingTagLength);
    const innerHtml = html.slice(openEnd + 1, innerEnd);
    results.push({ attrs, innerHtml });
    pos = closeEnd;
  }

  return results;
}

function stripChromeElements(html: string): {
  cleaned: string;
  brandName?: string;
  brandSub?: string;
  secChipText?: string;
} {
  let out = "";
  let pos = 0;
  let brandName: string | undefined;
  let brandSub: string | undefined;
  let secChipText: string | undefined;
  const lower = asciiLower(html);

  while (pos < html.length) {
    const nextLt = html.indexOf("<", pos);
    if (nextLt === -1) {
      out += html.slice(pos);
      break;
    }

    out += html.slice(pos, nextLt);

    if (html.startsWith("<!--", nextLt)) {
      const endComment = html.indexOf("-->", nextLt + 4);
      const commentEnd = endComment === -1 ? html.length : endComment + 3;
      out += html.slice(nextLt, commentEnd);
      pos = commentEnd;
      continue;
    }

    if (html[nextLt + 1] === "/" || html[nextLt + 1] === "!") {
      const endGt = html.indexOf(">", nextLt);
      const nextPos = endGt === -1 ? html.length : endGt + 1;
      out += html.slice(nextLt, nextPos);
      pos = nextPos;
      continue;
    }

    const openEnd = findTagEnd(html, nextLt + 1);
    if (openEnd === -1) {
      out += html.slice(nextLt);
      break;
    }

    const tagHeader = html.slice(nextLt + 1, openEnd);
    const spaceIdx = tagHeader.search(/[\s/]/);
    const tagName = (spaceIdx === -1 ? tagHeader : tagHeader.slice(0, spaceIdx)).trim();
    const attrString = spaceIdx === -1 ? "" : tagHeader.slice(spaceIdx);
    const attrs = parseAttributes(attrString);

    if (hasAnyClass(attrs.class, CHROME_CLASSES)) {
      const selfClosing = html[openEnd - 1] === "/" || VOID_HTML_TAGS.has(tagName.toLowerCase());
      const closeEnd = selfClosing
        ? openEnd + 1
        : findMatchingCloseTagEnd(html, lower, tagName, openEnd + 1);
      const elementHtml = html.slice(nextLt, closeEnd);

      const classes = new Set((attrs.class ?? "").split(/\s+/));
      if ((classes.has("brand") || classes.has("dm-brand")) && !brandName) {
        // <span …class="… sub …"…>…</span>, found the way
        // /<span[^>]*class\s*=\s*["'][^"']*\bsub\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi would.
        const subSpans = findClassWordElements(elementHtml, {
          tag: "span",
          words: ["sub"],
          close: "</span>",
          global: true,
        });
        if (subSpans.length > 0) {
          brandSub = stripTags(elementHtml.slice(subSpans[0].bodyStart, subSpans[0].bodyEnd));
        }
        const withoutSub = removeRanges(elementHtml, subSpans);
        const extractedBrand = stripTags(withoutSub);
        if (extractedBrand) brandName = extractedBrand;
      }

      if ((classes.has("secchip") || classes.has("dm-secchip")) && !secChipText) {
        const text = stripTags(elementHtml);
        if (text) secChipText = text;
      }

      pos = closeEnd;
      continue;
    }

    out += html.slice(nextLt, openEnd + 1);
    pos = openEnd + 1;
  }

  return {
    cleaned: out.trim(),
    brandName,
    brandSub,
    secChipText,
  };
}

/**
 * The first `<h1>`, else the first `<h2>`, else the first element with class
 * h1 or h2 (the body up to the next closing tag of any name), as the
 * expressions
 *   /<h1\b[^>]*>([\s\S]*?)<\/h1>/i, /<h2\b[^>]*>([\s\S]*?)<\/h2>/i and
 *   /<[a-z0-9]+\b[^>]*class\s*=\s*["'][^"']*\bh[12]\b[^"']*["'][^>]*>([\s\S]*?)<\/[a-z0-9]+>/i
 * found it.
 */
function findHeadingHtml(innerHtml: string): string | null {
  const byTag = firstElementBody(innerHtml, "h1") ?? firstElementBody(innerHtml, "h2");
  if (byTag !== null) return byTag;
  const [byClass] = findClassWordElements(innerHtml, {
    tag: null,
    words: ["h1", "h2"],
    close: null,
    global: false,
  });
  return byClass ? innerHtml.slice(byClass.bodyStart, byClass.bodyEnd) : null;
}

function inferSlideTitle(innerHtml: string, fallback: string): string {
  const headingHtml = findHeadingHtml(innerHtml);
  if (headingHtml !== null) {
    const clean = stripTags(headingHtml);
    if (clean) return clean.slice(0, 200);
  }
  return fallback;
}

function isSectionKeyCode(code: number): boolean {
  return isWordCode(code) || code === 45;
}

/**
 * Key and value of each match of
 * /(?:"([^"]+)"|'([^']+)'|([a-zA-Z0-9_-]+))\s*:\s*(?:"([^"]*)"|'([^']*)')/g
 * in order. As an expression it rescanned a long unquoted word from each of
 * its letters; here a word that fails is not tried again from inside.
 */
export function sectionPairs(body: string): Array<[string, string]> {
  const n = body.length;
  const pairs: Array<[string, string]> = [];
  let failedWordEnd = -1;
  let i = 0;
  while (i < n) {
    const c = body.charCodeAt(i);
    let key: string | null = null;
    let keyEnd = -1;
    let bareWord = false;
    if (c === 34 || c === 39) {
      const q = body.indexOf(c === 34 ? '"' : "'", i + 1);
      if (q > i + 1) {
        key = body.slice(i + 1, q);
        keyEnd = q + 1;
      }
    } else if (isSectionKeyCode(c) && i >= failedWordEnd) {
      let k = i;
      while (k < n && isSectionKeyCode(body.charCodeAt(k))) k++;
      key = body.slice(i, k);
      keyEnd = k;
      bareWord = true;
    }
    if (key !== null) {
      const colon = skipSpaces(body, keyEnd);
      if (body.charCodeAt(colon) === 58) {
        const v = skipSpaces(body, colon + 1);
        const quote = body.charCodeAt(v);
        if (quote === 34 || quote === 39) {
          const end = body.indexOf(quote === 34 ? '"' : "'", v + 1);
          if (end !== -1) {
            pairs.push([key, body.slice(v + 1, end)]);
            i = end + 1;
            continue;
          }
        }
      }
      if (bareWord) failedWordEnd = keyEnd;
    }
    i++;
  }
  return pairs;
}

/**
 * Section labels from a `const SECTIONS = { … };` object in the deck's
 * script, as /(?:const|let|var)\s+SECTIONS\s*=\s*(\{[\s\S]*?\})\s*;/ found it:
 * the first declaration, up to the first "}" followed by ";".
 */
export function parseJsSectionsObject(html: string): Record<string, string> {
  const sections: Record<string, string> = {};
  // Linear: the only repetition is the whitespace right after one keyword.
  const declaration = /(?:const|let|var)\s+SECTIONS\s*=\s*\{/.exec(html);
  if (!declaration) return sections;
  const open = declaration.index + declaration[0].length - 1;
  let close = html.indexOf("}", open + 1);
  while (close !== -1 && html.charCodeAt(skipSpaces(html, close + 1)) !== 59) {
    close = html.indexOf("}", close + 1);
  }
  // Later declarations would need a "};" after this one's "{" as well.
  if (close === -1) return sections;

  for (const [key, val] of sectionPairs(html.slice(open, close + 1))) {
    if (key) sections[key] = decodeHtmlEntities(val);
  }
  return sections;
}

async function copyDirRecursive(srcDir: string, destDir: string, prefix = ""): Promise<string[]> {
  const copied: string[] = [];
  const entries = await fs.readdir(srcDir, { withFileTypes: true });
  await fs.mkdir(destDir, { recursive: true });

  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      copied.push(...(await copyDirRecursive(srcPath, destPath, relPath)));
    } else if (entry.isFile()) {
      await fs.copyFile(srcPath, destPath);
      copied.push(relPath);
    }
  }
  return copied.sort();
}

export async function importHtmlDeck(
  options: ImportHtmlDeckOptions,
): Promise<ImportHtmlDeckResult> {
  const slug = SlugSchema.parse(options.slug);
  const theme = ThemeNameSchema.parse(options.theme ?? "midnight-navy");
  const visibility = DeckVisibilitySchema.parse(options.visibility ?? "private");
  const htmlPath = path.resolve(options.filePath);
  const rawHtml = await fs.readFile(htmlPath, "utf8");

  const docTitle = firstElementBody(rawHtml, "title");
  const title =
    (options.title ?? "").trim() ||
    (docTitle !== null ? stripTags(docTitle) : "") ||
    titleFromSlug(slug);

  const styleBlocks: string[] = [];
  for (const body of elementBodies(rawHtml, "style")) {
    const css = body.trim();
    if (css) styleBlocks.push(css);
  }
  const deckCss = styleBlocks.join("\n\n");

  const scriptSections = parseJsSectionsObject(rawHtml);
  const demoBaseMatch = rawHtml.match(/(?:const|let|var)\s+DEMO_BASE\s*=\s*(?:"([^"]*)"|'([^']*)')/);
  const demoBaseUrl = decodeHtmlEntities(demoBaseMatch?.[1] ?? demoBaseMatch?.[2] ?? "");

  let rawSlides = extractSlideElements(rawHtml, "section");
  if (rawSlides.length === 0) {
    rawSlides = extractSlideElements(rawHtml, "div");
  }
  if (rawSlides.length === 0) {
    throw new Error(`No <section class="slide"> elements found in ${htmlPath}`);
  }

  const deckDir = path.join(path.resolve(options.dataDir), "decks", slug);
  const slidesDir = path.join(deckDir, "slides");
  const assetsDir = path.join(deckDir, "assets");
  await fs.mkdir(slidesDir, { recursive: true });
  await fs.mkdir(assetsDir, { recursive: true });

  const sections: Record<string, string> = { ...scriptSections };
  let detectedBrandName: string | undefined;
  let detectedBrandSub: string | undefined;

  const usedIds = new Set<string>();
  const slides: SlideEntry[] = [];

  for (let i = 0; i < rawSlides.length; i++) {
    const rawSlide = rawSlides[i];
    const { cleaned, brandName, brandSub, secChipText } = stripChromeElements(rawSlide.innerHtml);
    if (!detectedBrandName && brandName) detectedBrandName = brandName;
    if (!detectedBrandSub && brandSub) detectedBrandSub = brandSub;

    const slideTitle = (rawSlide.attrs["data-title"] ?? "").trim() || inferSlideTitle(cleaned, `Slide ${i + 1}`);
    const sectionKey = rawSlide.attrs["data-sec"]?.trim() || undefined;
    if (sectionKey && !sections[sectionKey]) {
      sections[sectionKey] = secChipText || titleFromSlug(sectionKey);
    }

    const rawIdCandidate =
      rawSlide.attrs["data-slide-id"]?.trim() ||
      rawSlide.attrs.id?.trim() ||
      slugify(slideTitle).slice(0, 40) ||
      `slide-${String(i + 1).padStart(2, "0")}`;

    let idCandidate = SlideIdSchema.safeParse(rawIdCandidate).success
      ? rawIdCandidate
      : `slide-${String(i + 1).padStart(2, "0")}`;
    let dedupeCounter = 2;
    while (usedIds.has(idCandidate)) {
      idCandidate = `${rawIdCandidate.slice(0, 70)}-${dedupeCounter++}`;
    }
    usedIds.add(idCandidate);

    const fileStem = slugify(idCandidate).slice(0, 44) || `slide-${i + 1}`;
    const filename = SlideFilenameSchema.parse(`${String(i + 1).padStart(2, "0")}-${fileStem}.html`);

    await fs.writeFile(path.join(slidesDir, filename), `${cleaned}\n`, "utf8");

    const notes = rawSlide.attrs["data-notes"] ?? "";
    const demoUrl = rawSlide.attrs["data-demo"]?.trim() || undefined;
    const demoLabel = rawSlide.attrs["data-demo-label"]?.trim() || undefined;

    slides.push({
      id: idCandidate,
      file: filename,
      title: slideTitle.slice(0, 200),
      ...(sectionKey ? { section: sectionKey } : {}),
      notes,
      ...(demoUrl ? { demoUrl } : {}),
      ...(demoLabel ? { demoLabel } : {}),
      hidden: false,
    });
  }

  let copiedAssets: string[] = [];
  const sourceAssetsDir = path.join(path.dirname(htmlPath), "assets");
  try {
    const stat = await fs.stat(sourceAssetsDir);
    if (stat.isDirectory()) {
      copiedAssets = await copyDirRecursive(sourceAssetsDir, assetsDir);
    }
  } catch {
    // Sibling assets/ directory is optional
  }

  const now = new Date().toISOString();
  const manifest = DeckManifestSchema.parse({
    schemaVersion: 1,
    slug,
    title: title.slice(0, 200),
    subtitle: "",
    author: "",
    theme,
    visibility,
    aspectRatio: { width: 1920, height: 1080 },
    brand: {
      name: detectedBrandName || "DeckMaster",
      sublabel: detectedBrandSub || "",
    },
    sections,
    demoBaseUrl,
    tokens: {},
    slides,
    createdAt: now,
    updatedAt: now,
  });

  await Promise.all([
    fs.writeFile(path.join(deckDir, "deck.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8"),
    fs.writeFile(path.join(deckDir, "theme.css"), deckCss ? `${deckCss}\n` : "", "utf8"),
    fs.writeFile(path.join(deckDir, "comments.json"), "[]\n", "utf8"),
  ]);

  return {
    deckDir,
    manifest,
    copiedAssets,
  };
}
