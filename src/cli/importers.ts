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
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, " "))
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
  const srgbMatch = block.match(/<(?:[a-z0-9]+:)?srgbClr\b([^>]*)\/?>/i);
  if (srgbMatch) {
    const valMatch = srgbMatch[1].match(/\bval\s*=\s*"([0-9a-fA-F]{6})"/i);
    if (valMatch) {
      return `#${valMatch[1].toUpperCase()}`;
    }
  }

  const sysMatch = block.match(/<(?:[a-z0-9]+:)?sysClr\b([^>]*)\/?>/i);
  if (sysMatch) {
    const attrs = sysMatch[1];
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

function extractFontTypeface(themeXml: string, groupTag: "majorFont" | "minorFont"): string | undefined {
  const groupRegex = new RegExp(
    `<(?:[a-z0-9]+:)?${groupTag}\\b[^>]*>([\\s\\S]*?)<\\/(?:[a-z0-9]+:)?${groupTag}>`,
    "i",
  );
  const groupMatch = themeXml.match(groupRegex);
  if (!groupMatch) return undefined;

  const latinMatch = groupMatch[1].match(/<(?:[a-z0-9]+:)?latin\b([^>]*)\/?>/i);
  if (!latinMatch) return undefined;

  const typefaceMatch = latinMatch[1].match(/\btypeface\s*=\s*"([^"]+)"/i);
  const typeface = typefaceMatch?.[1]?.trim();
  if (!typeface || typeface.startsWith("+")) return undefined;
  return typeface;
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
    const slotRegex = new RegExp(
      `<(?:[a-z0-9]+:)?${slot}\\b[^>]*>([\\s\\S]*?)<\\/(?:[a-z0-9]+:)?${slot}>`,
      "i",
    );
    const slotMatch = themeXml.match(slotRegex);
    if (slotMatch) {
      const hex = extractColorFromXmlBlock(slotMatch[1]);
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
    const clrMapMatch = masterXml.match(/<(?:[a-z0-9]+:)?clrMap\b([^>]*)\/?>/i);
    if (clrMapMatch && /\bbg1\s*=\s*"dk1"/i.test(clrMapMatch[1])) {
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

  const displayFontStack = `"${majorFont}", system-ui, -apple-system, sans-serif`;
  const bodyFontStack = `"${minorFont}", system-ui, -apple-system, sans-serif`;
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

function findMatchingCloseTagEnd(html: string, tagName: string, bodyStartIndex: number): number {
  let depth = 1;
  let pos = bodyStartIndex;
  const openRe = new RegExp(`^<${tagName}(?:\\s|\\/?>|$)`, "i");
  const closeRe = new RegExp(`^<\\/${tagName}\\s*>`, "i");

  while (pos < html.length) {
    const nextLt = html.indexOf("<", pos);
    if (nextLt === -1) return html.length;

    if (html.startsWith("<!--", nextLt)) {
      const endComment = html.indexOf("-->", nextLt + 4);
      pos = endComment === -1 ? html.length : endComment + 3;
      continue;
    }

    const slice = html.slice(nextLt);
    if (closeRe.test(slice)) {
      const endGt = html.indexOf(">", nextLt);
      if (endGt === -1) return html.length;
      depth -= 1;
      if (depth === 0) {
        return endGt + 1;
      }
      pos = endGt + 1;
      continue;
    }

    if (openRe.test(slice)) {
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

  while (pos < html.length) {
    const idx = html.toLowerCase().indexOf(tagPrefix, pos);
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

    const closeEnd = findMatchingCloseTagEnd(html, tagName, openEnd + 1);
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
        : findMatchingCloseTagEnd(html, tagName, openEnd + 1);
      const elementHtml = html.slice(nextLt, closeEnd);

      const classes = new Set((attrs.class ?? "").split(/\s+/));
      if ((classes.has("brand") || classes.has("dm-brand")) && !brandName) {
        const subMatch = elementHtml.match(/<span[^>]*class\s*=\s*["'][^"']*\bsub\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
        if (subMatch) {
          brandSub = stripTags(subMatch[1]);
        }
        const withoutSub = elementHtml.replace(
          /<span[^>]*class\s*=\s*["'][^"']*\bsub\b[^"']*["'][^>]*>[\s\S]*?<\/span>/gi,
          "",
        );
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

function inferSlideTitle(innerHtml: string, fallback: string): string {
  const headingMatch =
    innerHtml.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i) ??
    innerHtml.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/i) ??
    innerHtml.match(/<[a-z0-9]+\b[^>]*class\s*=\s*["'][^"']*\bh[12]\b[^"']*["'][^>]*>([\s\S]*?)<\/[a-z0-9]+>/i);

  if (headingMatch) {
    const clean = stripTags(headingMatch[1]);
    if (clean) return clean.slice(0, 200);
  }
  return fallback;
}

function parseJsSectionsObject(html: string): Record<string, string> {
  const sections: Record<string, string> = {};
  const match = html.match(/(?:const|let|var)\s+SECTIONS\s*=\s*(\{[\s\S]*?\})\s*;/);
  if (!match) return sections;

  const pairRegex = /(?:"([^"]+)"|'([^']+)'|([a-zA-Z0-9_-]+))\s*:\s*(?:"([^"]*)"|'([^']*)')/g;
  for (const pair of match[1].matchAll(pairRegex)) {
    const key = pair[1] ?? pair[2] ?? pair[3];
    const val = pair[4] ?? pair[5] ?? "";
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

  const docTitleMatch = rawHtml.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const title =
    (options.title ?? "").trim() ||
    (docTitleMatch ? stripTags(docTitleMatch[1]) : "") ||
    titleFromSlug(slug);

  const styleBlocks: string[] = [];
  for (const match of rawHtml.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    const css = match[1].trim();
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
