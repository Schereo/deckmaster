/**
 * Design lint: mechanical checks for the patterns that make generated slides
 * look like generic "AI slop" (equal card rows, numbered chips, an eyebrow on
 * every slide, rainbow accents, gradient text, em dashes, buzzwords, fake
 * screenshots, the same layout over and over). Results are warnings, never
 * errors: they point the author or agent at a better composition. The rules
 * are documented in skills/deckmaster/SKILL.md, section 1.
 */

export interface DesignLintSlide {
  id: string;
  html: string;
  hidden?: boolean;
}

/** Layout families a slide can be built from; used to spot repetition. */
const LAYOUT_FAMILIES = [
  "grid-2",
  "grid-3",
  "grid-4",
  "duo",
  "split",
  "statement",
  "rules",
  "bleed",
  "figure",
  "stat",
  "shot",
  "timeline",
  "callout",
  "code-block",
  "divider",
  "closing",
] as const;

const BUZZWORDS = [
  "seamless",
  "seamlessly",
  "elevate",
  "unleash",
  "unlock",
  "empower",
  "supercharge",
  "game-changer",
  "game-changing",
  "next-gen",
  "cutting-edge",
  "revolutionize",
  "revolutionise",
  "revolutionary",
  "delve",
  "synergy",
  "synergies",
  "world-class",
  "best-in-class",
  "nahtlos",
  "bahnbrechend",
  "revolutionär",
  "synergien",
];

function classTokens(html: string): string[] {
  const tokens: string[] = [];
  for (const m of html.matchAll(/\bclass\s*=\s*("([^"]*)"|'([^']*)')/gi)) {
    tokens.push(...(m[2] ?? m[3] ?? "").split(/\s+/).filter(Boolean));
  }
  return tokens;
}

/** Longest slide HTML or deck CSS the lint looks at; keeps every check linear and cheap. */
const MAX_LINT_INPUT = 200_000;

/** Removes `<tag …>…</tag>` blocks with indexOf scans (linear, no backtracking). */
function removeBlocks(html: string, tag: string): string {
  const lower = html.toLowerCase();
  const open = `<${tag}`;
  const close = `</${tag}>`;
  let out = "";
  let pos = 0;
  for (;;) {
    const start = lower.indexOf(open, pos);
    if (start === -1) break;
    const end = lower.indexOf(close, start + open.length);
    out += html.slice(pos, start) + " ";
    if (end === -1) return out;
    pos = end + close.length;
  }
  return out + html.slice(pos);
}

function stripNonVisible(html: string): string {
  let out = html;
  for (const tag of ["style", "script", "svg"]) out = removeBlocks(out, tag);
  return removeBlocks(out.replace(/<!--/g, "<dmcomment").replace(/-->/g, "</dmcomment>"), "dmcomment");
}

/** CSS split into short declarations, so each test runs on a bounded string. */
function cssDeclarations(css: string): string[] {
  return css
    .split(/[;{}]/)
    .map((d) => d.trim())
    .filter((d) => d && d.length <= 2_000);
}

function decodeEntities(text: string): string {
  return text
    .replace(/&mdash;|&#8212;|&#x2014;/gi, "—")
    .replace(/&ndash;|&#8211;|&#x2013;/gi, "–")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

/**
 * Splits on `<…>` tags like `.split(/<[^>]+>/)`, but with indexOf scans, so a
 * slide full of unclosed `<` stays linear instead of backtracking from every `<`.
 */
export function splitOnTags(html: string): string[] {
  const parts: string[] = [];
  let textStart = 0;
  let pos = 0;
  for (;;) {
    const open = html.indexOf("<", pos);
    if (open === -1) break;
    const close = html.indexOf(">", open + 1);
    if (close === -1) break; // no later `<` can close either
    if (close === open + 1) {
      pos = open + 1; // `<>` is not a tag
      continue;
    }
    parts.push(html.slice(textStart, open));
    textStart = pos = close + 1;
  }
  parts.push(html.slice(textStart));
  return parts;
}

/** Text runs between tags, in document order. */
function textRuns(html: string): string[] {
  return splitOnTags(stripNonVisible(html))
    .map((t) => decodeEntities(t).replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function countClass(tokens: string[], name: string): number {
  return tokens.filter((t) => t === name).length;
}

/** Most frequent identical class list among elements that carry `card` (custom grids too). */
function repeatedCardClass(html: string): number {
  const counts = new Map<string, number>();
  for (const m of html.matchAll(/\bclass\s*=\s*("([^"]*)"|'([^']*)')/gi)) {
    const list = (m[2] ?? m[3] ?? "").split(/\s+/).filter(Boolean);
    if (!list.includes("card")) continue;
    const key = list.sort().join(" ");
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return Math.max(0, ...counts.values());
}

/** Inline styles plus <style> blocks of a slide. */
function slideCss(html: string): string {
  const parts: string[] = [];
  for (const m of html.matchAll(/\bstyle\s*=\s*("([^"]*)"|'([^']*)')/gi)) parts.push(m[2] ?? m[3] ?? "");
  const lower = html.toLowerCase();
  let pos = 0;
  for (;;) {
    const open = lower.indexOf("<style", pos);
    if (open === -1) break;
    const bodyStart = lower.indexOf(">", open);
    const close = bodyStart === -1 ? -1 : lower.indexOf("</style>", bodyStart);
    if (close === -1) break;
    parts.push(html.slice(bodyStart + 1, close));
    pos = close + 8;
  }
  return parts.join("\n");
}

function hexToRgb(hex: string): [number, number, number] | null {
  let h = hex.replace("#", "");
  if (h.length === 3 || h.length === 4) h = h.slice(0, 3).split("").map((c) => c + c).join("");
  else if (h.length === 8) h = h.slice(0, 6);
  if (h.length !== 6) return null;
  const n = Number.parseInt(h, 16);
  return Number.isNaN(n) ? null : [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Hue bucket (30° wide) of a clearly saturated color, or null for grays, near-black and near-white. */
function hueBucket([r, g, b]: [number, number, number]): number | null {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return null;
  const s = d / (1 - Math.abs(2 * l - 1));
  if (s < 0.35 || l < 0.12 || l > 0.92) return null;
  let h: number;
  if (max === rn) h = ((gn - bn) / d) % 6;
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  const deg = (h * 60 + 360) % 360;
  return Math.floor(((deg + 15) % 360) / 30);
}

/** Distinct saturated hue buckets among literal colors in CSS text. */
function literalHues(css: string): Set<number> {
  const hues = new Set<number>();
  for (const m of css.matchAll(/#([0-9a-f]{3,8})\b/gi)) {
    const rgb = hexToRgb(m[0]);
    const bucket = rgb ? hueBucket(rgb) : null;
    if (bucket !== null) hues.add(bucket);
  }
  for (const m of css.matchAll(/rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/gi)) {
    const bucket = hueBucket([Number(m[1]), Number(m[2]), Number(m[3])]);
    if (bucket !== null) hues.add(bucket);
  }
  return hues;
}

/** Accent families a slide paints with: theme accents by class or variable, plus literal hues. */
function accentFamilies(html: string, tokens: string[]): string[] {
  const css = slideCss(html);
  const families = new Set<string>();
  if (tokens.includes("accent") || /var\(--dm-accent\)/.test(css)) families.add("accent");
  if (tokens.includes("accent-2") || /var\(--dm-accent-2\)/.test(css)) families.add("accent-2");
  if (tokens.includes("warn") || /var\(--dm-warn\)/.test(css)) families.add("warn");
  for (const hue of literalHues(css)) families.add(`hue-${hue * 30}°`);
  return [...families];
}

function layoutSignature(tokens: string[], html: string): string {
  const families: string[] = LAYOUT_FAMILIES.filter((f) => tokens.includes(f));
  if (/grid-template-columns\s*:\s*repeat\(\s*[34]/i.test(slideCss(html))) families.push("inline-grid");
  const cards = countClass(tokens, "card");
  if (cards >= 3) families.push("cards");
  else if (cards === 2) families.push("card-pair");
  return families.length ? families.sort().join(" + ") : "";
}

const NUMBERED_LABEL = /^(0[1-9](?![\d.,%×x])|(step|stage|phase|pass|schritt|stufe)\s*0?\d{1,2}\b)/i;

/** Lints all visible slides plus the deck CSS. Every warning starts with "Design:". */
export function lintDeckDesign(inputSlides: DesignLintSlide[], inputCss = ""): string[] {
  const warnings: string[] = [];
  const deckCss = inputCss.slice(0, MAX_LINT_INPUT);
  const visible = inputSlides
    .filter((s) => !s.hidden)
    .map((s) => ({ ...s, html: s.html.slice(0, MAX_LINT_INPUT) }));
  const signatures: string[] = [];
  let kickerSlides = 0;

  for (const slide of visible) {
    const label = `slide "${slide.id}"`;
    const tokens = classTokens(slide.html);
    const runs = textRuns(slide.html);
    const text = runs.join(" ");
    const css = slideCss(slide.html);

    const cards = countClass(tokens, "card");
    const equalGrid =
      tokens.includes("grid-3") ||
      tokens.includes("grid-4") ||
      /grid-template-columns\s*:\s*repeat\(\s*[34]/i.test(css);
    if ((equalGrid && cards >= 3) || repeatedCardClass(slide.html) >= 3) {
      warnings.push(
        `Design: ${label} is a row of ${cards} equal cards, the most generic AI layout. Lead with one item and support it (.split + .rules), or make the point as one .statement.`,
      );
    }

    const numbered = runs.filter((r) => r.length <= 48 && NUMBERED_LABEL.test(r));
    if (numbered.length >= 2) {
      warnings.push(
        `Design: ${label} numbers its items (${numbered.slice(0, 3).join(", ")}). Drop the numbers; if order matters, let the layout show it.`,
      );
    }

    if (tokens.includes("kicker") || tokens.includes("eyebrow")) kickerSlides++;

    const accents = accentFamilies(slide.html, tokens);
    if (accents.length > 2) {
      warnings.push(
        `Design: ${label} paints with ${accents.length} accent colors (${accents.join(", ")}). Use one accent; keep a second color for a real warning.`,
      );
    }

    if (/background-clip\s*:\s*text/i.test(css)) {
      warnings.push(`Design: ${label} uses gradient text. Use a solid color.`);
    }

    const dashes = (text.match(/[—–]/g) ?? []).length;
    if (dashes > 0) {
      warnings.push(
        `Design: ${label} contains ${dashes} em/en dash${dashes > 1 ? "es" : ""}. Use a period, comma or colon; a hyphen for ranges.`,
      );
    }

    const lower = text.toLowerCase();
    const buzz = BUZZWORDS.filter((w) => new RegExp(`(^|[^\\p{L}-])${w}([^\\p{L}-]|$)`, "u").test(lower));
    if (buzz.length) {
      warnings.push(`Design: ${label} uses filler words (${buzz.join(", ")}). Say concretely what changes.`);
    }

    if (tokens.includes("shot") && !/<img\b|<video\b/i.test(slide.html)) {
      warnings.push(
        `Design: ${label} has a browser frame (.shot) without a real screenshot. Use an image asset (upload_asset or generate_image), not a mockup built from divs.`,
      );
    }

    signatures.push(layoutSignature(tokens, slide.html));
  }

  for (let i = 1; i < visible.length; i++) {
    const sig = signatures[i];
    if (sig && sig === signatures[i - 1]) {
      warnings.push(
        `Design: slides "${visible[i - 1].id}" and "${visible[i].id}" use the same layout (${sig}). Change the composition between neighbours.`,
      );
    }
  }
  if (visible.length >= 6) {
    const counts = new Map<string, number>();
    for (const sig of signatures) if (sig) counts.set(sig, (counts.get(sig) ?? 0) + 1);
    const limit = Math.max(2, Math.ceil(visible.length / 4));
    for (const [sig, n] of counts) {
      if (n > limit) {
        warnings.push(`Design: ${n} of ${visible.length} slides use the same layout (${sig}). Mix in other layout families.`);
      }
    }
  }

  if (visible.length >= 4 && kickerSlides > Math.ceil(visible.length / 3)) {
    warnings.push(
      `Design: ${kickerSlides} of ${visible.length} slides carry a .kicker label. Keep small uppercase labels to about every third slide; the headline is enough.`,
    );
  }

  if (deckCss) {
    const decls = cssDeclarations(deckCss);
    if (decls.some((d) => /^(-webkit-)?background-clip\s*:\s*text/i.test(d))) {
      warnings.push("Design: theme.css uses gradient text (background-clip: text). Use a solid color.");
    }
    const dotGradient = decls.some(
      (d) => /radial-gradient\(/i.test(d) && /\b1(\.\d+)?px\b/.test(d) && /transparent/i.test(d),
    );
    const smallTile = decls.some((d) => /^background-size\s*:.*\b\d{1,2}px/i.test(d));
    if (dotGradient && smallTile) {
      warnings.push("Design: theme.css draws a dot grid. Drop the decorative texture or use a real image.");
    }
    if (decls.some((d) => /^(box|text)-shadow\s*:\s*0\s+0\s+\d{2,}px/i.test(d))) {
      warnings.push("Design: theme.css adds neon glows (0 0 Npx shadows). Use spacing and contrast instead.");
    }
    const hues = literalHues(deckCss);
    if (hues.size > 2) {
      warnings.push(
        `Design: theme.css uses ${hues.size} saturated hues. Pick one accent and derive tints from it.`,
      );
    }
  }

  return warnings;
}
