import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  type CollaboratorRole,
  DeckBrandSchema,
  DeckVisibilitySchema,
  type InlineComment,
  SlideIdSchema,
  SlugSchema,
  ThemeNameSchema,
} from "../shared/schema.js";
import { TEMPLATE_CATEGORIES } from "../shared/templates/kit.js";
import { TemplateFillError, renderTemplate, templateCatalog, templateDetails } from "../shared/templates/registry.js";
import { formatCommentsAsMarkdown } from "../shared/utils.js";
import { manifestForRole } from "./access.js";
import { type AgentIdentity, DEFAULT_AGENT, agentOwnerId } from "./agent-identity.js";
import type { CollabHub } from "./collab.js";
import { buildStandaloneHtml } from "./export-html.js";
import type { SlotQueue } from "./guards.js";
import { scheduleGitCommit } from "./git-sync.js";
import { CodexError } from "./codex.js";
import { ASPECT_RATIOS, IMAGE_GEN_LIMITS, type ImageGenerator } from "./image-gen.js";
import { WORDING_LIMITS, type WordingService } from "./wording.js";
import {
  MAX_ASSET_BYTES,
  MAX_IMPORT_BYTES,
  checkDeckOnServer,
  decodeBase64Payload,
  generateDeckImage,
  improveDeckWording,
  improveText,
  importHtmlDeckFromString,
  importPptxThemeFromBytes,
  uploadAsset,
} from "./operations.js";
import { type DeckStore, StoreError } from "./store.js";

const MCP_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const AssetNameInput = z.string().min(1).max(200).describe("Asset filename, e.g. diagram.png");

function jsonResult(data: unknown): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
  };
}

function errorResult(message: string): CallToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: message }],
  };
}

async function runTool(fn: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof StoreError || err instanceof CodexError) {
      return errorResult(err.message);
    }
    return errorResult(err instanceof Error ? err.message : String(err));
  }
}

/**
 * Creates a configured McpServer wired to `store` with Decktron's
 * presentation authoring and review tools.
 */
export interface DeckMcpServices {
  imageGen?: ImageGenerator;
  wording?: WordingService;
  /** Shared with the REST export, so HTML exports never run more than its limit at once. */
  exportQueue?: SlotQueue;
}

/**
 * Who is calling. The API token is the admin. A collaborator's own agent
 * token (store.createAgentToken) opens one deck with that person's role.
 */
export type McpAccess =
  | { kind: "admin" }
  | { kind: "collaborator"; slug: string; role: CollaboratorRole; collaboratorId: string; name: string };

export const ADMIN_MCP_ACCESS: McpAccess = Object.freeze({ kind: "admin" });

/**
 * Tools a collaborator's agent may use, with the lowest role for each; they
 * match what that person may do in the browser. Everything not listed
 * (themes, creating, copying, deleting or importing decks, bundles, deleting
 * assets, and the Codex tools that run on the owner's subscription) stays
 * with the admin and is not even offered to such an agent.
 */
const COLLABORATOR_TOOLS: Readonly<Record<string, CollaboratorRole>> = Object.freeze({
  list_themes: "reviewer",
  get_theme: "reviewer",
  list_decks: "reviewer",
  get_deck: "reviewer",
  get_slide: "reviewer",
  list_comments: "reviewer",
  add_comment: "reviewer",
  update_comment: "reviewer",
  resolve_comment: "reviewer",
  delete_comment: "reviewer",
  list_assets: "reviewer",
  get_asset: "reviewer",
  check_deck: "reviewer",
  export_html: "reviewer",
  create_slide: "editor",
  list_templates: "editor",
  get_template: "editor",
  render_template: "editor",
  upsert_slide: "editor",
  delete_slide: "editor",
  reorder_slides: "editor",
  update_deck_meta: "editor",
  upload_asset: "editor",
});

export function mcpToolAllowed(access: McpAccess, tool: string): boolean {
  if (access.kind === "admin") return true;
  const needed = Object.hasOwn(COLLABORATOR_TOOLS, tool) ? COLLABORATOR_TOOLS[tool] : undefined;
  if (!needed) return false;
  return needed === "reviewer" || access.role === "editor";
}

function ownsComment(comment: InlineComment, actorId: string): boolean {
  return comment.authorId === actorId;
}

/** Sent to every MCP client on initialize, so agents without the decktron skill get the essentials. */
export const MCP_INSTRUCTIONS = [
  "Decktron builds 1920x1080 HTML slide decks. Follow the decktron skill when you have it.",
  "Design: vary layouts (.split, .statement, .rules, .bleed, .figure, .stat); no rows of equal cards, no numbered chips, one accent color, slide titles as full-sentence claims.",
  "Wording: to improve, tighten or rewrite slide copy, titles or notes, prefer the improve_wording tool (Codex on the server's ChatGPT subscription) over rewriting the text yourself. Review its proposals, apply them, then fix anything it got wrong.",
  "Images: use generate_image for illustrations, backgrounds and photos instead of fake UI built from divs.",
  'Speaker notes: short bullet points, not full sentences. One point per line starting with "- ", a few words each, at most about six per slide; indent two spaces for a sub-point, **bold** the one word to stress, "# Demo" for a cue. The presenter reads them at a glance in the presenter view while talking.',
  "Templates: list_templates offers designed slides and blocks (charts, timelines, processes, comparisons) with motion built in. Use one when it fits the content, change its HTML, place a block in a layout of your own, or write the slide from scratch. They are a head start, not a mold: a deck built only from templates looks generic.",
  "After every round of edits run check_deck and fix its errors and Design: warnings.",
].join("\n");

const NotesField = z
  .string()
  .max(10000)
  .optional()
  .describe('Speaker notes for the presenter view: short bullet points, one per line starting with "- ", not full sentences; **bold** the key word');

/** Renders a library template, or says in one message why the fill does not fit. */
function fromTemplate(
  id: string,
  fill: unknown,
  kind?: "slide",
): { html: string; title?: string } | { error: string } {
  try {
    const { html, title, template } = renderTemplate(id, fill);
    if (kind === "slide" && template.kind !== "slide") {
      return { error: `"${id}" is a block: render it with render_template and place it in your own slide HTML.` };
    }
    return { html, ...(title ? { title } : {}) };
  } catch (err) {
    if (err instanceof TemplateFillError) return { error: err.message };
    throw err;
  }
}

export function createDeckMcpServer(
  store: DeckStore,
  collab?: CollabHub,
  services: DeckMcpServices = {},
  /** Who makes these calls, for the live view of agents (see agent-identity.ts). */
  agent: AgentIdentity = DEFAULT_AGENT,
  /** What the caller may do; a collaborator's agent sees only its deck and role. */
  access: McpAccess = ADMIN_MCP_ACCESS,
): McpServer {
  const { imageGen, wording, exportQueue } = services;
  /** Shows people with the deck open what the agent is doing (see CollabHub.agentActivity). */
  const agentAt = (slug: string, slideId: string | null | undefined, activity: string): void =>
    collab?.agentActivity(slug, { slideId, activity }, agent);
  const agentBusy = <T>(slug: string, slideId: string | null | undefined, activity: string, work: () => Promise<T>) =>
    collab ? collab.agentBusy(slug, { slideId, activity }, work, agent) : work();
  /** Marks live events as this agent's, so editors can label and highlight its changes. */
  const source = "agent" as const;
  const by = { sessionId: agent.sessionId, name: agent.name, color: agent.color, actorId: agentOwnerId(agent) };
  const scoped = access.kind === "collaborator" ? access : null;
  const instructions = scoped
    ? [
        `This connection belongs to ${scoped.name}, invited to the deck "${scoped.slug}" as ${scoped.role}. ` +
          `It opens that deck only: pass slug "${scoped.slug}" to every tool.` +
          (scoped.role === "reviewer"
            ? " As reviewer you can read the deck and add or answer review comments, but not change slides."
            : " Themes, other decks and image generation stay with the deck owner."),
        MCP_INSTRUCTIONS,
      ].join("\n")
    : MCP_INSTRUCTIONS;
  const mcp = new McpServer(
    {
      name: "decktron",
      version: "0.1.0",
    },
    { instructions },
  );
  const registerTool = mcp.registerTool.bind(mcp) as unknown as (name: string, config: unknown, cb: unknown) => unknown;
  /**
   * Registers a tool only if this caller may use it, and keeps a
   * collaborator's agent on its own deck: any other slug is refused before
   * the tool runs.
   */
  const server = {
    registerTool: ((name: string, config: unknown, cb: (...params: unknown[]) => unknown) => {
      if (!mcpToolAllowed(access, name)) return undefined;
      return registerTool(name, config, (...params: unknown[]) => {
        const args = params[0];
        if (scoped && typeof args === "object" && args !== null && "slug" in args && args.slug !== scoped.slug) {
          return errorResult(`This connection only opens the deck "${scoped.slug}".`);
        }
        return cb(...params);
      });
    }) as unknown as McpServer["registerTool"],
  };

  server.registerTool(
    "list_themes",
    {
      description: "List all available presentation themes and their CSS design tokens.",
    },
    async () =>
      runTool(async () => {
        const themes = await store.listThemes();
        return jsonResult({ themes });
      }),
  );

  server.registerTool(
    "get_theme",
    {
      description: "Read one theme's manifest (tokens, fonts, color scheme) and its full CSS.",
      inputSchema: z.object({
        name: ThemeNameSchema.describe("Theme name"),
      }),
    },
    async ({ name }) =>
      runTool(async () => {
        const theme = await store.getTheme(name);
        if (!theme) return errorResult(`Theme "${name}" not found`);
        return jsonResult(theme);
      }),
  );

  server.registerTool(
    "upsert_theme",
    {
      description:
        "Create or replace a theme: manifest (label, description, colorScheme, --dm-* tokens, fonts) plus its full CSS. Decks pick it via their theme field.",
      inputSchema: z.object({
        name: ThemeNameSchema.describe("Theme name, lowercase-hyphenated"),
        label: z.string().min(1).max(120),
        description: z.string().max(500).optional(),
        colorScheme: z.enum(["dark", "light"]).optional(),
        tokens: z.record(z.string(), z.string()).optional().describe("--dm-* CSS custom properties"),
        fonts: z.array(z.string().max(80)).max(12).optional().describe("Font family names used"),
        css: z.string().describe("Complete theme CSS"),
      }),
    },
    async ({ css, ...manifest }) =>
      runTool(async () => {
        const saved = await store.saveTheme(manifest, css);
        scheduleGitCommit(store.dataDir, `mcp: ${saved.created ? "create" : "update"} theme ${manifest.name}`);
        return jsonResult({ created: saved.created, manifest: saved.manifest });
      }),
  );

  server.registerTool(
    "delete_theme",
    {
      description: "Delete a theme. Refused while any deck still uses it.",
      inputSchema: z.object({
        name: ThemeNameSchema.describe("Theme name"),
      }),
    },
    async ({ name }) =>
      runTool(async () => {
        const deleted = await store.deleteTheme(name);
        if (!deleted) return errorResult(`Theme "${name}" not found`);
        scheduleGitCommit(store.dataDir, `mcp: delete theme ${name}`);
        return jsonResult({ ok: true, name });
      }),
  );

  server.registerTool(
    "list_decks",
    {
      description: "List all decks in the Decktron workspace.",
    },
    async () =>
      runTool(async () => {
        // The compact list needs no thumbnails, so no slide or CSS files are read.
        const all = await store.listDecks({ previews: false });
        const decks = scoped ? all.filter((d) => d.slug === scoped.slug) : all;
        const compact = decks.map((d) => ({
          slug: d.slug,
          title: d.title,
          subtitle: d.subtitle,
          author: d.author,
          theme: d.theme,
          visibility: d.visibility,
          tags: scoped ? [] : d.tags,
          slideCount: d.slideCount,
          openCommentCount: d.openCommentCount,
          createdAt: d.createdAt,
          updatedAt: d.updatedAt,
        }));
        return jsonResult({ decks: compact });
      }),
  );

  server.registerTool(
    "get_deck",
    {
      description: "Fetch full deck manifest, CSS overrides, slides HTML, and comments for a slug.",
      inputSchema: z.object({
        slug: SlugSchema.describe("Deck slug identifier"),
      }),
    },
    async ({ slug }) =>
      runTool(async () => {
        const deck = await store.getFullDeck(slug);
        if (!deck) return errorResult(`Deck "${slug}" not found`);
        agentAt(slug, null, "Reading the deck");
        return jsonResult(scoped ? { ...deck, manifest: manifestForRole(deck.manifest, scoped.role) } : deck);
      }),
  );

  server.registerTool(
    "create_deck",
    {
      description: "Create a new presentation deck (with two starter slides unless starterSlides is false).",
      inputSchema: z.object({
        slug: SlugSchema.describe("Lowercase hyphenated deck slug"),
        title: z.string().min(1).max(200).describe("Deck title"),
        subtitle: z.string().max(500).optional().describe("Optional deck subtitle"),
        author: z.string().max(120).optional(),
        theme: ThemeNameSchema.optional().describe("Theme name (defaults to midnight-navy)"),
        visibility: DeckVisibilitySchema.optional().describe(
          "Visibility: public, unlisted, or private",
        ),
        brand: DeckBrandSchema.partial().optional().describe("Brand chrome: name, sublabel, logoSvg"),
        demoBaseUrl: z.string().max(500).optional(),
        tokens: z.record(z.string(), z.string()).optional().describe("--dm-* CSS token overrides"),
        tags: z
          .array(z.string())
          .optional()
          .describe('Labels for filtering the deck list, e.g. ["Work", "Talk"]'),
        starterSlides: z.boolean().optional().describe("Create starter slides (default true)"),
      }),
    },
    async ({ slug, title, subtitle, author, theme, visibility, brand, demoBaseUrl, tokens, tags, starterSlides }) =>
      runTool(async () => {
        const created = await store.createDeck({
          slug,
          title,
          subtitle,
          author,
          theme,
          visibility,
          brand,
          demoBaseUrl,
          tokens,
          tags,
          starterSlides,
        });
        scheduleGitCommit(store.dataDir, `mcp: create deck ${slug}`);
        return jsonResult(created);
      }),
  );

  server.registerTool(
    "update_deck_meta",
    {
      description:
        "Update deck metadata: title, subtitle, author, theme, visibility, share token, tags, brand, section labels, tokens, demoBaseUrl, or deck CSS.",
      inputSchema: z.object({
        slug: SlugSchema.describe("Deck slug"),
        title: z.string().min(1).max(200).optional(),
        subtitle: z.string().max(500).optional(),
        author: z.string().max(120).optional(),
        theme: ThemeNameSchema.optional(),
        visibility: DeckVisibilitySchema.optional(),
        shareToken: z.string().max(128).optional().describe("Set the unlisted share token ('' clears it)"),
        regenerateShareToken: z.boolean().optional().describe("Generate a new random share token"),
        brand: DeckBrandSchema.partial().optional().describe("Brand chrome: name, sublabel, logoSvg"),
        sections: z.record(z.string(), z.string()).optional().describe("Section key → label"),
        demoBaseUrl: z.string().max(500).optional(),
        tokens: z.record(z.string(), z.string()).optional(),
        tags: z
          .array(z.string())
          .optional()
          .describe("Replaces the deck's tags; pass [] to remove all of them"),
        deckCss: z.string().optional().describe("Custom deck-level CSS written to theme.css"),
      }),
    },
    async ({
      slug,
      title,
      subtitle,
      author,
      theme,
      visibility,
      shareToken,
      regenerateShareToken,
      brand,
      sections,
      demoBaseUrl,
      tokens,
      tags,
      deckCss,
    }) =>
      runTool(async () => {
        // As in the browser: editors may not touch sharing or tags.
        if (scoped && (visibility !== undefined || shareToken !== undefined || regenerateShareToken !== undefined)) {
          return errorResult("Only the deck owner may change visibility or share links.");
        }
        if (scoped && tags !== undefined) return errorResult("Only the deck owner may change tags.");
        const updated = await store.updateDeckManifest(
          slug,
          {
            title,
            subtitle,
            author,
            theme,
            visibility,
            shareToken,
            regenerateShareToken,
            brand,
            sections,
            demoBaseUrl,
            tokens,
            tags,
          },
          deckCss,
        );
        if (!updated) return errorResult(`Deck "${slug}" not found`);
        agentAt(slug, null, deckCss !== undefined || theme || tokens ? "Changing the deck design" : "Updating deck details");
        collab?.broadcast(slug, "deck_updated", {
          manifest: updated.manifest,
          deckCss: updated.deckCss,
          themeCss: updated.themeCss,
          source,
          agent: by,
        });
        scheduleGitCommit(store.dataDir, `mcp: update deck ${slug}`);
        return jsonResult(scoped ? { ...updated, manifest: manifestForRole(updated.manifest, scoped.role) } : updated);
      }),
  );

  server.registerTool(
    "delete_deck",
    {
      description: "Permanently delete a deck with all slides, comments and assets.",
      inputSchema: z.object({
        slug: SlugSchema.describe("Deck slug"),
      }),
    },
    async ({ slug }) =>
      runTool(async () => {
        const deleted = await store.deleteDeck(slug);
        if (!deleted) return errorResult(`Deck "${slug}" not found`);
        collab?.disconnectDeck(slug);
        scheduleGitCommit(store.dataDir, `mcp: delete deck ${slug}`);
        return jsonResult({ ok: true, slug });
      }),
  );

  server.registerTool(
    "duplicate_deck",
    {
      description:
        "Copy a deck with slides, CSS and assets to a new slug, e.g. to start a presentation from a template deck. The copy starts private, without comments.",
      inputSchema: z.object({
        slug: SlugSchema.describe("Source deck slug (e.g. the template)"),
        newSlug: SlugSchema.describe("Slug for the copy"),
        title: z.string().min(1).max(200).optional(),
        subtitle: z.string().max(500).optional(),
      }),
    },
    async ({ slug, newSlug, title, subtitle }) =>
      runTool(async () => {
        const copy = await store.duplicateDeck(slug, { slug: newSlug, title, subtitle });
        if (!copy) return errorResult(`Deck "${slug}" not found`);
        scheduleGitCommit(store.dataDir, `mcp: duplicate deck ${slug} as ${newSlug}`);
        return jsonResult(copy);
      }),
  );

  server.registerTool(
    "list_templates",
    {
      description:
        "The template library: designed slides and blocks to start from, one line each (id, when to use it, motion, fill fields; ? = optional, [2-4] = item count). Optional: adapt them, combine them, or write your own HTML.",
      inputSchema: z.object({
        kind: z.enum(["slide", "block"]).optional().describe("slide: a whole slide; block: a piece for a slide of your own"),
        category: z.enum(TEMPLATE_CATEGORIES).optional(),
      }),
    },
    async ({ kind, category }) =>
      runTool(async () =>
        jsonResult({
          note: "Head starts, not molds. create_slide with template + fill builds a slide; render_template returns HTML (e.g. a block) to place in a layout of your own; get_template shows the fill schema, notes for adapting it and example HTML.",
          templates: templateCatalog({ kind, category }),
        }),
      ),
  );

  server.registerTool(
    "get_template",
    {
      description:
        "One library template in full: fill schema, an example fill, notes on adapting its HTML by hand, and the example's HTML.",
      inputSchema: z.object({ id: z.string().max(80).describe("Template id from list_templates") }),
    },
    async ({ id }) =>
      runTool(async () => {
        const details = templateDetails(id);
        return details ? jsonResult(details) : errorResult(`Unknown template "${id}". list_templates shows the library.`);
      }),
  );

  server.registerTool(
    "render_template",
    {
      description:
        "Renders a library template or block with your content and returns its HTML without changing any deck. Use it to place a block (chart, timeline, process) inside a slide of your own, or to adapt a template before saving it with create_slide or upsert_slide.",
      inputSchema: z.object({
        id: z.string().max(80).describe("Template id from list_templates"),
        fill: z.record(z.string(), z.unknown()).describe("The template's content, as get_template describes it"),
      }),
    },
    async ({ id, fill }) =>
      runTool(async () => {
        const built = fromTemplate(id, fill);
        return "error" in built ? errorResult(built.error) : jsonResult({ html: built.html, ...(built.title ? { title: built.title } : {}) });
      }),
  );

  server.registerTool(
    "create_slide",
    {
      description:
        "Add a new slide at a chosen position (insertAt index or after insertAfterId; default: end). The ID is derived from the title unless given. Pass either your own html, or template + fill to build it from a library slide template (see list_templates); the result is ordinary HTML you can change with upsert_slide.",
      inputSchema: z.object({
        slug: SlugSchema.describe("Deck slug"),
        title: z.string().min(1).max(200).optional().describe("Slide title; required unless a template provides one"),
        id: z.string().max(80).optional().describe("Optional slide ID"),
        html: z.string().optional().describe("Slide HTML fragment"),
        template: z.string().max(80).optional().describe("Library slide template id (list_templates), instead of html"),
        fill: z.record(z.string(), z.unknown()).optional().describe("The template's content, as get_template describes it"),
        section: z.string().max(100).optional(),
        notes: NotesField,
        demoUrl: z.string().max(1000).optional(),
        demoLabel: z.string().max(200).optional(),
        hidden: z.boolean().optional(),
        insertAt: z.number().int().nonnegative().optional(),
        insertAfterId: SlideIdSchema.optional(),
      }),
    },
    async ({ slug, template, fill, ...input }) =>
      runTool(async () => {
        if (template !== undefined) {
          if (input.html !== undefined) return errorResult("Pass either html or template, not both.");
          const built = fromTemplate(template, fill, "slide");
          if ("error" in built) return errorResult(built.error);
          input.html = built.html;
          input.title ??= built.title;
        } else if (fill !== undefined) {
          return errorResult("fill needs a template.");
        }
        if (!input.title) return errorResult("title is required.");
        const slide = await store.createSlide(slug, { ...input, title: input.title });
        if (!slide) return errorResult(`Deck "${slug}" not found`);
        const manifest = await store.getDeckManifest(slug);
        agentAt(slug, slide.id, "Added a slide");
        collab?.broadcast(slug, "slide_created", { slide, manifest, source, agent: by });
        scheduleGitCommit(store.dataDir, `mcp: create slide ${slug}/${slide.id}`);
        return jsonResult(slide);
      }),
  );

  server.registerTool(
    "get_slide",
    {
      description: "Read a single slide's metadata and HTML content.",
      inputSchema: z.object({
        slug: SlugSchema.describe("Deck slug"),
        slideId: SlideIdSchema.describe("Slide ID"),
      }),
    },
    async ({ slug, slideId }) =>
      runTool(async () => {
        const slide = await store.getSlide(slug, slideId);
        if (!slide) return errorResult(`Slide "${slideId}" in deck "${slug}" not found`);
        agentAt(slug, slideId, "Reading slide");
        return jsonResult(slide);
      }),
  );

  server.registerTool(
    "upsert_slide",
    {
      description:
        "Create or update a slide's HTML and metadata (title, section, notes, demoUrl, hidden).",
      inputSchema: z.object({
        slug: SlugSchema.describe("Deck slug"),
        slideId: SlideIdSchema.describe("Slide ID to create or update"),
        html: z.string().optional().describe("Slide HTML fragment inside <section class='slide'>"),
        title: z.string().min(1).max(200).optional(),
        section: z.string().max(100).optional(),
        notes: NotesField,
        demoUrl: z.string().max(1000).optional(),
        demoLabel: z.string().max(200).optional(),
        hidden: z.boolean().optional(),
      }),
    },
    async ({ slug, slideId, html, title, section, notes, demoUrl, demoLabel, hidden }) =>
      runTool(async () => {
        const slide = await store.upsertSlide(slug, slideId, {
          html,
          title,
          section,
          notes,
          demoUrl,
          demoLabel,
          hidden,
        });
        if (!slide) return errorResult(`Deck "${slug}" not found`);
        const manifest = await store.getDeckManifest(slug);
        agentAt(slug, slideId, "Edited slide");
        collab?.broadcast(slug, "slide_updated", { slide, manifest, source, agent: by });
        scheduleGitCommit(store.dataDir, `mcp: upsert slide ${slug}/${slideId}`);
        return jsonResult(slide);
      }),
  );

  server.registerTool(
    "delete_slide",
    {
      description: "Delete a slide from a deck.",
      inputSchema: z.object({
        slug: SlugSchema.describe("Deck slug"),
        slideId: SlideIdSchema.describe("Slide ID"),
      }),
    },
    async ({ slug, slideId }) =>
      runTool(async () => {
        const deleted = await store.deleteSlide(slug, slideId);
        if (!deleted) return errorResult(`Slide "${slideId}" in deck "${slug}" not found`);
        const manifest = await store.getDeckManifest(slug);
        agentAt(slug, null, "Deleted a slide");
        collab?.broadcast(slug, "slide_deleted", { slideId, manifest, source, agent: by });
        scheduleGitCommit(store.dataDir, `mcp: delete slide ${slug}/${slideId}`);
        return jsonResult({ ok: true, slug, slideId });
      }),
  );

  server.registerTool(
    "reorder_slides",
    {
      description: "Reorder all slides in a deck using the full list of slide IDs.",
      inputSchema: z.object({
        slug: SlugSchema.describe("Deck slug"),
        slideIds: z.array(SlideIdSchema).describe("Ordered array of all slide IDs in the deck"),
      }),
    },
    async ({ slug, slideIds }) =>
      runTool(async () => {
        const manifest = await store.reorderSlides(slug, slideIds);
        if (!manifest) return errorResult(`Deck "${slug}" not found`);
        agentAt(slug, null, "Reordered slides");
        collab?.broadcast(slug, "slides_reordered", { slides: manifest.slides, manifest, source, agent: by });
        scheduleGitCommit(store.dataDir, `mcp: reorder slides ${slug}`);
        return jsonResult({ ok: true, slug, slides: manifest.slides });
      }),
  );

  server.registerTool(
    "list_comments",
    {
      description: "List inline review comments for a deck, optionally filtered by status.",
      inputSchema: z.object({
        slug: SlugSchema.describe("Deck slug"),
        status: z.enum(["open", "resolved", "all"]).optional(),
      }),
    },
    async ({ slug, status }) =>
      runTool(async () => {
        const manifest = await store.getDeckManifest(slug);
        if (!manifest) return errorResult(`Deck "${slug}" not found`);
        const allComments = (await store.listComments(slug)) ?? [];
        agentAt(slug, null, "Reading review comments");
        const filtered =
          status && status !== "all"
            ? allComments.filter((c) => c.status === status)
            : allComments;
        return jsonResult({
          slug,
          count: filtered.length,
          comments: filtered,
          markdown: formatCommentsAsMarkdown(slug, allComments, manifest.slides),
        });
      }),
  );

  server.registerTool(
    "resolve_comment",
    {
      description: "Mark an inline review comment as resolved (or reopen it).",
      inputSchema: z.object({
        slug: SlugSchema.describe("Deck slug"),
        commentId: z.string().min(1).max(80).describe("Comment ID"),
        status: z.enum(["open", "resolved"]).optional().describe("Defaults to resolved"),
      }),
    },
    async ({ slug, commentId, status }) =>
      runTool(async () => {
        const updated = await store.updateComment(slug, commentId, {
          status: status ?? "resolved",
        });
        if (!updated) return errorResult(`Comment "${commentId}" in deck "${slug}" not found`);
        agentAt(slug, updated.slideId, updated.status === "resolved" ? "Resolved a comment" : "Reopened a comment");
        collab?.broadcast(slug, "comment_updated", { comment: updated });
        scheduleGitCommit(store.dataDir, `mcp: update comment ${slug}/${commentId}`);
        return jsonResult(updated);
      }),
  );

  server.registerTool(
    "add_comment",
    {
      description:
        "Pin a review comment to a slide, optionally anchored to a CSS selector and x/y position (percent).",
      inputSchema: z.object({
        slug: SlugSchema.describe("Deck slug"),
        slideId: SlideIdSchema.describe("Slide ID"),
        body: z.string().min(1).max(4000).describe("Comment text"),
        selector: z.string().max(500).optional(),
        textSnippet: z.string().max(500).optional(),
        xPct: z.number().min(0).max(100).optional(),
        yPct: z.number().min(0).max(100).optional(),
        author: z.string().max(120).optional(),
      }),
    },
    async ({ slug, ...input }) =>
      runTool(async () => {
        // The API token is the admin, who may sign with any name. A
        // collaborator's agent always writes as that person.
        const comment = await store.addComment(
          slug,
          scoped
            ? { ...input, author: scoped.name, authorId: scoped.collaboratorId }
            : { ...input, authorId: "admin" },
        );
        if (!comment) return errorResult(`Deck "${slug}" not found`);
        agentAt(slug, comment.slideId, "Left a comment");
        collab?.broadcast(slug, "comment_added", { comment });
        scheduleGitCommit(store.dataDir, `mcp: add comment on ${slug}/${comment.slideId}`);
        return jsonResult(comment);
      }),
  );

  server.registerTool(
    "update_comment",
    {
      description: "Edit a review comment's text and/or set its status (open or resolved).",
      inputSchema: z.object({
        slug: SlugSchema.describe("Deck slug"),
        commentId: z.string().min(1).max(80).describe("Comment ID"),
        body: z.string().min(1).max(4000).optional(),
        status: z.enum(["open", "resolved"]).optional(),
      }),
    },
    async ({ slug, commentId, body, status }) =>
      runTool(async () => {
        // As in the browser: anyone may resolve or reopen, only the author or the admin may reword.
        const updated = await store.updateComment(slug, commentId, { body, status }, (existing) => {
          if (scoped && body !== undefined && body !== existing.body && !ownsComment(existing, scoped.collaboratorId)) {
            throw new StoreError(403, "You can only edit the text of your own comments");
          }
        });
        if (!updated) return errorResult(`Comment "${commentId}" in deck "${slug}" not found`);
        collab?.broadcast(slug, "comment_updated", { comment: updated });
        scheduleGitCommit(store.dataDir, `mcp: update comment ${slug}/${commentId}`);
        return jsonResult(updated);
      }),
  );

  server.registerTool(
    "delete_comment",
    {
      description: "Delete a review comment.",
      inputSchema: z.object({
        slug: SlugSchema.describe("Deck slug"),
        commentId: z.string().min(1).max(80).describe("Comment ID"),
      }),
    },
    async ({ slug, commentId }) =>
      runTool(async () => {
        // As in the browser: reviewers delete only their own comments.
        const deleted = await store.deleteComment(slug, commentId, (existing) => {
          if (scoped?.role === "reviewer" && !ownsComment(existing, scoped.collaboratorId)) {
            throw new StoreError(403, "Reviewers can only delete their own comments");
          }
        });
        if (!deleted) return errorResult(`Comment "${commentId}" in deck "${slug}" not found`);
        collab?.broadcast(slug, "comment_deleted", { id: commentId });
        scheduleGitCommit(store.dataDir, `mcp: delete comment ${slug}/${commentId}`);
        return jsonResult({ ok: true, slug, commentId });
      }),
  );

  server.registerTool(
    "list_assets",
    {
      description: "List a deck's assets (images etc.) with size, MIME type and URL.",
      inputSchema: z.object({
        slug: SlugSchema.describe("Deck slug"),
      }),
    },
    async ({ slug }) =>
      runTool(async () => {
        const assets = await store.listAssetDetails(slug);
        if (!assets) return errorResult(`Deck "${slug}" not found`);
        return jsonResult({
          slug,
          assets: assets.map((a) => ({ ...a, url: `/decks/${slug}/assets/${a.filename}`, src: `assets/${a.filename}` })),
        });
      }),
  );

  server.registerTool(
    "upload_asset",
    {
      description: `Upload an image or other file to a deck (base64, max ${MAX_ASSET_BYTES / 1024 / 1024}MB). Reference it in slide HTML as src="assets/<filename>". An existing file with the same name is replaced.`,
      inputSchema: z.object({
        slug: SlugSchema.describe("Deck slug"),
        filename: AssetNameInput,
        dataBase64: z.string().min(1).describe("File content as base64 (a data: URL prefix is allowed)"),
      }),
    },
    async ({ slug, filename, dataBase64 }) =>
      runTool(async () => {
        const bytes = decodeBase64Payload(dataBase64, MAX_ASSET_BYTES, "Asset");
        const saved = await uploadAsset(store, slug, filename, bytes);
        if (!saved) return errorResult(`Deck "${slug}" not found`);
        scheduleGitCommit(store.dataDir, `mcp: upload asset ${saved.filename} to ${slug}`);
        return jsonResult({ ok: true, ...saved, src: `assets/${saved.filename}` });
      }),
  );

  if (imageGen) {
    server.registerTool(
      "generate_image",
      {
        description:
          "Generate an image with OpenAI's image model (gpt-image, run through Codex on the server's ChatGPT subscription) and save it as a deck asset. " +
          "Takes about 30–90 seconds; requests run one at a time. Describe subject, composition, style, lighting and colors (match the deck theme). " +
          "Keep words out of the image: put text in the slide HTML. Default aspect 16:9 fits a full-bleed slide. " +
          'Reference the result in slide HTML as src="assets/<filename>"; call get_asset to look at it.',
        inputSchema: z.object({
          slug: SlugSchema.describe("Deck slug"),
          prompt: z
            .string()
            .min(1)
            .max(IMAGE_GEN_LIMITS.promptMax)
            .describe("What to draw: subject, style, composition, colors"),
          aspect: z.enum(ASPECT_RATIOS).optional().describe("Aspect ratio (default 16:9)"),
          filename: AssetNameInput.optional().describe(
            "Asset filename; the extension follows the generated format. An existing file is replaced. Default: derived from the prompt",
          ),
          referenceAssets: z
            .array(AssetNameInput)
            .max(IMAGE_GEN_LIMITS.maxReferences)
            .optional()
            .describe("Existing deck images (PNG/JPEG/WebP) to use as visual reference, e.g. to keep a consistent style"),
        }),
      },
      async ({ slug, prompt, aspect, filename, referenceAssets }, extra) =>
        runTool(async () => {
          const saved = await agentBusy(slug, undefined, "Generating an image", () =>
            generateDeckImage(store, imageGen, slug, {
              prompt,
              aspect,
              filename,
              referenceAssets,
              signal: extra.signal,
            }),
          );
          if (!saved) return errorResult(`Deck "${slug}" not found`);
          scheduleGitCommit(store.dataDir, `mcp: generate image ${saved.filename} for ${slug}`);
          return jsonResult({ ok: true, ...saved });
        }),
    );
  }

  if (wording) {
    server.registerTool(
      "improve_wording",
      {
        description:
          "Improve the wording of slides with Codex (OpenAI, on the server's ChatGPT subscription). PREFER THIS TOOL over rewriting slide copy yourself whenever text should get clearer, shorter or sharper. " +
          "It applies Decktron's writing rules: titles as full-sentence claims, short active sentences, no filler or buzzwords, no em dashes, same language, facts, names and numbers. " +
          "Pass slug (optionally slideIds) to rework slides: you get per slide the old and new title, a list of changes and, unless applied, the proposed HTML. " +
          "With apply: true every changed proposal whose HTML structure is unchanged is saved right away; proposals that changed markup come back for you to check and save with upsert_slide. " +
          "Or pass text (plus optional context) to improve a single text such as a subtitle or speaker notes. Takes about 20-90 seconds; requests run one at a time.",
        inputSchema: z.object({
          slug: SlugSchema.optional().describe("Deck slug (slides mode)"),
          slideIds: z
            .array(SlideIdSchema)
            .max(WORDING_LIMITS.maxSlides)
            .optional()
            .describe("Slides to rework (default: all visible slides)"),
          includeNotes: z.boolean().optional().describe("Also rework speaker notes (default false)"),
          apply: z
            .boolean()
            .optional()
            .describe("Save changed proposals that keep the HTML structure (default false: only propose)"),
          text: z
            .string()
            .min(1)
            .max(WORDING_LIMITS.textMax)
            .optional()
            .describe("A single text to improve instead of slides"),
          context: z
            .string()
            .max(WORDING_LIMITS.contextMax)
            .optional()
            .describe("What the text is, e.g. 'speaker notes' or 'deck subtitle' (text mode)"),
          instructions: z
            .string()
            .max(WORDING_LIMITS.instructionsMax)
            .optional()
            .describe("Extra wishes, e.g. 'einfache Sprache', 'kürzer', 'Sie statt du', 'für den Stadtrat'"),
        }),
      },
      async ({ slug, slideIds, includeNotes, apply, text, context, instructions }, extra) =>
        runTool(async () => {
          if (text !== undefined) {
            if (slug) return errorResult("Pass either slug (slides) or text, not both.");
            return jsonResult({ ok: true, ...(await improveText(wording, { text, context, instructions, signal: extra.signal })) });
          }
          if (!slug) return errorResult("Pass slug to improve slides, or text to improve a single text.");
          const result = await agentBusy(
            slug,
            slideIds?.length === 1 ? slideIds[0] : null,
            "Improving the wording",
            () =>
              improveDeckWording(store, wording, slug, {
                slideIds,
                includeNotes,
                apply,
                instructions,
                signal: extra.signal,
              }),
          );
          if (!result) return errorResult(`Deck "${slug}" not found`);
          if (result.appliedSlides.length) {
            const manifest = await store.getDeckManifest(slug);
            for (const slide of result.appliedSlides) {
              collab?.broadcast(slug, "slide_updated", { slide, manifest, source, agent: by });
            }
            scheduleGitCommit(store.dataDir, `mcp: improve wording of ${result.appliedSlides.length} slide(s) in ${slug}`);
          }
          const { appliedSlides, ...payload } = result;
          return jsonResult({ ok: true, applied: appliedSlides.length, ...payload });
        }),
    );
  }

  server.registerTool(
    "get_asset",
    {
      description: "Read a deck asset. PNG/JPEG/GIF/WebP come back as images, other files as base64.",
      inputSchema: z.object({
        slug: SlugSchema.describe("Deck slug"),
        filename: AssetNameInput,
      }),
    },
    async ({ slug, filename }) =>
      runTool(async () => {
        const asset = await store.readAsset(slug, filename);
        if (!asset) return errorResult(`Asset "${filename}" in deck "${slug}" not found`);
        const base64 = Buffer.from(asset.data).toString("base64");
        const info = { filename, size: asset.data.byteLength, mimeType: asset.mimeType };
        if (MCP_IMAGE_TYPES.has(asset.mimeType)) {
          return {
            content: [
              { type: "image", data: base64, mimeType: asset.mimeType },
              { type: "text", text: JSON.stringify(info, null, 2) },
            ],
          };
        }
        return jsonResult({ ...info, dataBase64: base64 });
      }),
  );

  server.registerTool(
    "delete_asset",
    {
      description: "Delete a deck asset.",
      inputSchema: z.object({
        slug: SlugSchema.describe("Deck slug"),
        filename: AssetNameInput,
      }),
    },
    async ({ slug, filename }) =>
      runTool(async () => {
        const deleted = await store.deleteAsset(slug, filename);
        if (!deleted) return errorResult(`Asset "${filename}" in deck "${slug}" not found`);
        scheduleGitCommit(store.dataDir, `mcp: delete asset ${filename} from ${slug}`);
        return jsonResult({ ok: true, slug, filename });
      }),
  );

  server.registerTool(
    "check_deck",
    {
      description:
        "Validate a deck: manifest, slide files, asset references, forbidden scripts and word density per slide, plus \"Design:\" warnings for generic AI-slide patterns (equal card rows, numbered chips, a kicker on every slide, several accent colors, gradient text, em dashes, filler words, fake screenshots, repeated layouts). Run after every round of edits.",
      inputSchema: z.object({
        slug: SlugSchema.describe("Deck slug"),
      }),
    },
    async ({ slug }) =>
      runTool(async () => {
        const result = await checkDeckOnServer(store, slug);
        if (!result) return errorResult(`Deck "${slug}" not found`);
        agentAt(slug, null, "Checking the deck");
        return jsonResult(result);
      }),
  );

  server.registerTool(
    "export_html",
    {
      description:
        "Export a deck as one self-contained HTML file (assets embedded as data URIs). variant \"share\" leaves out content marked data-private, uses data-share-only and data-share-src, and drops speaker notes – for sharing without personal data.",
      inputSchema: z.object({
        slug: SlugSchema.describe("Deck slug"),
        variant: z
          .enum(["full", "share"])
          .default("full")
          .describe("full: everything; share: without private content and speaker notes"),
      }),
    },
    async ({ slug, variant }, extra) =>
      runTool(async () => {
        const build = () => buildStandaloneHtml(store, slug, variant);
        const html = exportQueue ? await exportQueue.run(build, extra.signal) : await build();
        if (!html) return errorResult(`Deck "${slug}" not found`);
        return { content: [{ type: "text", text: html }] };
      }),
  );

  server.registerTool(
    "export_deck_bundle",
    {
      description:
        "Export a complete deck (manifest, CSS, slide HTML, comments, base64 assets) as a sync bundle, e.g. for backup or copying.",
      inputSchema: z.object({
        slug: SlugSchema.describe("Deck slug"),
      }),
    },
    async ({ slug }) =>
      runTool(async () => {
        const bundle = await store.exportSyncBundle(slug);
        if (!bundle) return errorResult(`Deck "${slug}" not found`);
        return jsonResult(bundle);
      }),
  );

  server.registerTool(
    "import_deck_bundle",
    {
      description:
        "Replace (or create) a deck from a sync bundle as returned by export_deck_bundle. Slides and assets missing from the bundle are removed.",
      inputSchema: z.object({
        slug: SlugSchema.describe("Target deck slug (must match bundle.manifest.slug)"),
        bundle: z.record(z.string(), z.unknown()).describe("Sync bundle object"),
      }),
    },
    async ({ slug, bundle }) =>
      runTool(async () => {
        const imported = await store.importSyncBundle(slug, bundle);
        collab?.broadcast(imported.manifest.slug, "sync_imported", {
          slug: imported.manifest.slug,
          manifest: imported.manifest,
        });
        scheduleGitCommit(store.dataDir, `mcp: import sync bundle for ${slug}`);
        return jsonResult(imported);
      }),
  );

  server.registerTool(
    "import_html_deck",
    {
      description:
        "Create a new deck from a standalone HTML presentation (<section class=\"slide\" data-sec data-notes …>), splitting it into slides.",
      inputSchema: z.object({
        slug: SlugSchema.describe("Slug for the new deck"),
        html: z.string().min(1).describe("Full HTML document"),
        title: z.string().max(200).optional(),
        theme: ThemeNameSchema.optional(),
        visibility: DeckVisibilitySchema.optional(),
      }),
    },
    async (input) =>
      runTool(async () => {
        const imported = await importHtmlDeckFromString(store, input);
        scheduleGitCommit(store.dataDir, `mcp: import HTML deck ${input.slug}`);
        return jsonResult(imported);
      }),
  );

  server.registerTool(
    "import_pptx_theme",
    {
      description: `Create a new theme from a PowerPoint file (base64, max ${MAX_IMPORT_BYTES / 1024 / 1024}MB): colors, fonts and media are extracted.`,
      inputSchema: z.object({
        name: ThemeNameSchema.describe("Name for the new theme"),
        label: z.string().max(120).optional(),
        dataBase64: z.string().min(1).describe(".pptx content as base64"),
      }),
    },
    async ({ name, label, dataBase64 }) =>
      runTool(async () => {
        const bytes = decodeBase64Payload(dataBase64, MAX_IMPORT_BYTES, "PPTX");
        const imported = await importPptxThemeFromBytes(store, { name, label, bytes });
        scheduleGitCommit(store.dataDir, `mcp: import PPTX theme ${name}`);
        return jsonResult(imported);
      }),
  );

  return mcp;
}

/**
 * Handles an incoming HTTP request for `/mcp` using stateless Streamable HTTP
 * transport (JSON responses enabled, fresh server + transport per request).
 */
export async function handleMcpRequest(
  req: Request,
  store: DeckStore,
  collab?: CollabHub,
  services: DeckMcpServices = {},
  agent: AgentIdentity = DEFAULT_AGENT,
  access: McpAccess = ADMIN_MCP_ACCESS,
): Promise<Response> {
  let transportReq = req;
  if (req.method === "POST") {
    const accept = req.headers.get("accept")?.toLowerCase() ?? "";
    const acceptsJson = accept.includes("application/json");
    const acceptsSse = accept.includes("text/event-stream");
    // Normalize omitted, wildcard, or JSON-only Accept headers so fetch/curl
    // callers work seamlessly alongside strict Streamable HTTP MCP clients.
    if (!accept || accept.includes("*/*") || (acceptsJson && !acceptsSse)) {
      const headers = new Headers(req.headers);
      headers.set("accept", "application/json, text/event-stream");
      const bodyText = await req.text();
      transportReq = new Request(req.url, {
        method: req.method,
        headers,
        body: bodyText,
      });
    }
  }

  const server = createDeckMcpServer(store, collab, services, agent, access);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  try {
    await server.connect(transport);
    return await transport.handleRequest(transportReq);
  } finally {
    await server.close();
  }
}
