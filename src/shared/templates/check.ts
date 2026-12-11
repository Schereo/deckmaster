/**
 * The checks every library template must pass, as a list of problems (empty
 * when it is fine). Used by tests/templates.test.ts and by
 * scripts/template-preview.ts, which loads only the template being worked on.
 */
import { lintDeckDesign } from "../design-lint.js";
import { type AnyTemplate, TEMPLATE_CATEGORIES, fillSummary, renderWith } from "./kit.js";

const PAYLOAD = `X<script>alert(1)</script><img src=x onerror=alert(1)>"'`;

/** Every string in a fill with markup in front that must come out escaped (paths and enum values stay). */
function poison(value: unknown): unknown {
  if (typeof value === "string") {
    if (/^(assets\/|https:\/\/)/.test(value) || /^[a-z-]+$/.test(value)) return value;
    return (PAYLOAD + value).slice(0, Math.max(value.length, 1));
  }
  if (Array.isArray(value)) return value.map(poison);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, poison(v)]));
  return value;
}

export function checkTemplate(template: AnyTemplate): string[] {
  const problems: string[] = [];
  const id = template.id;
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) problems.push(`id "${id}" is not kebab-case`);
  if (!(TEMPLATE_CATEGORIES as readonly string[]).includes(template.category)) problems.push(`unknown category "${template.category}"`);
  if (template.useWhen.length > 110) problems.push(`useWhen is ${template.useWhen.length} characters (max 110)`);
  if (!template.notes.trim()) problems.push("notes are empty");
  if (template.kind === "slide" && !template.title) problems.push("a slide template needs title()");
  try {
    if (!fillSummary(template)) problems.push("the fill has no fields");
  } catch (err) {
    problems.push(`fill schema cannot be described: ${err instanceof Error ? err.message : err}`);
  }

  const fills = [{ label: "example", fill: template.example }, ...template.variants];
  for (const { label, fill } of fills) {
    let html: string;
    let title: string | undefined;
    try {
      ({ html, title } = renderWith(template, fill));
    } catch (err) {
      problems.push(`${label}: ${err instanceof Error ? err.message : err}`);
      continue;
    }
    if (/<script|\son[a-z]+\s*=|javascript:/i.test(html)) problems.push(`${label}: unsafe markup`);
    if (!html.includes(`t-${id}`)) problems.push(`${label}: root class t-${id} missing`);
    if (/!important|@import/i.test(html)) problems.push(`${label}: CSS uses !important or @import`);
    const hasContent = /class="[^"]*\bcontent\b/.test(html);
    if (template.kind === "slide") {
      if (!hasContent) problems.push(`${label}: a slide needs a .content element`);
      if (!title) problems.push(`${label}: title() returned nothing`);
      else if (/[<>]/.test(title)) problems.push(`${label}: title contains markup`);
    } else if (hasContent) {
      problems.push(`${label}: a block must not contain .content`);
    }
    if (html.length > 12_000) problems.push(`${label}: ${html.length} characters of HTML (keep it under ~6,000)`);
    const slideHtml = template.kind === "block" ? `<div class="content">${html}</div>` : html;
    for (const warning of lintDeckDesign([{ id: `${id}/${label}`, html: slideHtml }])) problems.push(warning);
  }

  try {
    const { html } = renderWith(template, poison(template.example));
    if (html.includes("<script>alert") || /<img src=x/i.test(html) || /<[^>]*\sonerror=/i.test(html)) {
      problems.push("fill text is not escaped");
    }
  } catch {
    // The limits rejected the payload, so nothing was rendered.
  }
  return problems;
}
