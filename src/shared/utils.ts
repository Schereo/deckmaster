import { formatNotesHtml } from "./notes.js";
import type { DeckManifest, InlineComment, SlideEntry, SlideWithHtml } from "./schema.js";

export function slugify(input: string): string {
  const normalized = input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 62);
  return normalized || "deck";
}

/**
 * Cleans a tag list: trims, collapses inner whitespace, drops empty entries and
 * removes duplicates ignoring case (the first spelling wins).
 */
export function normalizeTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    const tag = String(raw).replace(/\s+/g, " ").trim();
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(tag);
  }
  return result;
}

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function formatCommentsAsMarkdown(
  slug: string,
  comments: InlineComment[],
  slides: SlideEntry[],
): string {
  const openComments = comments.filter((c) => c.status === "open");
  if (openComments.length === 0) {
    return `# Review comments for deck "${slug}"\n\nNo open comments.`;
  }

  const slideById = new Map(slides.map((s, idx) => [s.id, { slide: s, index: idx + 1 }]));
  const lines: string[] = [
    `# Review Feedback for Deck "${slug}" (${openComments.length} open)`,
    "",
  ];

  openComments.forEach((comment, idx) => {
    const info = slideById.get(comment.slideId);
    const slideLabel = info
      ? `Slide ${info.index} (\`slides/${info.slide.file}\` · "${info.slide.title}")`
      : `Slide \`${comment.slideId}\``;

    lines.push(`## Feedback #${idx + 1} (${comment.id})`);
    lines.push(`- **Slide:** ${slideLabel}`);
    if (comment.selector) {
      lines.push(`- **Target Element:** \`${comment.selector}\``);
    }
    if (comment.textSnippet) {
      lines.push(`- **Text Snippet:** "${comment.textSnippet.replace(/\s+/g, " ").trim()}"`);
    }
    if (comment.computedStyles && Object.keys(comment.computedStyles).length > 0) {
      const styleStr = Object.entries(comment.computedStyles)
        .map(([k, v]) => `${k}: ${v}`)
        .join("; ");
      lines.push(`- **Computed Styles:** \`${styleStr}\``);
    }
    lines.push(`- **Author:** ${comment.author} · (${comment.xPct.toFixed(1)}%, ${comment.yPct.toFixed(1)}%)`);
    lines.push(`- **Note:** ${comment.body}`);
    lines.push("");
  });

  return lines.join("\n");
}

export function mimeTypeForFilename(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".woff2")) return "font/woff2";
  if (lower.endsWith(".woff")) return "font/woff";
  if (lower.endsWith(".ttf")) return "font/ttf";
  if (lower.endsWith(".mp4")) return "video/mp4";
  return "application/octet-stream";
}

export const STANDALONE_BASE_CSS = `
/* Share version: hidden in the normal deck; the share version removes the attribute. */
[data-share-only] { display: none !important; }
:root {
  --dm-bg: #0B1830;
  --dm-bg-deep: #071021;
  --dm-ink: #FFFFFF;
  --dm-ink-2: #C8D3E6;
  --dm-ink-3: #8394B5;
  --dm-line: rgba(255, 255, 255, 0.12);
  --dm-card: rgba(255, 255, 255, 0.045);
  --dm-accent: #7DD3FC;
  --dm-accent-2: #E879F9;
  --dm-warn: #FCD34D;
  --dm-sec: var(--dm-accent);
  --dm-radius: 22px;
  --dm-font: "Lato", "Inter", system-ui, -apple-system, sans-serif;
  --dm-display-font: var(--dm-font);
  --dm-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, monospace;
}
* { box-sizing: border-box; }
html, body {
  margin: 0;
  background: var(--dm-bg-deep);
  color: var(--dm-ink);
  font-family: var(--dm-font);
}
body.deck { overflow: hidden; width: 100vw; height: 100vh; }
body.stacked { padding: 36px; display: flex; flex-direction: column; gap: 36px; align-items: center; }
body.stacked .frame {
  width: min(1280px, 100%);
  aspect-ratio: 16 / 9;
  position: relative;
  border-radius: 14px;
  overflow: hidden;
  box-shadow: 0 30px 90px rgba(0,0,0,0.45);
}
body.stacked .frame > .slide {
  position: absolute;
  left: 0;
  top: 0;
  transform-origin: 0 0;
  opacity: 1 !important;
  visibility: visible !important;
  transition: none !important;
}
.stage { position: absolute; width: 1920px; height: 1080px; transform-origin: 0 0; }
.slide {
  position: absolute;
  inset: 0;
  width: 1920px;
  height: 1080px;
  overflow: hidden;
  background: var(--dm-bg);
  color: var(--dm-ink);
  font-family: var(--dm-font);
  opacity: 0;
  visibility: hidden;
  transform: translateY(14px);
  transition: opacity .35s ease, transform .35s ease, visibility 0s linear .35s;
}
.slide.active { opacity: 1; visibility: visible; transform: none; transition: opacity .35s ease, transform .35s ease; }
.slide > * { position: relative; z-index: 1; }
.dm-brand {
  position: absolute; left: 120px; top: 52px; display: flex; align-items: center; gap: 14px;
  font-weight: 900; font-size: 25px; z-index: 5;
}
.dm-brand svg { width: 34px; height: 34px; }
.dm-brand .div { width: 1px; height: 22px; background: var(--dm-line); margin: 0 4px; }
.dm-brand .sub { font-weight: 400; font-size: 20px; color: var(--dm-ink-3); }
.dm-secchip {
  position: absolute; right: 120px; top: 58px; display: flex; align-items: center; gap: 12px;
  font-weight: 700; font-size: 17px; letter-spacing: .18em; text-transform: uppercase; color: var(--dm-sec); z-index: 5;
}
.dm-secchip i { width: 10px; height: 10px; border-radius: 50%; background: var(--dm-sec); box-shadow: 0 0 18px var(--dm-sec); }
.dm-pageno {
  position: absolute; right: 120px; bottom: 46px; font-weight: 700; font-size: 26px;
  line-height: 1; letter-spacing: .1em; font-variant-numeric: tabular-nums; color: var(--dm-ink-3); z-index: 5;
}
.dm-pageno b { color: var(--dm-ink); }
.slide:has([data-chrome="light"]) :is(.dm-brand, .dm-brand .sub, .dm-pageno, .dm-pageno b) { color: #fff; text-shadow: 0 1px 3px rgba(0, 0, 0, 0.45); }
.slide:has([data-chrome="light"]) .dm-brand .div { background: rgba(255, 255, 255, 0.5); }
.slide:has([data-chrome="dark"]) :is(.dm-brand, .dm-brand .sub, .dm-pageno, .dm-pageno b) { color: #11151c; text-shadow: 0 1px 2px rgba(255, 255, 255, 0.5); }
.slide:has([data-chrome="dark"]) .dm-brand .div { background: rgba(17, 21, 28, 0.4); }
.dm-live {
  position: absolute; left: 120px; bottom: 42px; display: inline-flex; align-items: center; gap: 14px;
  padding: 8px 20px 8px 8px; border-radius: 999px; background: var(--dm-card);
  border: 1px solid var(--dm-line); font-size: 21px; color: var(--dm-ink); cursor: pointer; z-index: 5;
}
.dm-live .tag {
  background: var(--dm-warn); color: #0B1830; font-weight: 900; font-size: 14px;
  letter-spacing: .16em; padding: 7px 13px; border-radius: 999px;
}
.dm-live kbd { font-family: var(--dm-mono); font-size: 14px; color: var(--dm-ink-3); border: 1px solid var(--dm-line); border-radius: 6px; padding: 2px 8px; }
.content { position: absolute; left: 120px; right: 120px; top: 160px; bottom: 140px; display: flex; flex-direction: column; }
.fill { margin-top: auto; margin-bottom: auto; }
.kicker { font-weight: 700; font-size: 20px; letter-spacing: .2em; text-transform: uppercase; color: var(--dm-sec); margin: 0 0 18px; }
.h1 { font-family: var(--dm-display-font); font-weight: 900; font-size: 80px; line-height: 1.05; letter-spacing: -.025em; margin: 0; text-wrap: balance; }
.h2 { font-family: var(--dm-display-font); font-weight: 800; font-size: 56px; line-height: 1.1; letter-spacing: -.02em; margin: 0; text-wrap: balance; }
.sub { font-size: 30px; line-height: 1.42; color: var(--dm-ink-2); margin: 22px 0 0; max-width: 1260px; }
.lead { font-size: 28px; line-height: 1.45; color: var(--dm-ink-2); }
.muted { color: var(--dm-ink-3); }
.mono { font-family: var(--dm-mono); }
.card { background: var(--dm-card); border: 1px solid var(--dm-line); border-radius: var(--dm-radius); padding: 40px; }
.chip { display: inline-flex; align-items: center; gap: 8px; border-radius: 999px; padding: 7px 18px; font-weight: 700; font-size: 18px; border: 1px solid var(--dm-line); background: var(--dm-card); color: var(--dm-ink-2); }
.grid-2 { display: grid; grid-template-columns: repeat(2, 1fr); gap: 36px; }
.grid-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 32px; }
.grid-4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 26px; }
.duo { display: grid; grid-template-columns: 1fr 1fr; gap: 56px; align-items: center; height: 100%; }
.split { display: grid; grid-template-columns: 7fr 5fr; gap: 96px; align-items: center; height: 100%; }
.split.reverse { grid-template-columns: 5fr 7fr; }
.split.wide { grid-template-columns: 2fr 3fr; }
.content > * + .split { height: auto; flex: 1; min-height: 0; }
.statement { font-family: var(--dm-display-font); font-weight: 800; font-size: 88px; line-height: 1.05; letter-spacing: -.03em; max-width: 1500px; margin: 0; color: var(--dm-ink); text-wrap: balance; }
.statement em { font-style: normal; color: var(--dm-accent); }
.rules { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.rules > * { padding: 26px 0; border-top: 1px solid var(--dm-line); }
.rules > *:last-child { border-bottom: 1px solid var(--dm-line); }
.rules strong, .rules h3 { display: block; font-size: 34px; line-height: 1.2; font-weight: 800; color: var(--dm-ink); margin: 0 0 8px; }
.rules p { font-size: 25px; line-height: 1.45; color: var(--dm-ink-2); margin: 0; }
.slide > .bleed, .bleed { position: absolute; inset: 0; z-index: 0; }
.bleed > img, .bleed > video { width: 100%; height: 100%; object-fit: cover; display: block; }
.bleed::after { content: ""; position: absolute; inset: 0; background: linear-gradient(90deg, var(--dm-bg) 0%, color-mix(in srgb, var(--dm-bg) 72%, transparent) 36%, transparent 68%); }
.bleed.right::after { background: linear-gradient(270deg, var(--dm-bg) 0%, color-mix(in srgb, var(--dm-bg) 72%, transparent) 36%, transparent 68%); }
.bleed.bottom::after { background: linear-gradient(0deg, var(--dm-bg) 0%, color-mix(in srgb, var(--dm-bg) 64%, transparent) 34%, transparent 62%); }
.bleed.plain::after { display: none; }
.figure { margin: 0; }
.figure img, .figure video { display: block; width: 100%; max-height: 720px; object-fit: cover; border-radius: var(--dm-radius); }
.figure figcaption { font-size: 20px; line-height: 1.4; color: var(--dm-ink-3); margin-top: 14px; }
.figure-placeholder { display: flex; align-items: center; justify-content: center; aspect-ratio: 4 / 3; padding: 48px; border: 2px dashed var(--dm-line); border-radius: var(--dm-radius); font-size: 24px; color: var(--dm-ink-3); text-align: center; }
.stat .v { font-family: var(--dm-display-font); font-weight: 900; font-size: 130px; line-height: .9; letter-spacing: -.04em; color: var(--dm-accent); }
.stat .l { font-size: 28px; font-weight: 700; margin-top: 22px; }
.stat .s { font-size: 22px; color: var(--dm-ink-3); margin-top: 10px; line-height: 1.4; }
.shot { background: #fff; border-radius: 18px; overflow: hidden; box-shadow: 0 40px 90px -30px rgba(0,0,0,.7), 0 0 0 1px var(--dm-line); }
.shot .bar { height: 38px; background: #EEF1F5; border-bottom: 1px solid #DDE2E9; display: flex; align-items: center; gap: 8px; padding: 0 16px; }
.shot .bar i { width: 11px; height: 11px; border-radius: 50%; background: #C9D0DA; display: block; }
.shot .bar span { margin-left: 10px; font: 500 15px var(--dm-mono); color: #6B7686; }
.shot img { display: block; width: 100%; height: auto; }
.notes {
  position: fixed; left: 24px; right: 24px; bottom: 20px; background: rgba(8,14,28,.94); color: #E2E8F0;
  border: 1px solid rgba(255,255,255,.15); border-radius: 14px; padding: 16px 22px; font-size: 17px; line-height: 1.5;
  display: none; z-index: 40;
}
.notes.show { display: block; }
.notes-body { margin-top: 6px; }
.notes-body :is(ul, ol, p, h4) { margin: 0 0 6px; }
.notes-body :is(ul, ol) { padding-left: 1.2em; }
.notes-body h4 { font-size: 12px; letter-spacing: .06em; text-transform: uppercase; opacity: .75; }
body.deck .slide[data-transition="zoom"] { transform: scale(0.95); }
body.deck .slide[data-transition="zoom"].active { transform: none; }
body.deck .slide[data-transition="blur"] { filter: blur(10px); transform: scale(1.015); }
body.deck .slide[data-transition="blur"].active { filter: blur(0); transform: none; }
body.deck .slide[data-transition="slide"] { transform: translateX(48px); }
body.deck .slide[data-transition="slide"].active { transform: none; }
body.deck .slide[data-transition="none"],
body.deck .slide[data-transition="none"].active { transform: none !important; transition: none !important; }
@keyframes dmAnimFade { from { opacity: 0; } to { opacity: 1; } }
@keyframes dmAnimFadeUp { from { opacity: 0; transform: translate3d(0, 32px, 0); } to { opacity: 1; transform: translate3d(0, 0, 0); } }
@keyframes dmAnimFadeDown { from { opacity: 0; transform: translate3d(0, -32px, 0); } to { opacity: 1; transform: translate3d(0, 0, 0); } }
@keyframes dmAnimFadeLeft { from { opacity: 0; transform: translate3d(42px, 0, 0); } to { opacity: 1; transform: translate3d(0, 0, 0); } }
@keyframes dmAnimFadeRight { from { opacity: 0; transform: translate3d(-42px, 0, 0); } to { opacity: 1; transform: translate3d(0, 0, 0); } }
@keyframes dmAnimScaleIn { from { opacity: 0; transform: scale(0.92); } to { opacity: 1; transform: scale(1); } }
@keyframes dmAnimBlurIn { from { opacity: 0; filter: blur(14px); transform: scale(0.98); } to { opacity: 1; filter: blur(0); transform: scale(1); } }
@keyframes dmAnimClipReveal { from { opacity: 0.2; clip-path: inset(-40% 100% -40% -6%); } to { opacity: 1; clip-path: inset(-40% -6% -40% -6%); } }
@keyframes dmAnimClipUp { from { opacity: 0.2; clip-path: inset(100% -6% -40% -6%); } to { opacity: 1; clip-path: inset(-40% -6% -40% -6%); } }
@keyframes dmAnimFlipIn { from { opacity: 0; transform: perspective(1000px) rotateX(16deg) translateY(20px); } to { opacity: 1; transform: perspective(1000px) rotateX(0) translateY(0); } }
@keyframes dmAnimPop { 0% { opacity: 0; transform: scale(0.84); } 70% { opacity: 1; transform: scale(1.03); } 100% { opacity: 1; transform: scale(1); } }
@keyframes dmAnimDraw { from { stroke-dashoffset: var(--dm-path-len, 1000); } to { stroke-dashoffset: 0; } }
@keyframes dmMotionFloat { 0%, 100% { transform: translate3d(0, 0, 0); } 50% { transform: translate3d(0, -10px, 0); } }
@keyframes dmMotionFloatSlow { 0%, 100% { transform: translate3d(0, 0, 0); } 50% { transform: translate3d(0, -6px, 0); } }
@keyframes dmMotionTiltFloat { 0%, 100% { transform: translate3d(0, 0, 0) rotate(0deg); } 50% { transform: translate3d(0, -8px, 0) rotate(-0.7deg); } }
@keyframes dmMotionPulseGlow { 0%, 100% { opacity: 0.78; transform: scale(1); } 50% { opacity: 1; transform: scale(1.045); } }
@keyframes dmMotionBreathe { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.035); } }
@keyframes dmMotionShimmer { 0%, 60% { transform: translateX(-140%) skewX(-18deg); opacity: 0; } 72% { opacity: 0.55; } 100% { transform: translateX(260%) skewX(-18deg); opacity: 0; } }
@keyframes dmMotionFlow { from { stroke-dashoffset: 44; } to { stroke-dashoffset: 0; } }
@keyframes dmMotionOrbit { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
body.deck .slide:not(.dm-anim-play) [data-anim]:not([data-anim="draw"], [data-anim="highlight"], [data-anim="strike"]) { opacity: 0; }
body.deck .slide:not(.dm-anim-play) [data-anim="draw"] path,
body.deck .slide:not(.dm-anim-play) [data-anim="draw"] line,
body.deck .slide:not(.dm-anim-play) [data-anim="draw"] circle,
body.deck .slide:not(.dm-anim-play) [data-anim="draw"] rect,
body.deck .slide:not(.dm-anim-play) [data-anim="draw"] polyline,
body.deck .slide:not(.dm-anim-play) [data-anim="draw"] polygon,
body.deck .slide:not(.dm-anim-play) path[data-anim="draw"],
body.deck .slide:not(.dm-anim-play) line[data-anim="draw"],
body.deck .slide:not(.dm-anim-play) circle[data-anim="draw"],
body.deck .slide:not(.dm-anim-play) rect[data-anim="draw"],
body.deck .slide:not(.dm-anim-play) polyline[data-anim="draw"],
body.deck .slide:not(.dm-anim-play) polygon[data-anim="draw"] {
  stroke-dasharray: var(--dm-path-len, 1000);
  stroke-dashoffset: var(--dm-path-len, 1000);
}
body.deck .slide [data-step]:not(.dm-step-visible) { opacity: 0 !important; pointer-events: none; animation: none !important; }
body.deck .slide [data-step]:not(.dm-step-visible) :is([data-anim], [data-anim] *, .dm-wi) { animation: none !important; }
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-step].dm-step-visible:not([data-anim]) {
  animation: dmAnimFadeUp 520ms var(--dm-anim-ease, cubic-bezier(0.16, 1, 0.3, 1)) 0ms both;
}
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="fade"] { animation: dmAnimFade var(--dm-anim-duration, 620ms) var(--dm-anim-ease, cubic-bezier(0.16, 1, 0.3, 1)) var(--dm-anim-delay, 0ms) both; }
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="fade-up"] { animation: dmAnimFadeUp var(--dm-anim-duration, 680ms) var(--dm-anim-ease, cubic-bezier(0.16, 1, 0.3, 1)) var(--dm-anim-delay, 0ms) both; }
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="fade-down"] { animation: dmAnimFadeDown var(--dm-anim-duration, 680ms) var(--dm-anim-ease, cubic-bezier(0.16, 1, 0.3, 1)) var(--dm-anim-delay, 0ms) both; }
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="fade-left"] { animation: dmAnimFadeLeft var(--dm-anim-duration, 680ms) var(--dm-anim-ease, cubic-bezier(0.16, 1, 0.3, 1)) var(--dm-anim-delay, 0ms) both; }
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="fade-right"] { animation: dmAnimFadeRight var(--dm-anim-duration, 680ms) var(--dm-anim-ease, cubic-bezier(0.16, 1, 0.3, 1)) var(--dm-anim-delay, 0ms) both; }
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="scale-in"] { animation: dmAnimScaleIn var(--dm-anim-duration, 700ms) var(--dm-anim-ease, cubic-bezier(0.16, 1, 0.3, 1)) var(--dm-anim-delay, 0ms) both; }
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="blur-in"] { animation: dmAnimBlurIn var(--dm-anim-duration, 760ms) var(--dm-anim-ease, cubic-bezier(0.16, 1, 0.3, 1)) var(--dm-anim-delay, 0ms) both; }
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="clip-reveal"] { animation: dmAnimClipReveal var(--dm-anim-duration, 760ms) var(--dm-anim-ease, cubic-bezier(0.16, 1, 0.3, 1)) var(--dm-anim-delay, 0ms) both; }
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="clip-up"] { animation: dmAnimClipUp var(--dm-anim-duration, 760ms) var(--dm-anim-ease, cubic-bezier(0.16, 1, 0.3, 1)) var(--dm-anim-delay, 0ms) both; }
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="flip-in"] { animation: dmAnimFlipIn var(--dm-anim-duration, 740ms) var(--dm-anim-ease, cubic-bezier(0.16, 1, 0.3, 1)) var(--dm-anim-delay, 0ms) both; }
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="pop"] { animation: dmAnimPop var(--dm-anim-duration, 560ms) var(--dm-anim-ease, cubic-bezier(0.22, 1.32, 0.36, 1)) var(--dm-anim-delay, 0ms) both; }
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="draw"] path,
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="draw"] line,
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="draw"] circle,
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="draw"] rect,
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="draw"] polyline,
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="draw"] polygon,
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play path[data-anim="draw"],
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play line[data-anim="draw"],
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play circle[data-anim="draw"],
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play rect[data-anim="draw"],
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play polyline[data-anim="draw"],
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play polygon[data-anim="draw"] {
  stroke-dasharray: var(--dm-path-len, 1000);
  animation: dmAnimDraw var(--dm-anim-duration, 1200ms) var(--dm-anim-ease, cubic-bezier(0.16, 1, 0.3, 1)) var(--dm-anim-delay, 120ms) both;
}
@keyframes dmAnimRise { from { opacity: 0; transform: translate3d(0, var(--dm-rise-y, 96px), 0) scale(var(--dm-rise-scale, 0.96)); filter: blur(10px); } 55% { filter: blur(0); } to { opacity: 1; transform: translate3d(0, 0, 0) scale(1); filter: blur(0); } }
@keyframes dmAnimMaskUp { from { opacity: 1; transform: translate3d(0, 100%, 0); clip-path: inset(0 -20% 100% -20%); } to { opacity: 1; transform: translate3d(0, 0, 0); clip-path: inset(-30% -20% -14% -20%); } }
@keyframes dmAnimWord { from { opacity: 0; transform: translate3d(0, 108%, 0) rotate(3deg); } 30% { opacity: 1; } to { opacity: 1; transform: translate3d(0, 0, 0) rotate(0deg); } }
@keyframes dmAnimZoomIn { from { opacity: 0; transform: scale(1.32); filter: blur(16px); } to { opacity: 1; transform: scale(1); filter: blur(0); } }
@keyframes dmAnimHighlight { from { background-size: 0% var(--dm-highlight-height, 0.36em); } to { background-size: 100% var(--dm-highlight-height, 0.36em); } }
@keyframes dmAnimGrowX { from { opacity: 1; transform: scaleX(0); } to { opacity: 1; transform: scaleX(1); } }
@keyframes dmAnimGrowY { from { opacity: 1; transform: scaleY(0); } to { opacity: 1; transform: scaleY(1); } }
@keyframes dmAnimType { from { opacity: 1; clip-path: inset(-20% 100% -20% 0); } to { opacity: 1; clip-path: inset(-20% 0 -20% 0); } }
@keyframes dmAnimSettle { from { opacity: 0; transform: scale(var(--dm-settle-from, 1.1)); filter: blur(6px); } 40% { opacity: 1; } to { opacity: 1; transform: scale(1); filter: blur(0); } }
@keyframes dmAnimClipDown { from { opacity: 0.2; clip-path: inset(-6% -6% 100% -6%); } to { opacity: 1; clip-path: inset(-40% -6% -40% -6%); } }
@keyframes dmAnimClipRevealRight { from { opacity: 0.2; clip-path: inset(-40% -6% -40% 100%); } to { opacity: 1; clip-path: inset(-40% -6% -40% -6%); } }
@keyframes dmAnimStrike { from { background-size: 0% var(--dm-strike-width, 0.08em); } to { background-size: 100% var(--dm-strike-width, 0.08em); } }
@keyframes dmCaretBlink { 0%, 49% { opacity: 1; } 50%, 100% { opacity: 0; } }
@keyframes dmMotionKenBurns { from { scale: 1; translate: 0 0; } to { scale: 1.12; translate: -1.5% -1%; } }
@keyframes dmMotionDrift { 0%, 100% { translate: 0 0; scale: 1; } 33% { translate: 4% -3%; scale: 1.06; } 66% { translate: -3% 2%; scale: 0.97; } }
.slide .dm-w { display: inline-block; overflow-x: visible; overflow-y: clip; padding: 0.06em 0 0.16em; margin: -0.06em 0 -0.16em; }
.slide .dm-wi { display: inline-block; }
.slide :is(.dm-w, .dm-wi) { text-indent: 0; text-decoration: inherit; }
.slide .dm-wg, .slide .dm-wg * { white-space: nowrap; }
.slide [data-anim="grow-x"] { transform-origin: 0 50%; transform-box: fill-box; }
.slide [data-anim="grow-y"] { transform-origin: 50% 100%; transform-box: fill-box; }
.slide [data-anim="grow-x"][data-origin="center"], .slide [data-anim="grow-y"][data-origin="center"] { transform-origin: 50% 50%; }
.slide [data-anim="grow-x"][data-origin="right"] { transform-origin: 100% 50%; }
.slide [data-anim="grow-y"][data-origin="top"] { transform-origin: 50% 0; }
:where(.slide svg [data-anim]:not([data-anim="draw"])) { transform-box: fill-box; transform-origin: center; }
.slide [data-anim="strike"] {
  background-image: linear-gradient(var(--dm-strike, currentColor), var(--dm-strike, currentColor));
  background-repeat: no-repeat; background-position: 0 58%; background-size: 100% var(--dm-strike-width, 0.08em);
  -webkit-box-decoration-break: clone; box-decoration-break: clone;
}
body.deck .slide:not(.dm-anim-play) [data-anim="strike"] { background-size: 0% var(--dm-strike-width, 0.08em); }
.slide [data-anim="type"] { width: fit-content; max-width: 100%; }
.slide [data-caret]::after { content: ""; display: inline-block; width: 0.58em; height: 1.1em; margin-left: 0.14em; vertical-align: -0.18em; background: currentColor; }
.slide [data-anim="highlight"] {
  background-image: linear-gradient(var(--dm-highlight, color-mix(in srgb, var(--dm-accent) 36%, transparent)), var(--dm-highlight, color-mix(in srgb, var(--dm-accent) 36%, transparent)));
  background-repeat: no-repeat; background-position: 0 90%; background-size: 100% var(--dm-highlight-height, 0.36em);
  -webkit-box-decoration-break: clone; box-decoration-break: clone;
}
.slide mark[data-anim="highlight"] { background-color: transparent; color: inherit; }
body.deck .slide:not(.dm-anim-play) [data-anim="highlight"] { background-size: 0% var(--dm-highlight-height, 0.36em); }
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="rise"] { animation: dmAnimRise var(--dm-anim-duration, 980ms) var(--dm-anim-ease, cubic-bezier(0.16, 1, 0.3, 1)) var(--dm-anim-delay, 0ms) both; }
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="mask-up"], :is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="words"]:not(.dm-words) { animation: dmAnimMaskUp var(--dm-anim-duration, 900ms) var(--dm-anim-ease, cubic-bezier(0.16, 1, 0.3, 1)) var(--dm-anim-delay, 0ms) both; }
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="words"].dm-words { animation: none; opacity: 1; }
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="words"].dm-words .dm-wi { animation: dmAnimWord var(--dm-anim-duration, 860ms) var(--dm-anim-ease, cubic-bezier(0.16, 1, 0.3, 1)) calc(var(--dm-anim-delay, 0ms) + var(--dm-wi, 0) * var(--dm-word-stagger, 55ms)) both; }
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="zoom-in"] { animation: dmAnimZoomIn var(--dm-anim-duration, 1100ms) var(--dm-anim-ease, cubic-bezier(0.16, 1, 0.3, 1)) var(--dm-anim-delay, 0ms) both; }
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="highlight"] { animation: dmAnimHighlight var(--dm-anim-duration, 820ms) var(--dm-anim-ease, cubic-bezier(0.65, 0, 0.35, 1)) var(--dm-anim-delay, 400ms) both; }
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="grow-x"] { animation: dmAnimGrowX var(--dm-anim-duration, 1000ms) var(--dm-anim-ease, cubic-bezier(0.16, 1, 0.3, 1)) var(--dm-anim-delay, 0ms) both; }
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="grow-y"] { animation: dmAnimGrowY var(--dm-anim-duration, 1000ms) var(--dm-anim-ease, cubic-bezier(0.16, 1, 0.3, 1)) var(--dm-anim-delay, 0ms) both; }
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="type"] { animation: dmAnimType var(--dm-anim-duration, calc(var(--dm-chars, 24) * 34ms)) steps(calc(var(--dm-chars, 24) + 1), jump-none) var(--dm-anim-delay, 0ms) both; }
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="settle"] { animation: dmAnimSettle var(--dm-anim-duration, 1800ms) var(--dm-anim-ease, cubic-bezier(0.3, 0.1, 0.2, 1)) var(--dm-anim-delay, 0ms) both; }
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="clip-down"] { animation: dmAnimClipDown var(--dm-anim-duration, 760ms) var(--dm-anim-ease, cubic-bezier(0.16, 1, 0.3, 1)) var(--dm-anim-delay, 0ms) both; }
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="clip-reveal"][data-origin="right"] { animation-name: dmAnimClipRevealRight; }
:is(body.deck, body.stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="strike"] { animation: dmAnimStrike var(--dm-anim-duration, 700ms) var(--dm-anim-ease, cubic-bezier(0.65, 0, 0.35, 1)) var(--dm-anim-delay, 300ms) both; }
:is(body.deck, body.stacked:not(.printing)) .slide.active [data-caret]::after { animation: dmCaretBlink 1.05s steps(1, end) infinite; }
.slide [data-focus], .slide [data-focus-group] > * { transition: opacity 0.45s ease, filter 0.45s ease, background-color 0.45s ease, color 0.45s ease, box-shadow 0.45s ease, transform 0.6s cubic-bezier(0.16, 1, 0.3, 1); }
.slide.dm-focusing [data-focus]:not(.dm-focus):not(:has(.dm-focus)):not([data-step]:not(.dm-step-visible)),
.slide.dm-focusing [data-focus-group] > :not(.dm-focus):not(:has(.dm-focus)):not([data-step]:not(.dm-step-visible)) { opacity: var(--dm-focus-dim, 0.24) !important; filter: var(--dm-focus-filter, saturate(0.3)) !important; }
:is(body.deck, body.stacked:not(.printing)) .slide.active [data-motion="ken-burns"] { animation: dmMotionKenBurns 22s ease-in-out infinite alternate; transform-origin: 60% 40%; }
:is(body.deck, body.stacked:not(.printing)) .slide.active [data-motion="drift"] { animation: dmMotionDrift 18s ease-in-out infinite; }
:is(body.deck, body.stacked:not(.printing)) .slide.active [data-motion="float"] { animation: dmMotionFloat 6s ease-in-out infinite; }
:is(body.deck, body.stacked:not(.printing)) .slide.active [data-motion="float-slow"] { animation: dmMotionFloatSlow 9s ease-in-out infinite; }
:is(body.deck, body.stacked:not(.printing)) .slide.active [data-motion="tilt-float"] { animation: dmMotionTiltFloat 7s ease-in-out infinite; }
:is(body.deck, body.stacked:not(.printing)) .slide.active [data-motion="pulse-glow"] { animation: dmMotionPulseGlow 4.8s ease-in-out infinite; }
:is(body.deck, body.stacked:not(.printing)) .slide.active [data-motion="breathe"] { animation: dmMotionBreathe 5.5s ease-in-out infinite; }
:is(body.deck, body.stacked:not(.printing)) .slide.active [data-motion="orbit"] { animation: dmMotionOrbit 24s linear infinite; transform-box: fill-box; transform-origin: center; }
:is(body.deck, body.stacked:not(.printing)) .slide.active [data-motion="flow"] { stroke-dasharray: 12 10; animation: dmMotionFlow 1.5s linear infinite; }
:is(body.deck, body.stacked:not(.printing)) .slide.active [data-motion="shimmer"] { position: relative; overflow: hidden; }
:is(body.deck, body.stacked:not(.printing)) .slide.active [data-motion="shimmer"]::after {
  content: ""; position: absolute; inset: -15% auto -15% 0; width: 38%; pointer-events: none;
  background: linear-gradient(90deg, transparent, rgba(255,255,255,.14), transparent);
  animation: dmMotionShimmer 6s ease-in-out infinite;
}
body.printing .slide [data-anim], body.printing .slide [data-step], body.printing .slide [data-motion], body.printing .slide [data-caret]::after, body.printing .slide [data-anim="draw"] * {
  opacity: 1 !important; transform: none !important; filter: none !important; clip-path: none !important;
  animation: none !important; transition: none !important; stroke-dashoffset: 0 !important;
}
@media (prefers-reduced-motion: reduce) {
  .slide [data-anim], .slide [data-step], .slide [data-motion], .slide .dm-wi, .slide [data-caret]::after,
  .slide [data-motion="shimmer"]::after, .slide [data-anim="draw"] * {
    opacity: 1 !important; transform: none !important; filter: none !important; clip-path: none !important;
    animation: none !important; transition: none !important; stroke-dashoffset: 0 !important; pointer-events: auto !important;
  }
}
@media print {
  @page { size: 1920px 1080px; margin: 0; }
  html, body, body.stacked { background: var(--dm-bg) !important; padding: 0 !important; gap: 0 !important; display: block !important; }
  .notes { display: none !important; }
  body.stacked .frame {
    width: 1920px !important; height: 1080px !important; border-radius: 0 !important;
    box-shadow: none !important; page-break-after: always; break-after: page;
  }
  body.stacked .frame > .slide { transform: none !important; }
  .slide [data-anim], .slide [data-step], .slide [data-motion], .slide [data-anim="draw"] * {
    opacity: 1 !important; transform: none !important; filter: none !important; clip-path: none !important;
    animation: none !important; transition: none !important; stroke-dashoffset: 0 !important;
  }
}
`;

/** A place in slide HTML that refers to a deck asset, to be replaced by the asset's data URI. */
export interface AssetReference {
  /** The asset's filename (relative to the deck's assets/ directory). */
  readonly asset: string;
  /** The text that referred to it, kept when the asset cannot be inlined after all. */
  readonly text: string;
}

export function isAssetReference(part: unknown): part is AssetReference {
  return typeof part === "object" && part !== null && "asset" in part;
}

/** Asset paths the single-pass pattern below can find; anything else is looked for literally. */
const PLAIN_ASSET_PATH = /^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/;

function escapeRegExpLiteral(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Splits every string part at literal occurrences of `patterns` (earliest, then longest, first). */
function splitAtLiterals(
  parts: Array<string | AssetReference>,
  patterns: readonly string[],
  asset: string,
): Array<string | AssetReference> {
  const out: Array<string | AssetReference> = [];
  for (const part of parts) {
    if (typeof part !== "string") {
      out.push(part);
      continue;
    }
    const nextAt = patterns.map((p) => part.indexOf(p));
    let pos = 0;
    for (;;) {
      let best = -1;
      for (let i = 0; i < patterns.length; i++) {
        if (nextAt[i] !== -1 && nextAt[i] < pos) nextAt[i] = part.indexOf(patterns[i], pos);
        if (nextAt[i] === -1) continue;
        if (
          best === -1 ||
          nextAt[i] < nextAt[best] ||
          (nextAt[i] === nextAt[best] && patterns[i].length > patterns[best].length)
        ) {
          best = i;
        }
      }
      if (best === -1) break;
      const at = nextAt[best];
      if (at > pos) out.push(part.slice(pos, at));
      out.push({ asset, text: patterns[best] });
      pos = at + patterns[best].length;
    }
    if (pos < part.length) out.push(part.slice(pos));
  }
  return out;
}

/**
 * Splits `html` at every reference to a deck asset: `assets/<file>`,
 * `./assets/<file>` or `/decks/<slug>/assets/<file>`. Literal text stays a
 * string, each reference becomes an {@link AssetReference}. It is one pass over
 * the slide text, so whatever replaces a reference is never scanned again.
 *
 * `isAsset` says which names exist. A name followed by trailing punctuation
 * (`assets/logo.png.` at the end of a sentence) still counts. Names with
 * characters outside `[a-zA-Z0-9._/-]` (only the local CLI can have them) are
 * passed in `unusualNames` and found literally.
 */
export function splitAssetReferences(
  html: string,
  slug: string,
  isAsset: (name: string) => boolean,
  unusualNames: readonly string[] = [],
): Array<string | AssetReference> {
  let parts: Array<string | AssetReference> = [];
  const pattern = new RegExp(
    `(?:/decks/${escapeRegExpLiteral(slug)}/|\\./)?assets/([a-zA-Z0-9][a-zA-Z0-9._/-]*)`,
    "g",
  );
  let last = 0;
  for (const match of html.matchAll(pattern)) {
    const run = match[1];
    let name = run;
    if (!isAsset(name)) {
      name = run.replace(/[._/-]+$/, "");
      if (!name || !isAsset(name)) continue;
    }
    const start = match.index ?? 0;
    const end = start + match[0].length - (run.length - name.length);
    if (start > last) parts.push(html.slice(last, start));
    parts.push({ asset: name, text: html.slice(start, end) });
    last = end;
  }
  if (last < html.length) parts.push(html.slice(last));
  if (parts.length === 0) parts.push("");

  // Longest names first, so `a b.png` is not taken for a reference to `a b`.
  const unusual = [...unusualNames].sort((a, b) => b.length - a.length);
  for (const name of unusual) {
    parts = splitAtLiterals(
      parts,
      [`/decks/${slug}/assets/${name}`, `./assets/${name}`, `assets/${name}`],
      name,
    );
  }
  return parts;
}

export interface StandaloneHtmlInput {
  manifest: DeckManifest;
  themeCss: string;
  deckCss: string;
  slides: SlideWithHtml[];
}

/**
 * The standalone HTML document as text parts and asset references, in order.
 * Callers replace each reference with the asset's data URI: as one string
 * ({@link buildStandaloneHtmlDocument}) or streamed part by part, so an asset
 * used on many slides is encoded and held in memory once.
 */
export function buildStandaloneHtmlParts(
  input: StandaloneHtmlInput & {
    isAsset: (name: string) => boolean;
    unusualAssetNames?: readonly string[];
  },
): Array<string | AssetReference> {
  const { manifest, themeCss, deckCss, slides, isAsset, unusualAssetNames } = input;
  const visibleSlides = slides.filter((s) => !s.hidden);

  const tokenCss = Object.entries(manifest.tokens)
    .map(([k, v]) => `  ${k}: ${v};`)
    .join("\n");

  const parts: Array<string | AssetReference> = [];
  const head = standaloneHead(manifest, themeCss, tokenCss, deckCss);
  parts.push(head);
  visibleSlides.forEach((slide, idx) => {
    const attrs = [
      `class="slide${idx === 0 ? " active" : ""}"`,
      `data-slide-id="${escapeHtml(slide.id)}"`,
      `data-title="${escapeHtml(slide.title)}"`,
      `data-notes="${escapeHtml(slide.notes || "")}"`,
    ];
    // Formatted here, escaped: the page only shows it, it never builds markup from notes.
    if (slide.notes?.trim()) attrs.push(`data-notes-html="${escapeHtml(formatNotesHtml(slide.notes))}"`);
    if (slide.section) attrs.push(`data-sec="${escapeHtml(slide.section)}"`);
    if (slide.demoUrl) attrs.push(`data-demo="${escapeHtml(slide.demoUrl)}"`);
    if (slide.demoLabel) attrs.push(`data-demo-label="${escapeHtml(slide.demoLabel)}"`);
    parts.push(`${idx > 0 ? "\n\n" : ""}<section ${attrs.join(" ")}>\n`);
    parts.push(...splitAssetReferences(slide.html, manifest.slug, isAsset, unusualAssetNames));
    parts.push("\n</section>");
  });
  parts.push(standaloneTail(manifest));
  return parts;
}

/** Builds the standalone HTML document as one string, inlining `assetDataUris` (filename → data URI). */
export function buildStandaloneHtmlDocument(
  input: StandaloneHtmlInput & { assetDataUris: Record<string, string> },
): string {
  const { assetDataUris } = input;
  const names = Object.keys(assetDataUris);
  const parts = buildStandaloneHtmlParts({
    ...input,
    isAsset: (name) => Object.hasOwn(assetDataUris, name),
    unusualAssetNames: names.filter((name) => !PLAIN_ASSET_PATH.test(name)),
  });
  return parts.map((part) => (typeof part === "string" ? part : assetDataUris[part.asset])).join("");
}

function standaloneHead(manifest: DeckManifest, themeCss: string, tokenCss: string, deckCss: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(manifest.title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;600;700;900&family=Lato:wght@300;400;700;900&family=JetBrains+Mono:wght@400;600&family=Newsreader:opsz,wght@6..72,400;6..72,700&family=Ubuntu:ital,wght@0,300;0,400;0,500;0,700;1,400&display=swap" rel="stylesheet">
<style>
${STANDALONE_BASE_CSS}
${themeCss}
${tokenCss ? `:root {\n${tokenCss}\n}` : ""}
${deckCss}
</style>
</head>
<body class="deck">
<div class="stage" id="stage">
`;
}

function standaloneTail(manifest: DeckManifest): string {
  const brandName = escapeHtml(manifest.brand.name || "Decktron");
  const brandSub = escapeHtml(manifest.brand.sublabel || "");
  const logoSvg = manifest.brand.logoSvg || "";
  const sectionsJson = JSON.stringify(manifest.sections || {});
  const demoBaseJson = JSON.stringify(manifest.demoBaseUrl || "");

  return `
</div>
<div class="notes" id="notes"></div>
<script>
(() => {
  const SECTIONS = ${sectionsJson};
  const DEMO_BASE = ${demoBaseJson};
  const BRAND_NAME = ${JSON.stringify(brandName)};
  const BRAND_SUB = ${JSON.stringify(brandSub)};
  const LOGO_SVG = ${JSON.stringify(logoSvg)};
  const stage = document.getElementById("stage");
  const slides = [...stage.querySelectorAll(".slide")];
  const notes = document.getElementById("notes");
  const total = slides.length;

  const resolveDemoUrl = (slide) => {
    const raw = slide.dataset.demo;
    if (!raw) return null;
    if (/^https?:\\/\\//i.test(raw)) return raw;
    return (localStorage.getItem("dm-demo-base") || DEMO_BASE).replace(/\\/$/, "") + raw;
  };

  slides.forEach((slide, index) => {
    const brand = document.createElement("div");
    brand.className = "dm-brand";
    brand.innerHTML = LOGO_SVG + BRAND_NAME + (BRAND_SUB ? '<span class="div"></span><span class="sub">' + BRAND_SUB + '</span>' : "");
    slide.appendChild(brand);

    const sec = SECTIONS[slide.dataset.sec || ""];
    if (sec) {
      const chip = document.createElement("div");
      chip.className = "dm-secchip";
      chip.innerHTML = "<i></i>" + sec;
      slide.appendChild(chip);
    }
    if (index > 0) {
      const pageno = document.createElement("div");
      pageno.className = "dm-pageno";
      pageno.innerHTML = "<b>" + String(index + 1).padStart(2, "0") + "</b> / " + total;
      slide.appendChild(pageno);
    }
    if (slide.dataset.demo) {
      const live = document.createElement("div");
      live.className = "dm-live";
      live.innerHTML = '<span class="tag">LIVE</span><span>' + (slide.dataset.demoLabel || slide.dataset.demo) + '</span><kbd>D</kbd>';
      live.addEventListener("click", (e) => {
        e.stopPropagation();
        const url = resolveDemoUrl(slide);
        if (url) window.open(url, "decktron-demo");
      });
      slide.appendChild(live);
    }
  });


  const easeMap = {
    spring: "cubic-bezier(0.22, 1.32, 0.36, 1)",
    smooth: "cubic-bezier(0.16, 1, 0.3, 1)",
    snap: "cubic-bezier(0.2, 0.9, 0.25, 1)",
    expo: "cubic-bezier(0.16, 1, 0.3, 1)",
    gentle: "cubic-bezier(0.3, 0.1, 0.2, 1)",
  };
  const parseMs = (raw, fallback) => {
    if (!raw) return fallback;
    const t = String(raw).trim().toLowerCase();
    if (!t) return fallback;
    const v = t.endsWith("ms") ? parseFloat(t.slice(0, -2)) : t.endsWith("s") ? parseFloat(t.slice(0, -1)) * 1000 : parseFloat(t);
    return Number.isFinite(v) && v >= 0 ? Math.round(v) : fallback;
  };
  const reducedMotion = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const activeRafs = new WeakMap();
  const clearSlideRafs = (slide) => {
    const s = activeRafs.get(slide);
    if (s) { s.forEach((id) => cancelAnimationFrame(id)); s.clear(); }
  };
  const prepareSlide = (slide) => {
    slide.querySelectorAll("[data-stagger]").forEach((c) => {
      const step = parseMs(c.getAttribute("data-stagger"), 90);
      const base = parseMs(c.getAttribute("data-delay"), 0);
      const childAnim = c.getAttribute("data-anim-children") || "fade-up";
      let i = 0;
      const svgNs = "http://www.w3.org/2000/svg";
      const childNs = c.namespaceURI === svgNs ? svgNs : "http://www.w3.org/1999/xhtml";
      Array.from(c.children).forEach((ch) => {
        if (!ch.style || ch.namespaceURI !== childNs || ch.matches(".dm-brand,.dm-secchip,.dm-pageno,.dm-live")) return;
        if (!ch.hasAttribute("data-anim")) ch.setAttribute("data-anim", childAnim);
        if (!ch.hasAttribute("data-delay") && !ch.style.getPropertyValue("--dm-anim-delay")) {
          ch.style.setProperty("--dm-anim-delay", (base + i * step) + "ms");
        }
        i++;
      });
    });
    slide.querySelectorAll("[data-anim], [data-step]").forEach((el) => {
      if (el.hasAttribute("data-delay")) el.style.setProperty("--dm-anim-delay", parseMs(el.getAttribute("data-delay"), 0) + "ms");
      if (el.hasAttribute("data-duration")) el.style.setProperty("--dm-anim-duration", parseMs(el.getAttribute("data-duration"), 680) + "ms");
      if (el.hasAttribute("data-ease")) {
        const k = (el.getAttribute("data-ease") || "").trim().toLowerCase();
        el.style.setProperty("--dm-anim-ease", easeMap[k] || el.getAttribute("data-ease"));
      }
    });
    slide.querySelectorAll('[data-anim="draw"] path, [data-anim="draw"] line, [data-anim="draw"] circle, [data-anim="draw"] rect, [data-anim="draw"] polyline, [data-anim="draw"] polygon, path[data-anim="draw"], line[data-anim="draw"], circle[data-anim="draw"], rect[data-anim="draw"], polyline[data-anim="draw"], polygon[data-anim="draw"]').forEach((g) => {
      if (typeof g.getTotalLength === "function") {
        try {
          const len = Math.ceil(g.getTotalLength());
          if (len > 0) g.style.setProperty("--dm-path-len", String(len));
        } catch {}
      }
    });
    slide.querySelectorAll('[data-anim="type"]').forEach((el) => {
      el.style.setProperty("--dm-chars", String(Math.min(240, Math.max(1, (el.textContent || "").trim().length)) + (el.hasAttribute("data-caret") ? 1 : 0)));
    });
    slide.querySelectorAll('[data-anim="words"]').forEach((el) => {
      if (el.classList.contains("dm-words")) return;
      const mkBox = () => {
        const box = document.createElement("span");
        box.className = "dm-w";
        const w = document.createElement("span");
        w.className = "dm-wi";
        box.appendChild(w);
        return box;
      };
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const texts = [];
      for (let n = walker.nextNode(); n; n = walker.nextNode()) texts.push(n);
      const boxes = [];
      texts.forEach((t) => {
        if (t.parentElement && t.parentElement.closest("svg, style, script, [data-count]")) return;
        if (!t.data.trim()) return;
        const frag = document.createDocumentFragment();
        t.data.split(/([ \\t\\n\\r\\f]+)/).forEach((part) => {
          if (!part) return;
          if (!part.trim()) { frag.appendChild(document.createTextNode(part)); return; }
          const box = mkBox();
          box.firstChild.appendChild(document.createTextNode(part));
          frag.appendChild(box);
          boxes.push(box);
        });
        t.replaceWith(frag);
      });
      // Parts of one word that meet across a tag rise together and share a nowrap span.
      const touching = (a, b) => {
        const r = document.createRange();
        r.setStartAfter(a); r.setEndBefore(b);
        const between = r.cloneContents();
        return between.textContent === "" && !between.querySelector("br, img, svg, video, iframe, input, [data-count]");
      };
      const inlineUpTo = (box, common) => {
        for (let p = box.parentElement; p && p !== common; p = p.parentElement) {
          const d = getComputedStyle(p).display;
          if (!d.startsWith("inline") && d !== "contents") return false;
        }
        return true;
      };
      // Formatting that may be cut in two without anyone noticing: no hooks, no box of its own.
      const plainWrapper = (w) => {
        if (w.id || Array.from(w.attributes).some((a) => a.name.startsWith("data-"))) return false;
        const cs = getComputedStyle(w);
        if (cs.display !== "inline" || cs.position !== "static" || cs.backgroundImage !== "none") return false;
        if (!/^(transparent|rgba\\(0, 0, 0, 0\\))$/.test(cs.backgroundColor)) return false;
        if (["paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth", "marginLeft", "marginRight"].some((k) => parseFloat(cs[k]) > 0)) return false;
        return Array.from(w.children).every((c) => c.classList.contains("dm-w") || plainWrapper(c));
      };
      // A plain wrapper that also holds other words is split at the word's edge, so the rest can wrap.
      const isolate = (box, common, before) => {
        let node = box;
        for (let p = box.parentElement; p && p !== common; p = p.parentElement) {
          const outside = [];
          for (let sib = before ? node.previousSibling : node.nextSibling; sib; sib = before ? sib.previousSibling : sib.nextSibling) outside.push(sib);
          if (outside.length) {
            if (!plainWrapper(p)) return;
            const copy = p.cloneNode(false);
            if (before) outside.reverse();
            outside.forEach((n) => copy.appendChild(n));
            p.parentNode.insertBefore(copy, before ? p : p.nextSibling);
          }
          node = p;
        }
      };
      const holdTogether = (first, last) => {
        const r = document.createRange();
        r.setStartBefore(first); r.setEndAfter(last);
        const common = r.commonAncestorContainer;
        if (!inlineUpTo(first, common) || !inlineUpTo(last, common)) return;
        isolate(first, common, true);
        isolate(last, common, false);
        const top = (n) => { while (n.parentNode && n.parentNode !== common) n = n.parentNode; return n; };
        const from = top(first), to = top(last);
        const group = document.createElement("span");
        group.className = "dm-wg";
        common.insertBefore(group, from);
        for (let n = from; n; ) { const next = n.nextSibling; group.appendChild(n); if (n === to) break; n = next; }
      };
      const runs = [];
      boxes.forEach((box) => {
        const run = runs[runs.length - 1];
        if (run && touching(run[run.length - 1], box)) run.push(box);
        else runs.push([box]);
      });
      runs.forEach((run, i) => {
        if (run.length > 1) holdTogether(run[0], run[run.length - 1]);
        run.forEach((box) => box.firstChild.style.setProperty("--dm-wi", String(i)));
      });
      el.classList.add("dm-words");
      const total = el.getAttribute("data-word-total");
      const ws = el.getAttribute("data-word-stagger");
      if (total && runs.length > 1) el.style.setProperty("--dm-word-stagger", Math.round(parseMs(total, 600) / (runs.length - 1)) + "ms");
      else if (ws) el.style.setProperty("--dm-word-stagger", parseMs(ws, 55) + "ms");
    });
  };
  const focusSteps = (raw) => {
    const out = [];
    String(raw || "").split(/[\\s,]+/).forEach((part) => {
      const r = /^(\\d+)-(\\d+)$/.exec(part);
      if (r) { for (let n = +r[1]; n <= Math.min(+r[2], +r[1] + 50); n++) if (n > 0) out.push(n); return; }
      if (/^\\d+$/.test(part) && +part > 0) out.push(+part);
    });
    return out;
  };
  const applyFocus = (slide, stepNum) => {
    let any = false;
    slide.querySelectorAll("[data-focus]").forEach((el) => {
      const on = stepNum > 0 && focusSteps(el.getAttribute("data-focus")).includes(stepNum);
      el.classList.toggle("dm-focus", on);
      if (on) any = true;
    });
    slide.classList.toggle("dm-focusing", any);
  };
  const animateCounts = (root, slide, skipStepped) => {
    const counted = Array.from(root.querySelectorAll("[data-count]"));
    if (root.matches && root.matches("[data-count]")) counted.unshift(root);
    counted.forEach((el) => {
      if (skipStepped && el.closest("[data-step]") && root !== el.closest("[data-step]")) return;
      if (!el.hasAttribute("data-count-orig")) el.setAttribute("data-count-orig", el.textContent || "");
      const orig = el.getAttribute("data-count-orig") || "";
      const raw = el.getAttribute("data-count") || orig;
      const target = parseFloat(raw.replace(/,/g, ""));
      if (!Number.isFinite(target) || reducedMotion) { el.textContent = orig; return; }
      const prefix = el.getAttribute("data-count-prefix") || "";
      const suffix = el.getAttribute("data-count-suffix") || "";
      const decAttr = el.getAttribute("data-count-decimals");
      const dec = decAttr !== null ? (parseInt(decAttr, 10) || 0) : raw.includes(".") ? (raw.split(".")[1] || "").replace(/[^0-9]/g, "").length : 0;
      const grp = orig.includes(",") || el.hasAttribute("data-count-group");
      const fmt = (v) => prefix + (grp ? v.toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec }) : v.toFixed(dec)) + suffix;
      const delay = parseMs(el.getAttribute("data-count-delay") || el.getAttribute("data-delay") || el.style.getPropertyValue("--dm-anim-delay"), 0);
      const dur = Math.max(200, parseMs(el.getAttribute("data-count-duration") || el.getAttribute("data-duration"), 950));
      const startTs = performance.now() + delay;
      let set = activeRafs.get(slide);
      if (!set) { set = new Set(); activeRafs.set(slide, set); }
      el.textContent = fmt(0);
      const tick = (now) => {
        if (now < startTs) { set.add(requestAnimationFrame(tick)); return; }
        const t = Math.min(1, (now - startTs) / dur);
        if (t >= 1) { el.textContent = orig || fmt(target); return; }
        el.textContent = fmt(target * (1 - Math.pow(2, -10 * t)));
        set.add(requestAnimationFrame(tick));
      };
      set.add(requestAnimationFrame(tick));
    });
  };
  const maxSteps = (slide) => {
    let m = 0;
    slide.querySelectorAll("[data-step]").forEach((el) => {
      const n = parseInt(el.getAttribute("data-step") || "", 10);
      if (Number.isFinite(n) && n > m) m = n;
    });
    let f = 0;
    slide.querySelectorAll("[data-focus]").forEach((el) => {
      focusSteps(el.getAttribute("data-focus")).forEach((n) => { if (n > f) f = n; });
    });
    if (f && slide.querySelector("[data-focus-clear]")) f += 1;
    return Math.max(m, f);
  };
  const applyStep = (slide, stepNum, noFocus) => {
    applyFocus(slide, noFocus ? 0 : stepNum);
    slide.querySelectorAll("[data-step]").forEach((el) => {
      const n = parseInt(el.getAttribute("data-step") || "", 10);
      if (!Number.isFinite(n) || n <= 0) return;
      const was = el.classList.contains("dm-step-visible");
      const vis = n <= stepNum;
      el.classList.toggle("dm-step-visible", vis);
      if (vis && !was) animateCounts(el, slide, false);
    });
  };
  const resetSlide = (slide) => {
    clearSlideRafs(slide);
    slide.classList.remove("dm-anim-play");
    applyFocus(slide, 0);
    slide.querySelectorAll("[data-step]").forEach((el) => el.classList.remove("dm-step-visible"));
    slide.querySelectorAll("[data-count-orig]").forEach((el) => { el.textContent = el.getAttribute("data-count-orig") || ""; });
  };
  const playSlide = (slide, revealAll) => {
    resetSlide(slide);
    prepareSlide(slide);
    const step = revealAll ? maxSteps(slide) : 0;
    void slide.offsetWidth;
    slide.classList.add("dm-anim-play");
    applyStep(slide, step, revealAll);
    animateCounts(slide, slide, true);
    return step;
  };
  // Stacked view (?all, ?print, inside a frame): after the helpers it uses are defined.
  const stacked = window.self !== window.top || /[?&](all|print)\\b/.test(location.search);
  const isPrinting = /[?&]print\\b/.test(location.search);
  if (stacked) {
    document.body.classList.remove("deck");
    document.body.classList.add("stacked");
    if (isPrinting) document.body.classList.add("printing");
    stage.style.position = "static";
    stage.style.width = "auto";
    stage.style.height = "auto";
    slides.forEach((slide) => {
      const frame = document.createElement("div");
      frame.className = "frame";
      if (!isPrinting) prepareSlide(slide);
      stage.appendChild(frame);
      frame.appendChild(slide);
    });
    const fitFrames = () => document.querySelectorAll(".frame").forEach((frame) => {
      frame.firstElementChild.style.transform = "scale(" + (frame.clientWidth / 1920) + ")";
    });
    addEventListener("resize", fitFrames);
    fitFrames();
    if (isPrinting) {
      setTimeout(() => print(), 600);
    } else if (typeof IntersectionObserver !== "undefined") {
      const io = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const s = entry.target.firstElementChild;
          if (s && !s.classList.contains("dm-anim-play")) playSlide(s, true);
          io.unobserve(entry.target);
        });
      }, { threshold: 0.18 });
      document.querySelectorAll(".frame").forEach((f) => io.observe(f));
    } else {
      slides.forEach((s) => playSlide(s, true));
    }
    return;
  }
  slides.forEach(prepareSlide);

  const fit = () => {
    const scale = Math.min(innerWidth / 1920, innerHeight / 1080);
    stage.style.transform = "scale(" + scale + ")";
    stage.style.left = ((innerWidth - 1920 * scale) / 2) + "px";
    stage.style.top = ((innerHeight - 1080 * scale) / 2) + "px";
  };
  addEventListener("resize", fit);
  fit();

  let current = 0;
  let currentStep = 0;
  const show = (n, revealAll) => {
    if (total === 0) return;
    const prev = slides[current];
    current = Math.max(0, Math.min(total - 1, n));
    slides.forEach((s, i) => s.classList.toggle("active", i === current));
    const slide = slides[current];
    if (prev && prev !== slide) resetSlide(prev);
    currentStep = playSlide(slide, Boolean(revealAll));
    const url = resolveDemoUrl(slide);
    const count = document.createElement("b");
    count.textContent = (current + 1) + " / " + total;
    const body = document.createElement("div");
    body.className = "notes-body";
    if (slide.dataset.notesHtml) body.innerHTML = slide.dataset.notesHtml;
    else body.textContent = "(no speaker notes)";
    notes.replaceChildren(count, body);
    if (url) {
      const live = document.createElement("div");
      live.style.cssText = "opacity:.75;margin-top:6px";
      live.textContent = "LIVE: " + url;
      notes.append(live);
    }
    history.replaceState(null, "", "#" + (current + 1));
  };
  const stepForward = () => {
    const slide = slides[current];
    if (slide && currentStep < maxSteps(slide)) {
      currentStep++;
      applyStep(slide, currentStep);
      return;
    }
    show(current + 1);
  };
  const stepBackward = () => {
    const slide = slides[current];
    if (slide && currentStep > 0) {
      currentStep--;
      applyStep(slide, currentStep);
      return;
    }
    if (current > 0) show(current - 1, true);
  };

  addEventListener("keydown", (e) => {
    if (["ArrowRight", "PageDown", " ", "Enter"].includes(e.key)) { e.preventDefault(); stepForward(); }
    else if (["ArrowLeft", "PageUp", "Backspace"].includes(e.key)) { e.preventDefault(); stepBackward(); }
    else if (e.key === "Home") show(0);
    else if (e.key === "End") show(total - 1);
    else if (e.key === "n" || e.key === "N") notes.classList.toggle("show");
    else if (e.key === "d" || e.key === "D") { const u = resolveDemoUrl(slides[current]); if (u) window.open(u, "decktron-demo"); }
    else if (e.key === "f" || e.key === "F") (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.());
  });
  stage.addEventListener("click", (e) => {
    if (e.target.closest(".dm-live, a, button, video, audio")) return;
    if (e.clientX > innerWidth / 3) stepForward();
    else stepBackward();
  });
  show((parseInt(location.hash.slice(1), 10) || 1) - 1);
})();
</script>
</body>
</html>`;
}
