import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  DeckVisibilitySchema,
  SlideIdSchema,
  SlugSchema,
  ThemeNameSchema,
} from "../shared/schema.js";
import { formatCommentsAsMarkdown } from "../shared/utils.js";
import { scheduleGitCommit } from "./git-sync.js";
import { type DeckStore, StoreError } from "./store.js";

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
    if (err instanceof StoreError) {
      return errorResult(err.message);
    }
    return errorResult(err instanceof Error ? err.message : String(err));
  }
}

/**
 * Creates a configured McpServer wired to `store` with DeckMaster's
 * presentation authoring and review tools.
 */
export function createDeckMcpServer(store: DeckStore): McpServer {
  const server = new McpServer({
    name: "deckmaster",
    version: "0.1.0",
  });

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
    "list_decks",
    {
      description: "List all decks in the DeckMaster workspace.",
    },
    async () =>
      runTool(async () => {
        const decks = await store.listDecks();
        const compact = decks.map((d) => ({
          slug: d.slug,
          title: d.title,
          subtitle: d.subtitle,
          author: d.author,
          theme: d.theme,
          visibility: d.visibility,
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
        return jsonResult(deck);
      }),
  );

  server.registerTool(
    "create_deck",
    {
      description: "Create a new presentation deck with starter slides.",
      inputSchema: z.object({
        slug: SlugSchema.describe("Lowercase hyphenated deck slug"),
        title: z.string().min(1).max(200).describe("Deck title"),
        subtitle: z.string().max(500).optional().describe("Optional deck subtitle"),
        theme: ThemeNameSchema.optional().describe("Theme name (defaults to midnight-navy)"),
        visibility: DeckVisibilitySchema.optional().describe(
          "Visibility: public, unlisted, or private",
        ),
      }),
    },
    async ({ slug, title, subtitle, theme, visibility }) =>
      runTool(async () => {
        const created = await store.createDeck({
          slug,
          title,
          subtitle,
          theme,
          visibility,
        });
        scheduleGitCommit(store.dataDir, `mcp: create deck ${slug}`);
        return jsonResult(created);
      }),
  );

  server.registerTool(
    "update_deck_meta",
    {
      description: "Update deck metadata, theme, visibility, tokens, demoBaseUrl, or deck CSS.",
      inputSchema: z.object({
        slug: SlugSchema.describe("Deck slug"),
        title: z.string().min(1).max(200).optional(),
        subtitle: z.string().max(500).optional(),
        theme: ThemeNameSchema.optional(),
        visibility: DeckVisibilitySchema.optional(),
        demoBaseUrl: z.string().max(500).optional(),
        tokens: z.record(z.string(), z.string()).optional(),
        deckCss: z.string().optional().describe("Custom deck-level CSS written to theme.css"),
      }),
    },
    async ({ slug, title, subtitle, theme, visibility, demoBaseUrl, tokens, deckCss }) =>
      runTool(async () => {
        const updated = await store.updateDeckManifest(
          slug,
          { title, subtitle, theme, visibility, demoBaseUrl, tokens },
          deckCss,
        );
        if (!updated) return errorResult(`Deck "${slug}" not found`);
        scheduleGitCommit(store.dataDir, `mcp: update deck ${slug}`);
        return jsonResult(updated);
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
        notes: z.string().max(10000).optional(),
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
        scheduleGitCommit(store.dataDir, `mcp: update comment ${slug}/${commentId}`);
        return jsonResult(updated);
      }),
  );

  return server;
}

/**
 * Handles an incoming HTTP request for `/mcp` using stateless Streamable HTTP
 * transport (JSON responses enabled, fresh server + transport per request).
 */
export async function handleMcpRequest(req: Request, store: DeckStore): Promise<Response> {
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

  const server = createDeckMcpServer(store);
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
