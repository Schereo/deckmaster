import { z } from "zod";

export const RESERVED_SLUGS = new Set([
  "api",
  "mcp",
  "assets",
  "decks",
  "themes",
  "login",
  "logout",
  "health",
  "static",
  "favicon.ico",
]);

export const SlugSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,62}$/, "Slug must be lowercase alphanumeric with hyphens")
  .refine((slug) => !RESERVED_SLUGS.has(slug), "Slug uses a reserved route name");

export const SlideIdSchema = z
  .string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/, "Invalid slide ID");

export const SlideFilenameSchema = z
  .string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*\.html$/, "Invalid slide filename");

export const AssetFilenameSchema = z
  .string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/, "Invalid asset filename");

export const ThemeNameSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,62}$/, "Invalid theme name");

export const DeckVisibilitySchema = z.enum(["public", "unlisted", "private"]);
export type DeckVisibility = z.infer<typeof DeckVisibilitySchema>;

export const CollaboratorRoleSchema = z.enum(["editor", "reviewer"]);
export type CollaboratorRole = z.infer<typeof CollaboratorRoleSchema>;

export const DeckAccessRoleSchema = z.enum(["admin", "editor", "reviewer", "viewer"]);
export type DeckAccessRole = z.infer<typeof DeckAccessRoleSchema>;

export const InviteLocaleSchema = z.enum(["en", "de"]);
export type InviteLocale = z.infer<typeof InviteLocaleSchema>;

export const CollaboratorRecordSchema = z.object({
  id: z.string().min(1).max(80),
  // Empty for an invite link created without an address.
  email: z.union([z.literal(""), z.string().email().max(240)]).default(""),
  name: z.string().max(120).default(""),
  role: CollaboratorRoleSchema,
  color: z.string().max(32).default("#c026d3"),
  tokenHash: z.string().min(16).max(128),
  invitedBy: z.string().max(120).default("Admin"),
  locale: InviteLocaleSchema.default("en"),
  message: z.string().max(1000).default(""),
  createdAt: z.string(),
  expiresAt: z.string(),
  acceptedAt: z.string().optional(),
  lastSeenAt: z.string().optional(),
  revokedAt: z.string().optional(),
  /** Hash of the person's own MCP token (see store.createAgentToken); one per person. */
  agentTokenHash: z.string().min(16).max(128).optional(),
  agentTokenCreatedAt: z.string().optional(),
});
export type CollaboratorRecord = z.infer<typeof CollaboratorRecordSchema>;

export const PublicCollaboratorSchema = CollaboratorRecordSchema.omit({ tokenHash: true, agentTokenHash: true });

/**
 * A token the admin made for one of their own AI agents (store.createAdminAgentToken):
 * full admin access over MCP, shown under its name, revocable one by one.
 */
export const AdminAgentTokenRecordSchema = z.object({
  id: z.string().regex(/^agt_[a-f0-9]{12}$/),
  name: z.string().max(40).default(""),
  tokenHash: z.string().min(16).max(128),
  createdAt: z.string(),
});
export type AdminAgentTokenRecord = z.infer<typeof AdminAgentTokenRecordSchema>;
export const PublicAdminAgentTokenSchema = AdminAgentTokenRecordSchema.omit({ tokenHash: true });
export type PublicAdminAgentToken = z.infer<typeof PublicAdminAgentTokenSchema>;
export type PublicCollaborator = z.infer<typeof PublicCollaboratorSchema>;

export const ActorInfoSchema = z.object({
  actorId: z.string().min(1).max(100),
  name: z.string().min(1).max(120),
  email: z.string().max(240).optional(),
  color: z.string().max(32).default("#0284c7"),
});
export type ActorInfo = z.infer<typeof ActorInfoSchema>;

export const PresenceUserSchema = z.object({
  sessionId: z.string().min(1).max(120),
  actorId: z.string().min(1).max(100),
  name: z.string().min(1).max(120),
  /** Never filled by the server: presence reaches every collaborator, emails are admin-only. */
  email: z.string().max(240).optional(),
  role: z.enum(["admin", "editor", "reviewer"]),
  color: z.string().max(32),
  slideId: SlideIdSchema.nullable().default(null),
  mode: z.enum(["viewing", "editing"]).default("viewing"),
  /** "agent" for an AI agent working over MCP; people have none. Only the server sets it. */
  kind: z.enum(["human", "agent"]).optional(),
  /** What an agent is doing right now, e.g. "Editing slide". Generic on purpose: no slide titles. */
  activity: z.string().max(120).optional(),
  /** For agents: the client program (e.g. "Claude Code") when it is not already the name. */
  client: z.string().max(60).optional(),
  /**
   * When the person last used the page (typed, clicked, scrolled), in server
   * time; for agents, their last tool call. Missing from clients that predate it.
   */
  lastActiveAt: z.string().optional(),
  /** The tab is open but in the background (another tab, a minimized window). */
  hidden: z.boolean().optional(),
  updatedAt: z.string(),
});
export type PresenceUser = z.infer<typeof PresenceUserSchema>;

export const SlideEntrySchema = z.object({
  id: SlideIdSchema,
  file: SlideFilenameSchema,
  title: z.string().min(1).max(200),
  section: z.string().max(100).optional(),
  notes: z.string().max(10000).default(""),
  demoUrl: z.string().max(1000).optional(),
  demoLabel: z.string().max(200).optional(),
  hidden: z.boolean().default(false),
});
export type SlideEntry = z.infer<typeof SlideEntrySchema>;

export const DeckBrandSchema = z.object({
  name: z.string().max(100).default("Decktron"),
  sublabel: z.string().max(120).default(""),
  logoSvg: z.string().max(20000).optional(),
});
export type DeckBrand = z.infer<typeof DeckBrandSchema>;

/** Deck tags are free-form labels for organizing the deck list ("Work", "Talk"). */
export const MAX_DECK_TAGS = 12;
export const MAX_DECK_TAG_LENGTH = 32;
export const DeckTagSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_DECK_TAG_LENGTH, `Tags can be at most ${MAX_DECK_TAG_LENGTH} characters long`)
  .regex(/^[^,\n\r\t]+$/, "Tags cannot contain commas, tabs or line breaks");
export const DeckTagsSchema = z
  .array(DeckTagSchema)
  .max(MAX_DECK_TAGS, `A deck can have at most ${MAX_DECK_TAGS} tags`);

export const DeckManifestSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  slug: SlugSchema,
  title: z.string().min(1).max(200),
  subtitle: z.string().max(500).default(""),
  author: z.string().max(120).default(""),
  theme: ThemeNameSchema.default("midnight-navy"),
  visibility: DeckVisibilitySchema.default("private"),
  shareToken: z.string().max(128).optional(),
  tags: DeckTagsSchema.default([]),
  aspectRatio: z
    .object({
      width: z.number().int().positive().default(1920),
      height: z.number().int().positive().default(1080),
    })
    .default({ width: 1920, height: 1080 }),
  brand: DeckBrandSchema.default({ name: "Decktron", sublabel: "" }),
  sections: z.record(z.string(), z.string()).default({}),
  demoBaseUrl: z.string().max(500).default(""),
  tokens: z.record(z.string(), z.string()).default({}),
  slides: z.array(SlideEntrySchema).default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type DeckManifest = z.infer<typeof DeckManifestSchema>;

/**
 * Bounds for the style hints a comment carries. The editor sends five short
 * properties (fontSize, fontWeight, color, backgroundColor, padding), each well
 * under 64 characters; these limits leave room for several times that.
 */
export const COMMENT_STYLE_LIMITS = Object.freeze({
  maxKeys: 32,
  maxKeyLength: 64,
  maxValueLength: 256,
});

export const CommentStylesSchema = z
  .record(
    z.string().max(COMMENT_STYLE_LIMITS.maxKeyLength),
    z.string().max(COMMENT_STYLE_LIMITS.maxValueLength),
  )
  .refine(
    (styles) => Object.keys(styles).length <= COMMENT_STYLE_LIMITS.maxKeys,
    `A comment can carry at most ${COMMENT_STYLE_LIMITS.maxKeys} computed styles`,
  );

export const InlineCommentSchema = z.object({
  id: z.string().min(1).max(80),
  slideId: SlideIdSchema,
  selector: z.string().max(500).default(""),
  textSnippet: z.string().max(500).default(""),
  // Stored comments from before the bound must keep loading: an oversized
  // value is dropped (it is only a styling hint) instead of failing the deck.
  computedStyles: CommentStylesSchema.optional().catch(undefined),
  xPct: z.number().min(0).max(100).default(50),
  yPct: z.number().min(0).max(100).default(50),
  author: z.string().max(120).default("Admin"),
  /**
   * Who wrote the comment, set by the server: "admin" or the collaborator's
   * id. Ownership checks compare this, never the free-text `author` name.
   * Comments from before this field existed have none.
   */
  authorId: z.string().min(1).max(100).optional(),
  body: z.string().min(1).max(4000),
  status: z.enum(["open", "resolved"]).default("open"),
  createdAt: z.string(),
  resolvedAt: z.string().optional(),
});
export type InlineComment = z.infer<typeof InlineCommentSchema>;

export const ThemeManifestSchema = z.object({
  name: ThemeNameSchema,
  label: z.string().min(1).max(120),
  description: z.string().max(500).default(""),
  colorScheme: z.enum(["dark", "light"]).default("dark"),
  tokens: z.record(z.string(), z.string()).default({}),
  fonts: z.array(z.string()).default([]),
});
export type ThemeManifest = z.infer<typeof ThemeManifestSchema>;

export const DeckSummarySchema = z.object({
  slug: SlugSchema,
  title: z.string(),
  subtitle: z.string(),
  author: z.string(),
  theme: z.string(),
  visibility: DeckVisibilitySchema,
  tags: z.array(z.string()).default([]),
  shareToken: z.string().optional(),
  brand: DeckBrandSchema,
  slideCount: z.number().int().nonnegative(),
  openCommentCount: z.number().int().nonnegative(),
  accessRole: DeckAccessRoleSchema.optional(),
  firstSlideHtml: z.string().optional(),
  themeCss: z.string().optional(),
  deckCss: z.string().optional(),
  tokens: z.record(z.string(), z.string()).default({}),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type DeckSummary = z.infer<typeof DeckSummarySchema>;

export const SlideWithHtmlSchema = SlideEntrySchema.extend({
  html: z.string(),
  revision: z.string().optional(),
});
export type SlideWithHtml = z.infer<typeof SlideWithHtmlSchema>;

export const FullDeckPayloadSchema = z.object({
  manifest: DeckManifestSchema,
  themeManifest: ThemeManifestSchema.optional(),
  themeCss: z.string(),
  deckCss: z.string(),
  slides: z.array(SlideWithHtmlSchema),
  comments: z.array(InlineCommentSchema),
  accessRole: DeckAccessRoleSchema.optional(),
  currentActor: ActorInfoSchema.optional(),
});
export type FullDeckPayload = z.infer<typeof FullDeckPayloadSchema>;

export const SyncBundleSchema = z.object({
  manifest: DeckManifestSchema,
  deckCss: z.string().default(""),
  slides: z.record(z.string(), z.string()),
  comments: z.array(InlineCommentSchema).default([]),
  assets: z.record(z.string(), z.string()).default({}),
});
export type SyncBundle = z.infer<typeof SyncBundleSchema>;
