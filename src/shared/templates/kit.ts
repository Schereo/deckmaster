/**
 * The template kit: how a library template is defined, and the helpers every
 * template uses to turn its fill (the content an agent or person supplies)
 * into slide HTML. Templates are a head start, never a mold: the HTML they
 * produce is ordinary slide markup that anyone can change afterwards.
 *
 * Authoring rules are in ./README.md.
 */
import { z } from "zod";
import { escapeHtml } from "../utils.js";

export const TEMPLATE_CATEGORIES = [
  "opening",
  "structure",
  "statement",
  "numbers",
  "data",
  "process",
  "comparison",
  "code",
  "visual",
  "people",
  "closing",
] as const;
export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number];

/** `slide`: a whole slide. `block`: a piece to place inside a slide of one's own. */
export type TemplateKind = "slide" | "block";

/** Motion a template brings, so an agent can pick by it. */
/** `spotlight`: click steps that put one part in focus (data-focus); `typing`: typewriter lines. */
export type TemplateMotion = "entrance" | "stagger" | "steps" | "counter" | "draw" | "ambient" | "spotlight" | "typing";

export type FillSchema = z.ZodObject<z.ZodRawShape>;

export interface SlideTemplate<S extends FillSchema = FillSchema> {
  /** kebab-case, unique; also the file name in ./library. */
  id: string;
  kind: TemplateKind;
  /** Short display name, e.g. "Big number". */
  name: string;
  category: TemplateCategory;
  /** One line for the catalog: when this is the right choice. At most 110 characters. */
  useWhen: string;
  motion: TemplateMotion[];
  /**
   * For adapting the HTML by hand: the classes and CSS variables that matter,
   * what is safe to change, what to keep. Shown by get_template only.
   */
  notes: string;
  /** The content it takes. Every field has a .describe(). */
  fill: S;
  /** Realistic content: the editor's preview and the starting point for people. */
  example: z.input<S>;
  /** Stress cases for previews and tests: fewest and most items, longest text. */
  variants: Array<{ label: string; fill: z.input<S> }>;
  /** Slides: a default slide title from the fill (the claim, as a full sentence). */
  title?: (fill: z.output<S>) => string;
  /** The slide fragment (slides: one `.content` plus optional `.bleed`) or the block. */
  render: (fill: z.output<S>) => string;
}

export type AnyTemplate = SlideTemplate<FillSchema>;

export function defineTemplate<S extends FillSchema>(template: SlideTemplate<S>): SlideTemplate<S> {
  return template;
}

// ---------------------------------------------------------------------------
// Fill fields. Each takes a description, which agents read in get_template.

/** One line of plain text. */
export function line(max: number, description: string) {
  return z.string().trim().min(1).max(max).describe(description);
}

/** Text that may mark key words with <em>…</em> (accent) or <strong>…</strong>. */
export function richLine(max: number, description: string) {
  return z
    .string()
    .trim()
    .min(1)
    .max(max)
    .describe(`${description} May mark key words with <em>…</em>.`);
}

const IMAGE_RE = /^(assets\/[a-zA-Z0-9][a-zA-Z0-9._-]*|https:\/\/[^\s"'<>()]+)$/;

/** An image: `assets/<file>` from the deck's assets, or an https URL. */
export function image(description: string) {
  return z
    .string()
    .trim()
    .regex(IMAGE_RE, "Use assets/<file> from the deck's assets (upload_asset, generate_image) or an https URL")
    .describe(`${description} assets/<file> or an https URL.`);
}

/** Whether items appear one per click (`click`) or all at once with the slide (`auto`). */
export const reveal = z
  .enum(["auto", "click"])
  .default("auto")
  .describe('"click" reveals items one per click/→ while presenting; "auto" shows them with the slide.');

// ---------------------------------------------------------------------------
// HTML helpers. Every fill value goes through one of these.

/** Plain text, escaped. */
export function text(value: string | number | null | undefined): string {
  return escapeHtml(String(value ?? ""));
}

/** Escaped text with <em>, <strong> and <br> kept (no attributes, nothing else). */
export function rich(value: string | null | undefined): string {
  const html = escapeHtml(String(value ?? ""))
    .replace(/&lt;(\/?)(em|strong)&gt;/g, "<$1$2>")
    .replace(/&lt;br\s*\/?&gt;/g, "<br>");
  return balanceInline(html);
}

/**
 * Closes what rich text leaves open and drops stray closing tags, so an
 * unclosed <em> (say, from truncated text) cannot run over the rest of the slide.
 */
function balanceInline(html: string): string {
  const open: string[] = [];
  const out = html.replace(/<(\/?)(em|strong)>/g, (_m, slash: string, tag: string) => {
    if (!slash) {
      open.push(tag);
      return `<${tag}>`;
    }
    const at = open.lastIndexOf(tag);
    if (at < 0) return "";
    const inner = open.splice(at);
    inner.shift();
    open.push(...inner);
    // Close the tags opened inside it, close it, then reopen those.
    return [...inner].reverse().map((t) => `</${t}>`).join("") + `</${tag}>` + inner.map((t) => `<${t}>`).join("");
  });
  return out + [...open].reverse().map((t) => `</${t}>`).join("");
}

/** For attribute values. */
export const attr = text;

/** A finite number clamped to [min, max], for inline CSS. */
export function num(value: number, min = -1e9, max = 1e9, digits = 2): string {
  const n = Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
  return String(Number(n.toFixed(digits)));
}

/** Joins class names, skipping empty ones. */
export function cls(...names: Array<string | false | null | undefined>): string {
  return names.filter(Boolean).join(" ");
}

/** ` data-step="n"` when items reveal on click, else nothing. */
export function step(mode: "auto" | "click" | undefined, n: number): string {
  return mode === "click" ? ` data-step="${Math.max(1, Math.round(n))}"` : "";
}

/**
 * A counting number: attributes for the element plus the final text, which
 * stays in the markup so print, PDF and thumbnails show the real figure.
 * `<div class="v"${c.attrs}>${c.text}</div>`
 */
export function counter(
  value: number,
  options: { prefix?: string; suffix?: string; decimals?: number; group?: boolean } = {},
): { attrs: string; text: string } {
  const decimals = options.decimals ?? (Number.isInteger(value) ? 0 : 1);
  const group = options.group ?? Math.abs(value) >= 10000;
  const formatted = group
    ? value.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
    : value.toFixed(decimals);
  let attrs = ` data-count="${num(value, -1e12, 1e12, decimals)}"`;
  if (options.prefix) attrs += ` data-count-prefix="${attr(options.prefix)}"`;
  if (options.suffix) attrs += ` data-count-suffix="${attr(options.suffix)}"`;
  if (decimals) attrs += ` data-count-decimals="${decimals}"`;
  if (group) attrs += " data-count-group";
  return { attrs, text: text(`${options.prefix ?? ""}${formatted}${options.suffix ?? ""}`) };
}

/**
 * The template's own CSS, scoped under its root class (`.t-<id>`). It travels
 * with the slide, so a slide built from a template can be restyled by hand.
 * Use theme tokens (var(--dm-…)) for every color, font and radius.
 */
export function scopedStyle(css: string): string {
  return `<style>${css.trim().replace(/\n\s*/g, "\n")}</style>`;
}

// ---------------------------------------------------------------------------
// Rendering and describing one template (the registry does it for the library).

export class TemplateFillError extends Error {}

/** Renders a template from a fill; throws TemplateFillError with a readable message when the fill does not fit. */
export function renderWith(template: AnyTemplate, fill: unknown): { html: string; title?: string } {
  const parsed = template.fill.safeParse(fill ?? {});
  if (!parsed.success) {
    throw new TemplateFillError(`Fill does not fit template "${template.id}":\n${z.prettifyError(parsed.error)}`);
  }
  const html = template.render(parsed.data).trim();
  const title = template.title?.(parsed.data)?.replace(/\s+/g, " ").trim();
  return { html, ...(title ? { title: title.slice(0, 200) } : {}) };
}

/** The fill as JSON schema (what get_template shows). */
export function fillJsonSchema(template: AnyTemplate): Record<string, unknown> {
  const schema = z.toJSONSchema(template.fill, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
  delete schema.$schema;
  return schema;
}

type JsonSchema = {
  type?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  minItems?: number;
  maxItems?: number;
  default?: unknown;
};

/** "claim, points[2-4]{head, body}, source?" from the fill's JSON schema. */
export function fillSummary(template: AnyTemplate): string {
  return describeObject(fillJsonSchema(template) as JsonSchema);
}

function describeObject(schema: JsonSchema): string {
  const required = new Set(schema.required ?? []);
  return Object.entries(schema.properties ?? {})
    .map(([key, prop]) => {
      const optional = !required.has(key) || prop.default !== undefined ? "?" : "";
      if (prop.type === "array") {
        const range =
          prop.minItems !== undefined || prop.maxItems !== undefined ? `[${prop.minItems ?? 0}-${prop.maxItems ?? "n"}]` : "[]";
        const inner = prop.items?.type === "object" ? `{${describeObject(prop.items)}}` : "";
        return `${key}${optional}${range}${inner}`;
      }
      if (prop.type === "object") return `${key}${optional}{${describeObject(prop)}}`;
      return `${key}${optional}`;
    })
    .join(", ");
}
