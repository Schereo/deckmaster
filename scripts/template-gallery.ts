/**
 * One image with every library template (its example, fully revealed) in one
 * theme, for judging the library as a whole:
 *
 *   npx tsx scripts/template-gallery.ts [--theme midnight-navy] [--out dir]
 *
 * Renders each template with scripts/template-preview.ts and lays the final
 * frames out in a grid with their ids.
 */
import { execFile } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import puppeteer from "puppeteer";
import { TEMPLATES } from "../src/shared/templates/registry.js";

const run = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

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

const theme = arg("theme") ?? "midnight-navy";
const out = path.resolve(arg("out") ?? path.join(os.tmpdir(), "decktron-template-gallery", theme));
await fs.rm(out, { recursive: true, force: true });
await fs.mkdir(out, { recursive: true });

const cells: Array<{ id: string; frame: string | null; issues: string[] }> = [];
const queue = [...TEMPLATES];
async function worker(): Promise<void> {
  for (let t = queue.shift(); t; t = queue.shift()) {
    const dir = path.join(out, t.id);
    try {
      const { stdout } = await run(
        "npx",
        ["tsx", path.join(ROOT, "scripts/template-preview.ts"), t.id, "--themes", theme, "--variants", "example", "--scale", "0.4", "--out", dir],
        { cwd: ROOT, maxBuffer: 20 * 1024 * 1024 },
      );
      const report = JSON.parse(stdout.slice(stdout.indexOf("{")));
      const frames: string[] = report.report?.[0]?.themes?.[0]?.frames ?? [];
      cells.push({ id: t.id, frame: frames.at(-1) ?? null, issues: report.issues ?? [] });
    } catch (err) {
      cells.push({ id: t.id, frame: null, issues: [String(err).slice(0, 200)] });
    }
  }
}
await Promise.all(Array.from({ length: 4 }, worker));
cells.sort((a, b) => TEMPLATES.findIndex((t) => t.id === a.id) - TEMPLATES.findIndex((t) => t.id === b.id));

const browser = await puppeteer.launch({
  executablePath: findChrome(),
  headless: "shell",
  args: ["--no-sandbox", "--allow-file-access-from-files"],
});
const page = await browser.newPage();
await page.setViewport({ width: 4 * 496 + 16, height: 800, deviceScaleFactor: 1 });
// From a file: a page on about:blank may not show file:// images.
const gridFile = path.join(out, `gallery-${theme}.html`);
await fs.writeFile(
  gridFile,
  `<body style="margin:0;padding:8px;background:#6b6b6b;font:14px system-ui;color:#fff;display:grid;grid-template-columns:repeat(4,488px);gap:8px">${cells
    .map(
      (c) =>
        `<div><div style="margin:2px 0 4px">${c.id}${c.issues.length ? ` <b style="color:#ffd166">(${c.issues.length} issues)</b>` : ""}</div>${
          c.frame ? `<img src="file://${c.frame}" style="width:488px;height:274.5px;display:block">` : `<div style="height:274.5px;background:#333"></div>`
        }</div>`,
    )
    .join("")}</body>`,
);
await page.goto(`file://${gridFile}`, { waitUntil: "load" });
const sheet = path.join(out, `gallery-${theme}.png`);
await page.screenshot({ path: sheet, fullPage: true });
await browser.close();
console.log(JSON.stringify({ theme, sheet, issues: cells.filter((c) => c.issues.length).map((c) => ({ id: c.id, issues: c.issues })) }, null, 2));
