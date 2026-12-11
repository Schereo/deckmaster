/**
 * Looks up, lists and renders the template library (./library). Shared by the
 * MCP server and the editor's "Add slide" dialog.
 */
import {
  type AnyTemplate,
  type TemplateCategory,
  type TemplateKind,
  type TemplateMotion,
  TemplateFillError,
  fillJsonSchema,
  fillSummary,
  renderWith,
} from "./kit.js";
import { LIBRARY } from "./library/index.js";

export { TemplateFillError, fillSummary };

export const TEMPLATES: readonly AnyTemplate[] = LIBRARY;

const BY_ID = new Map(TEMPLATES.map((t) => [t.id, t]));

export function findTemplate(id: string): AnyTemplate | undefined {
  return BY_ID.get(id);
}

export interface TemplateCatalogEntry {
  id: string;
  kind: TemplateKind;
  category: TemplateCategory;
  name: string;
  useWhen: string;
  motion: TemplateMotion[];
  /** The fill in one line, e.g. "claim, points[2-4]{head, body}, source?". */
  fill: string;
}

/** One short entry per template: what list_templates returns. */
export function templateCatalog(filter: { kind?: TemplateKind; category?: TemplateCategory } = {}): TemplateCatalogEntry[] {
  return TEMPLATES.filter((t) => (!filter.kind || t.kind === filter.kind) && (!filter.category || t.category === filter.category)).map(
    (t) => ({
      id: t.id,
      kind: t.kind,
      category: t.category,
      name: t.name,
      useWhen: t.useWhen,
      motion: t.motion,
      fill: fillSummary(t),
    }),
  );
}

/** Renders a library template; throws TemplateFillError for an unknown id or a fill that does not fit. */
export function renderTemplate(id: string, fill: unknown): { html: string; title?: string; template: AnyTemplate } {
  const template = findTemplate(id);
  if (!template) throw new TemplateFillError(`Unknown template "${id}". list_templates shows the library.`);
  return { ...renderWith(template, fill), template };
}

/** Everything about one template, for get_template. */
export function templateDetails(id: string) {
  const template = findTemplate(id);
  if (!template) return null;
  const { html } = renderWith(template, template.example);
  return {
    id: template.id,
    kind: template.kind,
    category: template.category,
    name: template.name,
    useWhen: template.useWhen,
    motion: template.motion,
    notes: template.notes,
    fillSchema: fillJsonSchema(template),
    example: template.example,
    html,
  };
}
