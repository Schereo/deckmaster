import type {
  CollaboratorRole,
  DeckBrand,
  DeckManifest,
  DeckSummary,
  DeckVisibility,
  FullDeckPayload,
  InlineComment,
  InviteLocale,
  PresenceUser,
  PublicAdminAgentToken,
  PublicCollaborator,
  SlideWithHtml,
  ThemeManifest,
} from "../shared/schema.js";
import { notesPlainText } from "../shared/notes.js";
import { escapeHtml } from "../shared/utils.js";

export interface AuthStatus {
  authenticated: boolean;
  authConfigured: boolean;
  allowInsecureDev: boolean;
}

export interface CreateDeckInput {
  slug?: string;
  title: string;
  subtitle?: string;
  author?: string;
  theme?: string;
  visibility?: DeckVisibility;
  brand?: Partial<DeckBrand>;
  tags?: string[];
  starterSlides?: boolean;
}

export interface UpdateDeckInput {
  title?: string;
  subtitle?: string;
  author?: string;
  theme?: string;
  visibility?: DeckVisibility;
  regenerateShareToken?: boolean;
  brand?: Partial<DeckBrand>;
  sections?: Record<string, string>;
  demoBaseUrl?: string;
  tokens?: Record<string, string>;
  tags?: string[];
  deckCss?: string;
}

export interface AddSlideInput {
  id?: string;
  title: string;
  html?: string;
  section?: string;
  notes?: string;
  demoUrl?: string;
  demoLabel?: string;
  insertAfterId?: string;
  hidden?: boolean;
}

export interface UpdateSlideInput {
  html?: string;
  title?: string;
  section?: string;
  notes?: string;
  demoUrl?: string;
  demoLabel?: string;
  hidden?: boolean;
  baseRevision?: string;
}

export interface MailStatus {
  configured: boolean;
  provider: "resend" | "smtp" | "none";
  from: string;
}

export interface InviteEmailPreview {
  subject: string;
  html: string;
  text: string;
  mailStatus?: MailStatus;
}

export interface InviteResponse {
  collaborator: PublicCollaborator;
  inviteUrl: string;
  emailSent: boolean;
  mailProvider: "resend" | "smtp" | "none";
  mailError?: string;
  emailPreview: InviteEmailPreview;
}

export interface InviteTokenPreview {
  ok: true;
  slug: string;
  deckTitle: string;
  deckSubtitle: string;
  slideCount: number;
  role: CollaboratorRole;
  email: string;
  name: string;
  invitedBy: string;
  locale: InviteLocale;
  expiresAt: string;
}

export interface AddCommentInput {
  slideId: string;
  selector: string;
  textSnippet: string;
  computedStyles?: Record<string, string>;
  xPct: number;
  yPct: number;
  author?: string;
  body: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(status: number, message: string, body?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

let activeCollabSessionId: string | null = null;

export function setActiveCollabSessionId(sessionId: string | null): void {
  activeCollabSessionId = sessionId;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (activeCollabSessionId && !headers.has("X-Collab-Session")) {
    headers.set("X-Collab-Session", activeCollabSessionId);
  }

  const res = await fetch(url, {
    credentials: "same-origin",
    ...init,
    headers,
  });

  const contentType = res.headers.get("content-type") || "";
  const isJson = contentType.includes("application/json");
  const payload = isJson ? await res.json().catch(() => null) : await res.text().catch(() => "");

  if (!res.ok) {
    const msg =
      (payload &&
        typeof payload === "object" &&
        ("error" in payload || "message" in payload) &&
        String((payload as { error?: unknown; message?: unknown }).error ?? (payload as { message?: unknown }).message)) ||
      (typeof payload === "string" && payload.trim()) ||
      `HTTP ${res.status} ${res.statusText}`;
    throw new ApiError(res.status, msg, payload);
  }

  return payload as T;
}

function tokenQuery(token?: string): string {
  return token ? `?token=${encodeURIComponent(token)}` : "";
}

// ---------- Auth ----------

export function getAuthStatus(): Promise<AuthStatus> {
  return requestJson<AuthStatus>("/api/auth/status");
}

export function login(password: string): Promise<{ ok: true }> {
  return requestJson<{ ok: true }>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ password }),
  });
}

export function logout(): Promise<{ ok: true }> {
  return requestJson<{ ok: true }>("/api/auth/logout", {
    method: "POST",
  });
}

// ---------- Themes ----------

export async function listThemes(): Promise<ThemeManifest[]> {
  const res = await requestJson<{ themes: ThemeManifest[] }>("/api/themes");
  return res.themes;
}

export function getTheme(name: string): Promise<{ manifest: ThemeManifest; css: string }> {
  return requestJson<{ manifest: ThemeManifest; css: string }>(
    `/api/themes/${encodeURIComponent(name)}`,
  );
}

// ---------- Decks ----------

export async function listDecks(): Promise<DeckSummary[]> {
  const res = await requestJson<{ decks: DeckSummary[] }>("/api/decks");
  return res.decks;
}

export async function createDeck(input: CreateDeckInput): Promise<DeckManifest> {
  const res = await requestJson<{ manifest: DeckManifest }>("/api/decks", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return res.manifest;
}

/** Query string with an optional share token and the optional share version. */
export function deckQuery(token?: string, shareVariant = false, extra: string[] = []): string {
  const parts = [...extra];
  if (token) parts.push(`token=${encodeURIComponent(token)}`);
  if (shareVariant) parts.push("variant=share");
  return parts.length ? `?${parts.join("&")}` : "";
}

export function getDeck(slug: string, token?: string, shareVariant = false): Promise<FullDeckPayload> {
  return requestJson<FullDeckPayload>(
    `/api/decks/${encodeURIComponent(slug)}${deckQuery(token, shareVariant)}`,
  );
}

export function updateDeck(
  slug: string,
  patch: UpdateDeckInput,
): Promise<{ manifest: DeckManifest; deckCss: string; themeCss: string }> {
  return requestJson<{ manifest: DeckManifest; deckCss: string; themeCss: string }>(
    `/api/decks/${encodeURIComponent(slug)}`,
    {
      method: "PATCH",
      body: JSON.stringify(patch),
    },
  );
}

export function duplicateDeck(
  slug: string,
  input: { slug: string; title?: string; subtitle?: string },
): Promise<FullDeckPayload> {
  return requestJson<FullDeckPayload>(`/api/decks/${encodeURIComponent(slug)}/duplicate`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function deleteDeck(slug: string): Promise<{ ok: true }> {
  return requestJson<{ ok: true }>(`/api/decks/${encodeURIComponent(slug)}`, {
    method: "DELETE",
  });
}

// ---------- Slides ----------

export async function addSlide(
  slug: string,
  input: AddSlideInput,
): Promise<{ slide: SlideWithHtml; manifest?: DeckManifest }> {
  const raw = await requestJson<
    SlideWithHtml | { slide: SlideWithHtml; manifest?: DeckManifest }
  >(`/api/decks/${encodeURIComponent(slug)}/slides`, {
    method: "POST",
    body: JSON.stringify(input),
  });
  if ("slide" in raw && raw.slide) {
    return raw;
  }
  return { slide: raw as SlideWithHtml };
}

export async function reorderSlides(
  slug: string,
  slideIds: string[],
): Promise<{ manifest?: DeckManifest; slides?: DeckManifest["slides"] }> {
  return requestJson<{ manifest?: DeckManifest; slides?: DeckManifest["slides"] }>(
    `/api/decks/${encodeURIComponent(slug)}/slides/reorder`,
    {
      method: "PUT",
      body: JSON.stringify({ slideIds }),
    },
  );
}

export async function updateSlide(
  slug: string,
  slideId: string,
  patch: UpdateSlideInput,
): Promise<{ slide: SlideWithHtml; manifest?: DeckManifest }> {
  const raw = await requestJson<
    SlideWithHtml | { slide: SlideWithHtml; manifest?: DeckManifest }
  >(`/api/decks/${encodeURIComponent(slug)}/slides/${encodeURIComponent(slideId)}`, {
    method: "PUT",
    body: JSON.stringify(patch),
  });
  if ("slide" in raw && raw.slide) {
    return raw;
  }
  return { slide: raw as SlideWithHtml };
}

export function deleteSlide(
  slug: string,
  slideId: string,
): Promise<{ ok?: boolean; manifest?: DeckManifest }> {
  return requestJson<{ ok?: boolean; manifest?: DeckManifest }>(
    `/api/decks/${encodeURIComponent(slug)}/slides/${encodeURIComponent(slideId)}`,
    {
      method: "DELETE",
    },
  );
}

// ---------- Comments ----------

export async function listComments(slug: string, token?: string): Promise<InlineComment[]> {
  const res = await requestJson<{ comments: InlineComment[] }>(
    `/api/decks/${encodeURIComponent(slug)}/comments${tokenQuery(token)}`,
  );
  return res.comments;
}

export async function addComment(
  slug: string,
  input: AddCommentInput,
  token?: string,
): Promise<InlineComment> {
  const raw = await requestJson<InlineComment | { comment: InlineComment }>(
    `/api/decks/${encodeURIComponent(slug)}/comments${tokenQuery(token)}`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return "comment" in raw && raw.comment ? raw.comment : (raw as InlineComment);
}

export async function updateComment(
  slug: string,
  commentId: string,
  patch: { body?: string; status?: "open" | "resolved" },
  token?: string,
): Promise<InlineComment> {
  const raw = await requestJson<InlineComment | { comment: InlineComment }>(
    `/api/decks/${encodeURIComponent(slug)}/comments/${encodeURIComponent(commentId)}${tokenQuery(token)}`,
    {
      method: "PATCH",
      body: JSON.stringify(patch),
    },
  );
  return "comment" in raw && raw.comment ? raw.comment : (raw as InlineComment);
}

export function deleteComment(
  slug: string,
  commentId: string,
  token?: string,
): Promise<{ ok: true }> {
  return requestJson<{ ok: true }>(
    `/api/decks/${encodeURIComponent(slug)}/comments/${encodeURIComponent(commentId)}${tokenQuery(token)}`,
    {
      method: "DELETE",
    },
  );
}

// ---------- Assets ----------

export function uploadAsset(
  slug: string,
  file: File,
): Promise<{ filename: string; url: string; size: number }> {
  const form = new FormData();
  form.append("file", file);
  return requestJson<{ filename: string; url: string; size: number }>(
    `/api/decks/${encodeURIComponent(slug)}/assets`,
    {
      method: "POST",
      body: form,
    },
  );
}

// ---------- Collaborators, Invites & Presence ----------

export function listCollaborators(
  slug: string,
): Promise<{ collaborators: PublicCollaborator[]; mailStatus: MailStatus }> {
  return requestJson<{ collaborators: PublicCollaborator[]; mailStatus: MailStatus }>(
    `/api/decks/${encodeURIComponent(slug)}/collaborators`,
  );
}

export function previewInviteEmail(
  slug: string,
  input: {
    email?: string;
    name?: string;
    role: CollaboratorRole;
    locale: InviteLocale;
    message?: string;
  },
): Promise<InviteEmailPreview> {
  return requestJson<InviteEmailPreview>(
    `/api/decks/${encodeURIComponent(slug)}/collaborators/preview-email`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

export function inviteCollaborator(
  slug: string,
  input: {
    email: string;
    name?: string;
    role: CollaboratorRole;
    locale: InviteLocale;
    message?: string;
    sendEmail?: boolean;
  },
): Promise<InviteResponse> {
  return requestJson<InviteResponse>(
    `/api/decks/${encodeURIComponent(slug)}/collaborators/invite`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

export function resendCollaboratorInvite(
  slug: string,
  collabId: string,
  input?: { locale?: InviteLocale; message?: string },
): Promise<InviteResponse> {
  return requestJson<InviteResponse>(
    `/api/decks/${encodeURIComponent(slug)}/collaborators/${encodeURIComponent(collabId)}/resend`,
    {
      method: "POST",
      body: JSON.stringify(input ?? {}),
    },
  );
}

export function updateCollaboratorRole(
  slug: string,
  collabId: string,
  role: CollaboratorRole,
): Promise<{ collaborator: PublicCollaborator }> {
  return requestJson<{ collaborator: PublicCollaborator }>(
    `/api/decks/${encodeURIComponent(slug)}/collaborators/${encodeURIComponent(collabId)}`,
    {
      method: "PATCH",
      body: JSON.stringify({ role }),
    },
  );
}

export function revokeCollaborator(slug: string, collabId: string): Promise<{ ok: true; id: string }> {
  return requestJson<{ ok: true; id: string }>(
    `/api/decks/${encodeURIComponent(slug)}/collaborators/${encodeURIComponent(collabId)}`,
    { method: "DELETE" },
  );
}

// ---------- The admin's agent tokens ----------

export function listAdminAgentTokens(): Promise<{ tokens: PublicAdminAgentToken[] }> {
  return requestJson<{ tokens: PublicAdminAgentToken[] }>("/api/agent-tokens");
}

/** A token for one of the admin's agents, shown once. */
export function createAdminAgentToken(name: string): Promise<{ token: string; agentToken: PublicAdminAgentToken }> {
  return requestJson<{ token: string; agentToken: PublicAdminAgentToken }>("/api/agent-tokens", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
}

export function revokeAdminAgentToken(id: string): Promise<{ ok: true }> {
  return requestJson<{ ok: true }>(`/api/agent-tokens/${encodeURIComponent(id)}`, { method: "DELETE" });
}

// ---------- Own AI agent (invited people) ----------

export interface AgentTokenStatus {
  connected: boolean;
  createdAt: string | null;
}

export function getAgentTokenStatus(slug: string): Promise<AgentTokenStatus> {
  return requestJson<AgentTokenStatus>(`/api/decks/${encodeURIComponent(slug)}/agent-token`);
}

/** A new token for the signed-in invitee's agent; replaces (disconnects) an earlier one. Shown once. */
export function createAgentToken(slug: string): Promise<{ token: string; createdAt: string }> {
  return requestJson<{ token: string; createdAt: string }>(`/api/decks/${encodeURIComponent(slug)}/agent-token`, {
    method: "POST",
  });
}

export function revokeAgentToken(slug: string): Promise<{ ok: true }> {
  return requestJson<{ ok: true }>(`/api/decks/${encodeURIComponent(slug)}/agent-token`, { method: "DELETE" });
}

/** Admin: takes an invited person's agent offline without removing the person. */
export function disconnectCollaboratorAgent(slug: string, collabId: string): Promise<{ ok: true }> {
  return requestJson<{ ok: true }>(
    `/api/decks/${encodeURIComponent(slug)}/collaborators/${encodeURIComponent(collabId)}/agent-token`,
    { method: "DELETE" },
  );
}

export function previewInviteToken(slug: string, token: string): Promise<InviteTokenPreview> {
  return requestJson<InviteTokenPreview>(
    `/api/invites/preview?slug=${encodeURIComponent(slug)}&token=${encodeURIComponent(token)}`,
  );
}

export function acceptInviteToken(
  slug: string,
  token: string,
  name?: string,
): Promise<{ ok: true; slug: string; role: CollaboratorRole; redirectUrl: string }> {
  return requestJson<{ ok: true; slug: string; role: CollaboratorRole; redirectUrl: string }>(
    "/api/invites/accept",
    {
      method: "POST",
      body: JSON.stringify({ slug, token, ...(name ? { name } : {}) }),
    },
  );
}

export function sendPresence(
  slug: string,
  payload: {
    sessionId: string;
    slideId?: string | null;
    mode?: "viewing" | "editing";
    /** Milliseconds since the person last used this tab. */
    idleMs?: number;
    /** The tab is in the background. */
    hidden?: boolean;
    leave?: boolean;
  },
): Promise<{ ok: true; users: PresenceUser[]; now?: string }> {
  return requestJson<{ ok: true; users: PresenceUser[]; now?: string }>(
    `/api/decks/${encodeURIComponent(slug)}/collab/presence`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Rewrite relative `assets/<file>` and `./assets/<file>` paths inside slide HTML
 * to authenticated web URLs `/decks/:slug/assets/<file>(?token=...)`.
 */
export function resolveSlideAssetUrls(html: string, slug: string, token?: string): string {
  const suffix = token ? `?token=${encodeURIComponent(token)}` : "";
  const encodedSlug = encodeURIComponent(slug);
  return html.replace(
    /(^|["'(\s,=])(?:\.\/)?assets\/([a-zA-Z0-9][a-zA-Z0-9._-]*)/g,
    (_match, prefix: string, filename: string) =>
      `${prefix}/decks/${encodedSlug}/assets/${filename}${suffix}`,
  );
}

/**
 * Normalize rendered `/decks/:slug/assets/<file>(?token=...)` URLs back to
 * portable `assets/<file>` before persisting slide HTML.
 */
export function normalizeSlideAssetUrls(html: string, slug: string): string {
  const escapedSlug = escapeRegExp(encodeURIComponent(slug));
  const rawSlug = escapeRegExp(slug);
  const slugPattern = escapedSlug === rawSlug ? rawSlug : `(?:${rawSlug}|${escapedSlug})`;
  const originPattern =
    typeof window !== "undefined" && window.location?.origin
      ? `(?:${escapeRegExp(window.location.origin)})?`
      : "";

  const re = new RegExp(
    `${originPattern}\\/decks\\/${slugPattern}\\/assets\\/([a-zA-Z0-9][a-zA-Z0-9._-]*)(?:\\?token=[^"'\\s)]+)?`,
    "g",
  );
  return html.replace(re, (_match, filename: string) => `assets/${filename}`);
}

// ---------- Shared Slide DOM & CSS Utilities ----------

/**
 * The address a slide's demo link opens, or null if there is none or it is not
 * an ordinary web address. Demo URLs are slide metadata that editors can set,
 * and they end up in window.open, where a `javascript:` URL would run with
 * this page's origin. Every caller goes through here, so the check lives here.
 *
 * The result is the parsed, absolute URL, so window.open receives exactly the
 * address that was checked and does not parse the raw text a second time.
 * Callers keep opening it in the named "decktron-demo" window without
 * `noopener`: with it, browsers put each demo in a new browsing context group
 * where the name is not found, and every press of D would open another tab.
 */
export function resolveDemoUrl(
  rawUrl: string | undefined,
  manifestDemoBaseUrl: string | undefined,
): string | null {
  if (!rawUrl) return null;
  let candidate = rawUrl;
  if (!/^https?:\/\//i.test(rawUrl)) {
    const storedBase =
      typeof localStorage !== "undefined" ? localStorage.getItem("dm-demo-base") || "" : "";
    const base = (storedBase || manifestDemoBaseUrl || "").replace(/\/$/, "");
    if (base) candidate = `${base}${rawUrl}`;
  }
  try {
    const here = typeof window !== "undefined" ? window.location.href : "http://localhost/";
    const parsed = new URL(candidate, here);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}

/**
 * Not exported on purpose: the brand logo is editor-supplied SVG markup and is
 * assigned with innerHTML below. That is safe only because the one caller,
 * buildSlideMarkup, passes an element of an inert DOMParser document whose
 * markup then goes into a sandboxed slide frame.
 */
function appendSlideChrome(
  slideEl: HTMLElement,
  slide: Pick<SlideWithHtml, "id" | "title" | "section" | "demoUrl" | "demoLabel" | "notes">,
  index: number,
  total: number,
  manifest: Pick<DeckManifest, "brand" | "sections" | "demoBaseUrl">,
  options: { includePptxNotes?: boolean } = {},
): void {
  // Elements are created in the slide's own document. That is an inert one
  // while the markup is built, so nothing here ever touches the app document.
  const document = slideEl.ownerDocument;
  const brandCfg = manifest.brand || { name: "Decktron", sublabel: "" };
  if (brandCfg.name || brandCfg.sublabel || brandCfg.logoSvg) {
    const brand = document.createElement("div");
    brand.className = "dm-brand";
    brand.setAttribute("contenteditable", "false");
    if (brandCfg.logoSvg) {
      brand.innerHTML = brandCfg.logoSvg;
    }
    if (brandCfg.name) {
      brand.appendChild(document.createTextNode(brandCfg.name));
    }
    if (brandCfg.sublabel) {
      const div = document.createElement("span");
      div.className = "div";
      const sub = document.createElement("span");
      sub.className = "sub";
      sub.textContent = brandCfg.sublabel;
      brand.appendChild(div);
      brand.appendChild(sub);
    }
    slideEl.appendChild(brand);
  }

  const secLabel = slide.section ? manifest.sections?.[slide.section] || slide.section : "";
  if (secLabel) {
    const chip = document.createElement("div");
    chip.className = "dm-secchip";
    chip.setAttribute("contenteditable", "false");
    chip.innerHTML = `<i></i><span>${escapeHtml(secLabel)}</span>`;
    slideEl.appendChild(chip);
  }

  if (index > 0) {
    const pageno = document.createElement("div");
    pageno.className = "dm-pageno";
    pageno.setAttribute("contenteditable", "false");
    pageno.innerHTML = `<b>${String(index + 1).padStart(2, "0")}</b> / ${total}`;
    slideEl.appendChild(pageno);
  }

  if (slide.demoUrl) {
    const live = document.createElement("div");
    live.className = "dm-live";
    live.setAttribute("contenteditable", "false");
    live.innerHTML = `<span class="tag">LIVE</span><span>${escapeHtml(
      slide.demoLabel || slide.demoUrl,
    )}</span><kbd>D</kbd>`;
    slideEl.appendChild(live);
  }

  const pptxNotes = options.includePptxNotes ? notesPlainText(slide.notes) : "";
  if (pptxNotes) {
    const notesTpl = document.createElement("template");
    notesTpl.setAttribute("data-pptx-notes", "");
    notesTpl.content.appendChild(document.createTextNode(pptxNotes));
    slideEl.appendChild(notesTpl);
    slideEl.dataset.pptxNotes = pptxNotes;
  }
}

/**
 * Namespaces `id` attributes declared inside `<svg>` blocks and their local
 * `#ref` / `url(#ref)` references so duplicate non-editable preview slides
 * (filmstrip thumbnails, dashboard cards, overview grid) never collide with
 * `<mask>`, `<marker>`, `<clipPath>`, or `<symbol>` IDs in the active slide.
 */
export function namespaceSvgIds(html: string, prefix: string): string {
  if (!html.includes("<svg")) return html;
  const declaredIds = new Set<string>();
  const svgBlockRe = /<svg\b[\s\S]*?<\/svg>/gi;
  for (const match of html.matchAll(svgBlockRe)) {
    const svgHtml = match[0];
    for (const idMatch of svgHtml.matchAll(/\bid\s*=\s*(?:"([^"]+)"|'([^']+)')/gi)) {
      const idVal = idMatch[1] ?? idMatch[2];
      if (idVal) declaredIds.add(idVal);
    }
  }
  if (declaredIds.size === 0) return html;

  const idSetPattern = Array.from(declaredIds)
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join("|");

  const rewriteBlock = (chunk: string): string => {
    let out = chunk.replace(
      new RegExp(`(\\bid\\s*=\\s*)(["'])(${idSetPattern})\\2`, "gi"),
      (_m, attr: string, quote: string, idVal: string) => `${attr}${quote}${prefix}-${idVal}${quote}`,
    );
    out = out.replace(
      new RegExp(`(\\b(?:xlink:)?href\\s*=\\s*)(["'])#(${idSetPattern})\\2`, "gi"),
      (_m, attr: string, quote: string, idVal: string) => `${attr}${quote}#${prefix}-${idVal}${quote}`,
    );
    out = out.replace(
      new RegExp(`url\\(\\s*(['"]?)#(${idSetPattern})\\1\\s*\\)`, "gi"),
      (_m, quote: string, idVal: string) => `url(${quote}#${prefix}-${idVal}${quote})`,
    );
    return out;
  };

  return html.replace(svgBlockRe, rewriteBlock);
}

export interface SlideMarkupOptions {
  includePptxNotes?: boolean;
}

/**
 * Builds the markup of one slide: its `<section>` root, the authored HTML and
 * the automatic chrome (brand, section chip, page number, demo badge).
 *
 * Authored HTML can carry anything, so it is assembled in an inert document:
 * one made by DOMParser never runs scripts and never loads resources. The
 * result is a string meant for a sandboxed slide frame (see slide-frame.ts).
 * Do not insert it into the app document.
 */
export function buildSlideMarkup(
  slide: SlideWithHtml,
  index: number,
  total: number,
  manifest: Pick<DeckManifest, "slug" | "brand" | "sections" | "demoBaseUrl">,
  token: string | undefined,
  options: SlideMarkupOptions = {},
): string {
  const inert = new DOMParser().parseFromString("<!doctype html><html><body></body></html>", "text/html");
  const el = inert.createElement("section");
  el.className = "dm-slide slide active";
  el.dataset.slideId = slide.id;
  el.dataset.title = slide.title;
  if (slide.section) el.dataset.sec = slide.section;
  if (slide.notes) el.dataset.notes = slide.notes;
  if (slide.demoUrl) el.dataset.demo = slide.demoUrl;
  if (slide.demoLabel) el.dataset.demoLabel = slide.demoLabel;

  el.innerHTML = resolveSlideAssetUrls(slide.html, manifest.slug, token);
  appendSlideChrome(el, slide, index, total, manifest, options);
  return el.outerHTML;
}

export function buildTokenOverrideCss(
  tokens: Record<string, string>,
  selector = ":root",
): string {
  const entries = Object.entries(tokens).filter(
    ([k, v]) => k.startsWith("--") && typeof v === "string" && v.trim() !== "",
  );
  if (entries.length === 0) return "";
  const body = entries.map(([k, v]) => `  ${k}: ${v};`).join("\n");
  return `${selector} {\n${body}\n}`;
}

export function isTextInputTarget(target: EventTarget | null): boolean {
  // Checked by shape, not instanceof: the target may live in a slide frame,
  // whose elements belong to another window.
  const el = target as HTMLElement | null;
  if (!el || el.nodeType !== 1) return false;
  const tag = el.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (el.isContentEditable) return true;
  return Boolean(el.closest("[contenteditable=''], [contenteditable='true']"));
}

export function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  return new Date(ts).toLocaleDateString();
}
