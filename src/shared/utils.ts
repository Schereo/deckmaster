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
  position: absolute; right: 120px; bottom: 54px; font-weight: 700; font-size: 17px;
  letter-spacing: .14em; color: var(--dm-ink-3); z-index: 5;
}
.dm-pageno b { color: var(--dm-ink); }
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
.h1 { font-family: var(--dm-display-font); font-weight: 900; font-size: 80px; line-height: 1.05; letter-spacing: -.025em; margin: 0; }
.h2 { font-family: var(--dm-display-font); font-weight: 800; font-size: 56px; line-height: 1.1; letter-spacing: -.02em; margin: 0; }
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
@media print {
  @page { size: 1920px 1080px; margin: 0; }
  html, body, body.stacked { background: var(--dm-bg) !important; padding: 0 !important; gap: 0 !important; display: block !important; }
  .notes { display: none !important; }
  body.stacked .frame {
    width: 1920px !important; height: 1080px !important; border-radius: 0 !important;
    box-shadow: none !important; page-break-after: always; break-after: page;
  }
  body.stacked .frame > .slide { transform: none !important; }
}
`;

export function buildStandaloneHtmlDocument(input: {
  manifest: DeckManifest;
  themeCss: string;
  deckCss: string;
  slides: SlideWithHtml[];
  assetDataUris: Record<string, string>;
}): string {
  const { manifest, themeCss, deckCss, slides, assetDataUris } = input;
  const visibleSlides = slides.filter((s) => !s.hidden);

  const tokenCss = Object.entries(manifest.tokens)
    .map(([k, v]) => `  ${k}: ${v};`)
    .join("\n");

  const rewriteAssets = (html: string): string => {
    let out = html;
    for (const [filename, dataUri] of Object.entries(assetDataUris)) {
      const patterns = [
        `assets/${filename}`,
        `./assets/${filename}`,
        `/decks/${manifest.slug}/assets/${filename}`,
      ];
      for (const pat of patterns) {
        out = out.replaceAll(pat, dataUri);
      }
    }
    return out;
  };

  const slidesHtml = visibleSlides
    .map((slide, idx) => {
      const attrs = [
        `class="slide${idx === 0 ? " active" : ""}"`,
        `data-slide-id="${escapeHtml(slide.id)}"`,
        `data-title="${escapeHtml(slide.title)}"`,
        `data-notes="${escapeHtml(slide.notes || "")}"`,
      ];
      if (slide.section) attrs.push(`data-sec="${escapeHtml(slide.section)}"`);
      if (slide.demoUrl) attrs.push(`data-demo="${escapeHtml(slide.demoUrl)}"`);
      if (slide.demoLabel) attrs.push(`data-demo-label="${escapeHtml(slide.demoLabel)}"`);
      return `<section ${attrs.join(" ")}>\n${rewriteAssets(slide.html)}\n</section>`;
    })
    .join("\n\n");

  const brandName = escapeHtml(manifest.brand.name || "DeckMaster");
  const brandSub = escapeHtml(manifest.brand.sublabel || "");
  const logoSvg = manifest.brand.logoSvg || "";
  const sectionsJson = JSON.stringify(manifest.sections || {});
  const demoBaseJson = JSON.stringify(manifest.demoBaseUrl || "");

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
${slidesHtml}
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
        if (url) window.open(url, "deckmaster-demo");
      });
      slide.appendChild(live);
    }
  });

  const stacked = window.self !== window.top || /[?&](all|print)\\b/.test(location.search);
  if (stacked) {
    document.body.classList.remove("deck");
    document.body.classList.add("stacked");
    stage.style.position = "static";
    stage.style.width = "auto";
    stage.style.height = "auto";
    slides.forEach((slide) => {
      const frame = document.createElement("div");
      frame.className = "frame";
      stage.appendChild(frame);
      frame.appendChild(slide);
    });
    const fitFrames = () => document.querySelectorAll(".frame").forEach((frame) => {
      frame.firstElementChild.style.transform = "scale(" + (frame.clientWidth / 1920) + ")";
    });
    addEventListener("resize", fitFrames);
    fitFrames();
    if (/[?&]print\\b/.test(location.search)) setTimeout(() => print(), 600);
    return;
  }

  const fit = () => {
    const scale = Math.min(innerWidth / 1920, innerHeight / 1080);
    stage.style.transform = "scale(" + scale + ")";
    stage.style.left = ((innerWidth - 1920 * scale) / 2) + "px";
    stage.style.top = ((innerHeight - 1080 * scale) / 2) + "px";
  };
  addEventListener("resize", fit);
  fit();

  let current = 0;
  const show = (n) => {
    if (total === 0) return;
    current = Math.max(0, Math.min(total - 1, n));
    slides.forEach((s, i) => s.classList.toggle("active", i === current));
    const slide = slides[current];
    const url = resolveDemoUrl(slide);
    notes.innerHTML = "<b>" + (current + 1) + " / " + total + "</b> · " + (slide.dataset.notes || "(no speaker notes)")
      + (url ? '<div style="opacity:.75;margin-top:6px">LIVE: ' + url + '</div>' : "");
    history.replaceState(null, "", "#" + (current + 1));
  };

  addEventListener("keydown", (e) => {
    if (["ArrowRight", "PageDown", " ", "Enter"].includes(e.key)) { e.preventDefault(); show(current + 1); }
    else if (["ArrowLeft", "PageUp", "Backspace"].includes(e.key)) { e.preventDefault(); show(current - 1); }
    else if (e.key === "Home") show(0);
    else if (e.key === "End") show(total - 1);
    else if (e.key === "n" || e.key === "N") notes.classList.toggle("show");
    else if (e.key === "d" || e.key === "D") { const u = resolveDemoUrl(slides[current]); if (u) window.open(u, "deckmaster-demo"); }
    else if (e.key === "f" || e.key === "F") (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.());
  });
  stage.addEventListener("click", (e) => {
    if (e.target.closest(".dm-live, a, button, video, audio")) return;
    show(e.clientX > innerWidth / 3 ? current + 1 : current - 1);
  });
  show((parseInt(location.hash.slice(1), 10) || 1) - 1);
})();
</script>
</body>
</html>`;
}
