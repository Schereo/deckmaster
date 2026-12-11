/**
 * Renders a library template the way the player shows it, in every theme, and
 * reports what a designer would check: screenshots after the entrance and per
 * click step, content that leaves the safe zone or is clipped, design-lint
 * warnings, and unsafe markup.
 *
 *   npx tsx scripts/template-preview.ts <id> [options]
 *
 *   --themes a,b      themes from data/themes (default: all)
 *   --variants all|example|<label>   which fills (default: all = example + variants)
 *   --fill file.json  render this fill instead
 *   --scale 0.5       screenshot scale (0.5 = 960x540 files)
 *   --mid             also capture a frame 300 ms into the entrance (same as --at 300)
 *   --at 300,800      capture frames this many ms into the entrance
 *   --step-at 250     after each click step, also capture a frame this many ms in
 *   --frame half      blocks only: render the block in a 5fr column beside text (default full)
 *   --out dir         output folder (default: <tmp>/decktron-template-previews/<id>)
 *
 * Prints a JSON report and writes one contact sheet per fill (rows = themes,
 * columns = steps) next to the single frames.
 */
import { build } from "esbuild";
import fs from "node:fs/promises";
import { existsSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer, { type Page } from "puppeteer";
import { pathToFileURL } from "node:url";
import { lintDeckDesign } from "../src/shared/design-lint.js";
import { checkTemplate } from "../src/shared/templates/check.js";
import { type AnyTemplate, renderWith } from "../src/shared/templates/kit.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FONT_HREF =
  "https://fonts.googleapis.com/css2?family=Geist:wght@400..700&family=Geist+Mono:wght@400..600&family=Inter:wght@300;400;500;600;700;800;900&family=JetBrains+Mono:wght@400;500;600;700&family=Lato:wght@300;400;700;900&family=Newsreader:ital,opsz,wght@0,6..72,400;0,6..72,600;0,6..72,700;1,6..72,400&family=Ubuntu:ital,wght@0,300;0,400;0,500;0,700;1,400&display=swap";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function findChrome(): string | undefined {
  if (process.env.CHROME) return process.env.CHROME;
  const base = path.join(os.homedir(), "Library/Caches/ms-playwright");
  if (!existsSync(base)) return undefined;
  for (const dir of readdirSync(base).filter((d) => d.startsWith("chromium_headless_shell")).sort().reverse()) {
    for (const sub of readdirSync(path.join(base, dir))) {
      const exe = path.join(base, dir, sub, "chrome-headless-shell");
      if (existsSync(exe)) return exe;
    }
  }
  return undefined;
}

/** Sample assets the examples may reference as assets/<name> (data/template-samples, as the server has them). */
async function writeSampleAssets(dir: string): Promise<void> {
  await fs.cp(path.join(ROOT, "data/template-samples"), dir, { recursive: true });
}

async function bundleRuntime(): Promise<string> {
  const result = await build({
    stdin: {
      contents: `
        import { buildSlideMarkup } from "./src/client/api.ts";
        import { playSlideAnimations, applySlideStep, getSlideStepCount } from "./src/client/animations.ts";
        window.__dm = { buildSlideMarkup, playSlideAnimations, applySlideStep, getSlideStepCount };
      `,
      resolveDir: ROOT,
      loader: "ts",
    },
    bundle: true,
    format: "iife",
    platform: "browser",
    write: false,
    logLevel: "silent",
  });
  return result.outputFiles[0].text;
}

/** The frame document's own rules (see FRAME_CSS in src/client/slide-frame.ts). */
const FRAME_CSS = `
html, body { display: block !important; margin: 0 !important; padding: 0 !important; width: 1920px !important; height: 1080px !important; overflow: hidden !important; background: transparent !important; }
body > .dm-slide { opacity: 1 !important; visibility: visible !important; transform: none !important; transition: none !important; }
`;

interface Problem {
  kind: "overflow" | "clipped" | "offslide";
  element: string;
  detail: string;
}

async function measure(page: Page): Promise<Problem[]> {
  return page.evaluate(() => {
    const problems: Array<{ kind: "overflow" | "clipped" | "offslide"; element: string; detail: string }> = [];
    const name = (el: Element) =>
      `${el.tagName.toLowerCase()}${el.classList.length ? "." + [...el.classList].slice(0, 3).join(".") : ""}`;
    const slide = document.querySelector("section.dm-slide") as HTMLElement;
    const skip = (el: Element) =>
      el.closest("[aria-hidden='true'], .bleed, style, .dm-brand, .dm-pageno, .dm-secchip, .dm-w") !== null ||
      ["STYLE", "SCRIPT", "BR"].includes(el.tagName);
    for (const content of Array.from(slide.querySelectorAll<HTMLElement>(".content"))) {
      const box = content.getBoundingClientRect();
      for (const el of Array.from(content.querySelectorAll("*"))) {
        if (skip(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        const out = Math.max(box.left - r.left, r.right - box.right, box.top - r.top, r.bottom - box.bottom);
        if (out > 2) problems.push({ kind: "overflow", element: name(el), detail: `${Math.round(out)}px outside the safe zone (.content)` });
      }
    }
    for (const el of Array.from(slide.querySelectorAll<HTMLElement>("*"))) {
      if (skip(el)) continue;
      const cs = getComputedStyle(el);
      const hides = /(hidden|clip)/.test(cs.overflow + cs.overflowX + cs.overflowY) || cs.textOverflow === "ellipsis";
      if (hides && (el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2) && el.textContent?.trim()) {
        problems.push({ kind: "clipped", element: name(el), detail: `content cut off (${el.scrollWidth}x${el.scrollHeight} in ${el.clientWidth}x${el.clientHeight})` });
      }
      const r = el.getBoundingClientRect();
      if (r.width && (r.right > 1922 || r.bottom > 1082 || r.left < -2 || r.top < -2)) {
        problems.push({ kind: "offslide", element: name(el), detail: "outside the 1920x1080 slide" });
      }
    }
    const seen = new Set<string>();
    return problems.filter((p) => {
      const key = p.kind + p.element;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, 8);
  });
}

/** Pauses every animation (with onlyNew, those the last click started) at `ms` after its start. */
async function seek(page: Page, ms: number, onlyNew: boolean): Promise<void> {
  await page.evaluate(
    async (t, fresh) => {
      const before = (window as unknown as { __dmBefore?: Set<Animation> }).__dmBefore;
      for (const a of document.getAnimations()) {
        if (fresh && before?.has(a)) continue;
        a.pause();
        a.currentTime = t;
      }
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    },
    ms,
    onlyNew,
  );
}

async function resume(page: Page): Promise<void> {
  await page.evaluate(() => document.getAnimations().forEach((a) => a.playState === "paused" && a.play()));
}

async function settle(page: Page, maxMs: number): Promise<void> {
  await page.evaluate(async (max) => {
    // Ambient motion (float, ken-burns, ...) never ends: wait only for entrances.
    const anims = document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);
    await Promise.race([
      Promise.all(anims.map((a) => a.finished.catch(() => undefined))),
      new Promise((r) => setTimeout(r, max)),
    ]);
    // Counters run on requestAnimationFrame, not CSS: wait until each shows its final text.
    const start = performance.now();
    const counting = () =>
      Array.from(document.querySelectorAll("[data-count-orig]")).some((el) => el.textContent !== el.getAttribute("data-count-orig"));
    while (counting() && performance.now() - start < max) await new Promise((r) => setTimeout(r, 50));
  }, maxMs);
  await new Promise((r) => setTimeout(r, 120));
}

async function main(): Promise<void> {
  const id = process.argv[2];
  if (!id || id.startsWith("--")) throw new Error("Usage: npx tsx scripts/template-preview.ts <template-id> [--themes a,b] [--variants all|example|<label>] [--fill f.json] [--scale 0.5] [--mid] [--out dir]");
  // Only this template's module: others may be half-written while several people work on the library.
  const file = path.join(ROOT, "src/shared/templates/library", `${id}.ts`);
  if (!existsSync(file)) throw new Error(`No template file ${path.relative(ROOT, file)}`);
  const template = (await import(pathToFileURL(file).href)).default as AnyTemplate;
  const checks = checkTemplate(template);

  const out = path.resolve(arg("out") ?? path.join(os.tmpdir(), "decktron-template-previews", id));
  // A run for one fill keeps the sheets of the others.
  if (!arg("variants") && !arg("fill")) await fs.rm(out, { recursive: true, force: true });
  await writeSampleAssets(path.join(out, "assets"));
  const scale = Number(arg("scale") ?? "0.5");
  const atTimes = [
    ...(process.argv.includes("--mid") ? [300] : []),
    ...(arg("at") ?? "").split(",").map(Number).filter((n) => Number.isFinite(n) && n > 0),
  ].sort((a, b) => a - b);
  const stepAt = Number(arg("step-at") ?? "0");
  const frame = arg("frame") === "half" ? "half" : "full";

  const allThemes = readdirSync(path.join(ROOT, "data/themes")).filter((d) => existsSync(path.join(ROOT, "data/themes", d, "theme.css")));
  const themes = arg("themes") ? arg("themes")!.split(",") : allThemes;

  let fills: Array<{ label: string; fill: unknown }>;
  const fillFile = arg("fill");
  if (fillFile) fills = [{ label: "custom", fill: JSON.parse(await fs.readFile(fillFile, "utf8")) }];
  else {
    fills = [{ label: "example", fill: template.example }, ...template.variants];
    const which = arg("variants") ?? "all";
    if (which !== "all") fills = fills.filter((f) => f.label === which);
  }

  const runtime = await bundleRuntime();
  const baseCss = await fs.readFile(path.join(ROOT, "src/client/styles/slide-base.css"), "utf8");
  const browser = await puppeteer.launch({ executablePath: findChrome(), headless: "shell", args: ["--no-sandbox", "--allow-file-access-from-files"] });
  const report: Record<string, unknown>[] = [];
  try {
    const page = await browser.newPage();
    // tsx keeps function names with a __name() helper, which also lands in code run in the page.
    await page.evaluateOnNewDocument("window.__name = (f) => f;");
    await page.setViewport({ width: 1920, height: 1080, deviceScaleFactor: scale });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));

    for (const { label, fill } of fills) {
      const slug = label.replace(/[^a-z0-9-]+/gi, "-").toLowerCase();
      for (const f of readdirSync(out)) if (f.startsWith(`${slug}--`)) await fs.rm(path.join(out, f), { force: true });
      let rendered: { html: string; title?: string };
      try {
        rendered = renderWith(template, fill);
      } catch (err) {
        report.push({ fill: label, error: err instanceof Error ? err.message : String(err) });
        continue;
      }
      const slideHtml =
        template.kind !== "block"
          ? rendered.html
          : frame === "half"
            ? `<div class="content"><h2 class="h2">${template.name} in a half column</h2><div style="flex:1;min-height:0;display:grid;grid-template-columns:7fr 5fr;column-gap:96px;align-items:center"><p class="lead">The block sits in the narrower column of a split, beside text like this, as it would on a slide an agent lays out itself.</p><div style="min-width:0">${rendered.html}</div></div></div>`
            : `<div class="content"><h2 class="h2">${template.name} in a slide of its own</h2><div style="flex:1;min-height:0;display:flex;flex-direction:column;justify-content:center">${rendered.html}</div></div>`;
      const unsafe = [/<script/i, /\son[a-z]+\s*=/i, /javascript:/i].filter((re) => re.test(rendered.html)).map(String);
      const lint = lintDeckDesign([{ id: `${id}/${label}`, html: slideHtml }]);
      const sheetRows: Array<{ theme: string; frames: string[] }> = [];
      const perTheme: Record<string, unknown>[] = [];

      for (const theme of themes) {
        const themeCss = await fs.readFile(path.join(ROOT, "data/themes", theme, "theme.css"), "utf8");
        const htmlFile = path.join(out, `${slug}--${theme}.html`);
        await fs.writeFile(
          htmlFile,
          `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="${FONT_HREF}">` +
            `<style>${baseCss}</style><style>${FRAME_CSS}</style><style>${themeCss}</style></head>` +
            `<body class="dm-deck"><script>${runtime}</script></body></html>`,
        );
        await page.goto(`file://${htmlFile}`, { waitUntil: "load" });
        await page.evaluate(
          (html, title) => {
            const dm = (window as unknown as { __dm: any }).__dm;
            const markup = dm.buildSlideMarkup(
              { id: "preview", file: "preview.html", title, html, notes: "", hidden: false, revision: "1" },
              2,
              12,
              { slug: "preview", brand: { name: "Decktron", sublabel: "Template library" }, sections: {} },
              undefined,
            );
            document.body.insertAdjacentHTML("beforeend", markup.replaceAll("/decks/preview/assets/", "assets/"));
          },
          slideHtml,
          rendered.title ?? template.name,
        );
        await page.evaluate(async () => {
          await document.fonts.ready;
          await Promise.all(Array.from(document.images).map((img) => (img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; }))));
        });

        const frames: string[] = [];
        const shot = async (name: string) => {
          const file = path.join(out, `${slug}--${theme}--${name}.png`);
          await page.screenshot({ path: file });
          frames.push(file);
        };
        const steps: number = await page.evaluate(() => {
          const dm = (window as unknown as { __dm: any }).__dm;
          const slide = document.querySelector("section.dm-slide");
          return dm.playSlideAnimations(slide) === 0 ? dm.getSlideStepCount(slide) : 0;
        });
        // Frames inside a move are exact: every animation is paused at that moment.
        for (const ms of atTimes) {
          await seek(page, ms, false);
          await shot(ms === 300 && process.argv.includes("--mid") ? "mid" : `at${ms}`);
        }
        await resume(page);
        await settle(page, 4000);
        await shot(steps ? "step0" : "final");
        for (let s = 1; s <= steps; s++) {
          await page.evaluate((n) => {
            const w = window as unknown as { __dm: any; __dmBefore: Set<Animation> };
            w.__dmBefore = new Set(document.getAnimations());
            w.__dm.applySlideStep(document.querySelector("section.dm-slide"), n);
          }, s);
          if (stepAt > 0) {
            await seek(page, stepAt, true);
            await shot(`step${s}-at${stepAt}`);
            await resume(page);
          }
          await settle(page, 2500);
          await shot(`step${s}`);
        }
        const problems = await measure(page);
        perTheme.push({ theme, steps, frames, problems });
        sheetRows.push({ theme, frames });
      }

      // Contact sheet: one row per theme, one column per frame.
      const sheet = path.join(out, `${slug}--sheet.png`);
      const cols = Math.max(...sheetRows.map((r) => r.frames.length));
      const cellW = cols > 3 ? 480 : 640;
      const perRow = Math.min(cols, 6);
      const lines = Math.ceil(cols / perRow);
      await page.setViewport({ width: perRow * (cellW + 12) + 12, height: sheetRows.length * (lines * (cellW * 0.5625 + 12) + 34) + 12, deviceScaleFactor: 1 });
      await page.setContent(
        `<body style="margin:0;padding:6px;background:#777;font:13px system-ui;color:#fff">${sheetRows
          .map(
            (r) =>
              `<div style="margin:0 0 6px">${r.theme}</div><div style="display:flex;flex-wrap:wrap;gap:12px;margin-bottom:8px;width:${perRow * (cellW + 12)}px">${r.frames
                .map((f) => `<img src="file://${f}" style="width:${cellW}px;height:${cellW * 0.5625}px;display:block">`)
                .join("")}</div>`,
          )
          .join("")}</body>`,
        { waitUntil: "load" },
      );
      await page.screenshot({ path: sheet, fullPage: true });
      await page.setViewport({ width: 1920, height: 1080, deviceScaleFactor: scale });

      report.push({ fill: label, title: rendered.title, chars: rendered.html.length, unsafe, lint, sheet, themes: perTheme });
    }
    if (errors.length) report.push({ pageErrors: errors.slice(0, 5) });
  } finally {
    await browser.close();
  }
  const issues = [...new Set([...checks, ...report.flatMap((r) => [
    ...((r.lint as string[]) ?? []),
    ...((r.unsafe as string[]) ?? []).map((u) => `unsafe markup ${u}`),
    ...(((r.themes as Array<{ theme: string; problems: Problem[] }>) ?? []).flatMap((t) => t.problems.map((p) => `${r.fill}/${t.theme}: ${p.kind} ${p.element}: ${p.detail}`))),
    ...(r.error ? [String(r.error)] : []),
  ])])];
  console.log(JSON.stringify({ id, out, issues, report }, null, 2));
}



main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
