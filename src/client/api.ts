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
  PublicCollaborator,
  SlideWithHtml,
  ThemeManifest,
} from "../shared/schema.js";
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

export function getDeck(slug: string, token?: string): Promise<FullDeckPayload> {
  return requestJson<FullDeckPayload>(
    `/api/decks/${encodeURIComponent(slug)}${tokenQuery(token)}`,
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
    leave?: boolean;
  },
): Promise<{ ok: true; users: PresenceUser[] }> {
  return requestJson<{ ok: true; users: PresenceUser[] }>(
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

export function resolveDemoUrl(
  rawUrl: string | undefined,
  manifestDemoBaseUrl: string | undefined,
): string | null {
  if (!rawUrl) return null;
  if (/^https?:\/\//i.test(rawUrl)) return rawUrl;
  const storedBase =
    typeof localStorage !== "undefined" ? localStorage.getItem("dm-demo-base") || "" : "";
  const base = (storedBase || manifestDemoBaseUrl || "").replace(/\/$/, "");
  return base ? `${base}${rawUrl}` : rawUrl;
}

export function appendSlideChrome(
  slideEl: HTMLElement,
  slide: Pick<SlideWithHtml, "id" | "title" | "section" | "demoUrl" | "demoLabel" | "notes">,
  index: number,
  total: number,
  manifest: Pick<DeckManifest, "brand" | "sections" | "demoBaseUrl">,
  options: { interactiveLive?: boolean; includePptxNotes?: boolean } = {},
): void {
  const brandCfg = manifest.brand || { name: "DeckMaster", sublabel: "" };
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
    if (options.interactiveLive) {
      live.addEventListener("click", (event) => {
        event.stopPropagation();
        const url = resolveDemoUrl(slide.demoUrl, manifest.demoBaseUrl);
        if (url) window.open(url, "deckmaster-demo");
      });
    }
    slideEl.appendChild(live);
  }

  if (options.includePptxNotes && slide.notes?.trim()) {
    const notesTpl = document.createElement("template");
    notesTpl.setAttribute("data-pptx-notes", "");
    notesTpl.content.appendChild(document.createTextNode(slide.notes.trim()));
    slideEl.appendChild(notesTpl);
    slideEl.dataset.pptxNotes = slide.notes.trim();
  }
}

let svgNamespaceSeq = 0;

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

export function createSlideElement(
  slide: SlideWithHtml,
  index: number,
  total: number,
  manifest: Pick<DeckManifest, "slug" | "brand" | "sections" | "demoBaseUrl">,
  token: string | undefined,
  options: {
    active?: boolean;
    interactiveLive?: boolean;
    includePptxNotes?: boolean;
    namespaceSvgIds?: boolean;
  } = {},
): HTMLElement {
  const el = document.createElement("section");
  el.className = `dm-slide slide${options.active ? " active" : ""}`;
  el.dataset.slideId = slide.id;
  el.dataset.title = slide.title;
  if (slide.section) el.dataset.sec = slide.section;
  if (slide.notes) el.dataset.notes = slide.notes;
  if (slide.demoUrl) el.dataset.demo = slide.demoUrl;
  if (slide.demoLabel) el.dataset.demoLabel = slide.demoLabel;

  let resolvedHtml = resolveSlideAssetUrls(slide.html, manifest.slug, token);
  if (options.namespaceSvgIds) {
    resolvedHtml = namespaceSvgIds(resolvedHtml, `dm-svg-${++svgNamespaceSeq}`);
  }
  el.innerHTML = resolvedHtml;
  appendSlideChrome(el, slide, index, total, manifest, options);
  return el;
}

const DECK_THEME_STYLE_ID = "dm-active-theme-css";
const DECK_TOKENS_STYLE_ID = "dm-active-tokens-css";
const DECK_CUSTOM_STYLE_ID = "dm-active-deck-css";

function upsertHeadStyle(id: string, cssText: string): void {
  let el = document.getElementById(id) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement("style");
    el.id = id;
    document.head.appendChild(el);
  }
  el.textContent = cssText;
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

export function applyDeckStylesToDocument(
  themeCss: string,
  tokens: Record<string, string>,
  deckCss: string,
): void {
  upsertHeadStyle(DECK_THEME_STYLE_ID, themeCss || "");
  upsertHeadStyle(DECK_TOKENS_STYLE_ID, buildTokenOverrideCss(tokens, ":root"));
  upsertHeadStyle(DECK_CUSTOM_STYLE_ID, deckCss || "");
}

export function clearDeckStylesFromDocument(): void {
  for (const id of [DECK_THEME_STYLE_ID, DECK_TOKENS_STYLE_ID, DECK_CUSTOM_STYLE_ID]) {
    document.getElementById(id)?.remove();
  }
}

/**
 * Scope arbitrary theme/deck CSS under `scopeSelector` so multiple deck previews
 * can coexist cleanly on the dashboard without bleeding into UI chrome.
 */
export function scopeCss(css: string, scopeSelector: string): string {
  if (!css.trim()) return "";
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");

  const scopeSelectorList = (rawList: string): string => {
    const parts: string[] = [];
    let current = "";
    let depth = 0;
    let quote: string | null = null;
    for (let i = 0; i < rawList.length; i++) {
      const ch = rawList[i];
      if (quote) {
        current += ch;
        if (ch === quote && rawList[i - 1] !== "\\") quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        current += ch;
        continue;
      }
      if (ch === "(" || ch === "[") depth++;
      else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
      if (ch === "," && depth === 0) {
        parts.push(current.trim());
        current = "";
      } else {
        current += ch;
      }
    }
    if (current.trim()) parts.push(current.trim());

    return parts
      .map((sel) => {
        if (!sel) return "";
        if (/(^|[\s>+~])(:root|html|body)(?=[\s.#[:>+~]|$)/.test(sel)) {
          return sel.replace(
            /(^|[\s>+~])(:root|html|body)(?=[\s.#[:>+~]|$)/g,
            `$1${scopeSelector}`,
          );
        }
        return `${scopeSelector} ${sel}`;
      })
      .filter(Boolean)
      .join(", ");
  };

  const walk = (input: string): string => {
    let out = "";
    let i = 0;
    const len = input.length;

    while (i < len) {
      while (i < len && /\s/.test(input[i])) {
        out += input[i++];
      }
      if (i >= len) break;

      if (input[i] === "@") {
        const atStart = i;
        while (i < len && input[i] !== "{" && input[i] !== ";") {
          if (input[i] === '"' || input[i] === "'") {
            const q = input[i++];
            while (i < len && !(input[i] === q && input[i - 1] !== "\\")) i++;
          }
          i++;
        }
        if (i >= len || input[i] === ";") {
          if (i < len) i++;
          const stmt = input.slice(atStart, i);
          if (!/^@charset\b/i.test(stmt.trim())) out += stmt;
          continue;
        }
        const header = input.slice(atStart, i).trim();
        i++; // skip '{'
        const bodyStart = i;
        let depth = 1;
        let quote: string | null = null;
        while (i < len && depth > 0) {
          const ch = input[i++];
          if (quote) {
            if (ch === quote && input[i - 2] !== "\\") quote = null;
            continue;
          }
          if (ch === '"' || ch === "'") quote = ch;
          else if (ch === "{") depth++;
          else if (ch === "}") depth--;
        }
        const inner = input.slice(bodyStart, i - 1);
        if (/^@(media|supports|layer|container)\b/i.test(header)) {
          out += `${header} {\n${walk(inner)}\n}\n`;
        } else {
          out += `${header} {${inner}}\n`;
        }
        continue;
      }

      const selStart = i;
      let quote: string | null = null;
      while (i < len && input[i] !== "{") {
        const ch = input[i++];
        if (quote) {
          if (ch === quote && input[i - 2] !== "\\") quote = null;
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        }
      }
      if (i >= len) break;
      const rawSelector = input.slice(selStart, i).trim();
      i++; // skip '{'
      const declStart = i;
      let depth = 1;
      quote = null;
      while (i < len && depth > 0) {
        const ch = input[i++];
        if (quote) {
          if (ch === quote && input[i - 2] !== "\\") quote = null;
          continue;
        }
        if (ch === '"' || ch === "'") quote = ch;
        else if (ch === "{") depth++;
        else if (ch === "}") depth--;
      }
      const declarations = input.slice(declStart, i - 1);
      const scopedSel = scopeSelectorList(rawSelector);
      if (scopedSel) {
        out += `${scopedSel} {${declarations}}\n`;
      }
    }

    return out;
  };

  return walk(stripped);
}

export function isTextInputTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  return Boolean(target.closest("[contenteditable=''], [contenteditable='true']"));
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
