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
  name: z.string().max(100).default("DeckMaster"),
  sublabel: z.string().max(120).default(""),
  logoSvg: z.string().max(20000).optional(),
});
export type DeckBrand = z.infer<typeof DeckBrandSchema>;

export const DeckManifestSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  slug: SlugSchema,
  title: z.string().min(1).max(200),
  subtitle: z.string().max(500).default(""),
  author: z.string().max(120).default(""),
  theme: ThemeNameSchema.default("midnight-navy"),
  visibility: DeckVisibilitySchema.default("private"),
  shareToken: z.string().max(128).optional(),
  aspectRatio: z
    .object({
      width: z.number().int().positive().default(1920),
      height: z.number().int().positive().default(1080),
    })
    .default({ width: 1920, height: 1080 }),
  brand: DeckBrandSchema.default({ name: "DeckMaster", sublabel: "" }),
  sections: z.record(z.string(), z.string()).default({}),
  demoBaseUrl: z.string().max(500).default(""),
  tokens: z.record(z.string(), z.string()).default({}),
  slides: z.array(SlideEntrySchema).default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type DeckManifest = z.infer<typeof DeckManifestSchema>;

export const InlineCommentSchema = z.object({
  id: z.string().min(1).max(80),
  slideId: SlideIdSchema,
  selector: z.string().max(500).default(""),
  textSnippet: z.string().max(500).default(""),
  computedStyles: z.record(z.string(), z.string()).optional(),
  xPct: z.number().min(0).max(100).default(50),
  yPct: z.number().min(0).max(100).default(50),
  author: z.string().max(120).default("Tim"),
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
  shareToken: z.string().optional(),
  brand: DeckBrandSchema,
  slideCount: z.number().int().nonnegative(),
  openCommentCount: z.number().int().nonnegative(),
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
});
export type SlideWithHtml = z.infer<typeof SlideWithHtmlSchema>;

export const FullDeckPayloadSchema = z.object({
  manifest: DeckManifestSchema,
  themeManifest: ThemeManifestSchema.optional(),
  themeCss: z.string(),
  deckCss: z.string(),
  slides: z.array(SlideWithHtmlSchema),
  comments: z.array(InlineCommentSchema),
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
