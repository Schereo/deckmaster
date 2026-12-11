import { z } from "zod";
import { cls, defineTemplate, line, rich, richLine, scopedStyle, text } from "../kit.js";
import { type CodeLanguage, codeField, codeLanguage, codeTokenCss, highlightLines, parseLineRange } from "../code.js";

/*
 * Layout: an optional headline, then a stage with the code panel on the left,
 * a narrow gap where the connector runs, and the notes column on the right.
 * Everything vertical is known in px at render time (line height, bar,
 * padding, equal note slots), so each step's connector can be drawn from the
 * focused lines to its note without measuring in the browser.
 */
const W = 1680;
const H = 780;
const GAP = 76; // panel to notes; the connector runs here
const PAD_R = 32;
const NOTES_MAX = 620;
const LABEL_LH = 28;

const LANG_NAMES: Record<CodeLanguage, string> = {
  ts: "TypeScript", js: "JavaScript", python: "Python", go: "Go", rust: "Rust", java: "Java", sql: "SQL",
  bash: "Shell", json: "JSON", yaml: "YAML", html: "HTML", css: "CSS", text: "",
};

const css = `
.t-code-walkthrough {
--tint: color-mix(in srgb, var(--dm-accent) 18%, transparent);
& .t-head { font-size: var(--hfs); line-height: 1.1; max-width: 1600px; margin-bottom: var(--hgap); }
& .nb { display: inline-block; }
& .t-stage { position: relative; }
& .t-panel { position: absolute; left: 0; padding: 0; font-size: var(--fs); line-height: var(--lh); white-space: normal; background: var(--dm-bg-deep); color: var(--dm-ink-2); font-variant-ligatures: none; box-shadow: 0 36px 80px -44px rgba(0, 0, 0, .5); }
& .t-bar { display: flex; height: var(--bar); font-size: 19px; line-height: calc(var(--bar) - 1px); background: color-mix(in srgb, var(--dm-ink) 6%, var(--dm-bg-deep)); border-bottom: 1px solid var(--dm-line); }
& .t-tab { padding: 0 30px; margin-bottom: -1px; color: var(--dm-ink); background: var(--dm-bg-deep); box-shadow: inset 0 3px 0 var(--dm-accent); }
& .t-lang { margin-left: auto; padding: 0 28px; font-size: 18px; letter-spacing: .08em; text-transform: uppercase; color: var(--dm-ink-3); }
& .t-code { padding: var(--pad) 0; counter-reset: ln var(--ln0); --dm-focus-dim: .3; }
& .ln { position: relative; height: var(--lh); padding: 0 ${PAD_R}px 0 calc(var(--gw) + 1.5ch); white-space: pre; counter-increment: ln; box-shadow: inset 0 0 0 var(--dm-accent), inset 0 0 0 var(--tint); }
& .ln::before { content: counter(ln); position: absolute; left: 0; width: var(--gw); text-align: right; color: var(--dm-ink-3); opacity: .6; }
& .ln.x::before { color: var(--dm-accent); opacity: 1; }
& .ln.dm-focus { color: var(--dm-ink); box-shadow: inset 5px 0 0 var(--dm-accent), inset var(--pw) 0 0 var(--tint); }
& .t-cx { position: absolute; top: 0; overflow: visible; fill: none; stroke: var(--dm-accent); stroke-width: 3; stroke-linecap: round; stroke-linejoin: round; --dm-focus-dim: 0; }
& .t-cx path { opacity: 0; transform: scaleX(0); transform-box: fill-box; transform-origin: 0 50%; }
& .t-cx .dm-focus { opacity: 1; transform: none; }
& .t-notes { position: absolute; top: 0; display: grid; row-gap: var(--ngap); margin: 0; padding: 0; list-style: none; --dm-focus-dim: .4; }
& .t-notes li { align-self: start; padding-left: 26px; box-shadow: inset 2px 0 0 var(--dm-line); }
& .t-notes li.dm-focus { box-shadow: inset 4px 0 0 var(--dm-accent); }
& .t-at { display: block; font: 500 19px/${LABEL_LH}px var(--dm-mono); letter-spacing: .02em; color: var(--dm-accent); }
& .t-notes p { margin: 6px 0 0; font-size: var(--nfs); line-height: 1.36; color: var(--dm-ink); text-wrap: pretty; }
& .t-notes em { font-style: normal; color: var(--dm-accent); }
}
${codeTokenCss(".t-code-walkthrough")}
`;

/** The style travels with every slide, so it goes without optional spaces. */
const compact = (style: string) => style.replace(/\s*([{};,])\s*/g, "$1").replace(/:\s+/g, ":");

const plain = (s: string) => s.replace(/<[^>]+>/g, "");

/** Keeps hyphenated words whole, so the headline never breaks after "time-". */
const keepWords = (html: string) => html.replace(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)+/gu, (m) => `<span class="nb">${m}</span>`);

const RANGE_RE = /^\s*\d+\s*(-\s*\d+\s*)?(,\s*\d+\s*(-\s*\d+\s*)?)*$/;

/** The line numbers a step names, as shown on the slide (first..last); null if a part is outside. */
function stepLines(raw: string | number, first: number, last: number): number[] | null {
  const s = String(raw);
  if (!RANGE_RE.test(s)) return null;
  for (const part of s.split(",")) {
    const [a, b = a] = part.split("-").map((v) => Number(v.trim()));
    if (a < first || b > last || b < a) return null;
  }
  return parseLineRange(s.replace(/\s*-\s*/g, "-"), last).filter((n) => n >= first);
}

/** "Line 7", "Lines 3-5", "Lines 3-5, 9". */
function rangeLabel(nums: number[]): string {
  const runs: string[] = [];
  for (let i = 0; i < nums.length; ) {
    let j = i;
    while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
    runs.push(i === j ? `${nums[i]}` : `${nums[i]}-${nums[j]}`);
    i = j + 1;
  }
  return `${nums.length > 1 ? "Lines" : "Line"} ${runs.join(", ")}`;
}

/** Contiguous blocks of line indexes (0-based). */
function blocks(idx: number[]): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const i of idx) {
    const last = out[out.length - 1];
    if (last && i === last[1] + 1) last[1] = i;
    else out.push([i, i]);
  }
  return out;
}

const r1 = (v: number) => Math.round(v * 10) / 10;

/**
 * The connector of one step: a bracket on the panel edge beside each block of
 * focused lines (joined by a spine when there are several), then an elbow to
 * the note's label.
 */
function connector(spans: Array<[number, number]>, yLabel: number): string {
  const x = 10;
  const xm = Math.round(GAP / 2);
  let d = spans.map(([a, b]) => `M0 ${r1(a + 3)}H${x}V${r1(b - 3)}H0`).join("");
  const mids = spans.map(([a, b]) => (a + b) / 2);
  if (spans.length > 1) d += `M${x} ${r1(mids[0])}V${r1(mids[mids.length - 1])}`;
  const y0 = (mids[0] + mids[mids.length - 1]) / 2;
  const dy = yLabel - y0;
  if (Math.abs(dy) < 3) return `${d}M${x} ${r1(y0)}H${GAP + 2}`;
  const r = Math.min(12, Math.abs(dy) / 2);
  const s = Math.sign(dy);
  return `${d}M${x} ${r1(y0)}H${xm - r}Q${xm} ${r1(y0)} ${xm} ${r1(y0 + s * r)}V${r1(yLabel - s * r)}Q${xm} ${r1(yLabel)} ${xm + r} ${r1(yLabel)}H${GAP + 2}`;
}

const revealField = z
  .enum(["click", "auto"])
  .default("click")
  .describe('"click" (default): each click puts the next step\'s lines and note in focus and dims the rest. "auto": everything evenly lit, no clicks.');

const fill = z
  .object({
    headline: richLine(110, "The claim: what this code shows, as a full sentence; up to 100 characters of text.")
      .refine((v) => plain(v).length <= 100, "Keep the headline to 100 characters of text.")
      .optional(),
    filename: line(40, "File name on the panel's tab, e.g. rate-limit.ts.").optional(),
    language: codeLanguage,
    firstLine: z.number().int().min(1).max(99000).default(1).describe("Number of the first line, when the code is an excerpt of a longer file."),
    code: codeField(22, 72, "The code, 4 to 22 lines of at most 72 characters. Real code, cut to the lines that matter."),
    steps: z
      .array(
        z.object({
          lines: z
            .union([z.number().int().min(1), z.string().regex(RANGE_RE, 'Use "7", "3-5" or "3-5, 9"')])
            .describe('The lines in focus for this step, as numbered on the slide: "7", "3-5" or "3-5, 9".'),
          note: richLine(140, "What these lines do and why it matters; up to 120 characters of text.").refine(
            (v) => plain(v).length <= 120,
            "Keep each note to 120 characters of text.",
          ),
        }),
      )
      .min(1)
      .max(5)
      .describe("One to five steps in talk order; each click puts one step in focus."),
    reveal: revealField,
  })
  .superRefine((f, ctx) => {
    const n = f.code.split("\n").length;
    const first = f.firstLine ?? 1;
    f.steps.forEach((s, i) => {
      if (!stepLines(s.lines, first, first + n - 1)?.length) {
        ctx.addIssue({
          code: "custom",
          path: ["steps", i, "lines"],
          message: `Use lines between ${first} and ${first + n - 1}, as numbered on the slide.`,
        });
      }
    });
  });

type Fill = z.output<typeof fill>;

/**
 * Sizes in px. Code size follows the line count and the longest line; the
 * headline steps down (54 to 36 px) only when the code and the notes would
 * not fit under it otherwise.
 */
function layout(f: Fill) {
  const lines = f.code.split("\n");
  const n = lines.length;
  const N = f.steps.length;
  const cols = Math.max(16, ...lines.map((l) => l.length));
  const digits = String(f.firstLine + n - 1).length;
  const gutterCh = digits + 1 + 1.5;
  const tight = n > 16;
  const dense = tight || N >= 4;
  const bar = Boolean(f.filename || LANG_NAMES[f.language]) ? (tight ? 48 : 56) : 0;
  const pad = tight ? 14 : 20;
  const chrome = bar + 2 * pad + 2;
  const ngap = dense ? 20 : 26;
  const ratio = n <= 10 ? 1.6 : n <= 16 ? 1.48 : 1.36;
  const notesMin = n <= 12 ? 460 : 532;
  const fsW = Math.floor((W - GAP - notesMin - PAD_R - 4) / ((cols + gutterCh) * 0.6));
  const headLen = f.headline ? plain(f.headline).length : 0;
  const start = dense ? (headLen > 64 ? 44 : 46) : headLen > 64 ? 48 : 54;
  const sizes = headLen ? [start, start - 4, start - 8, 36].filter((s, i, all) => s >= 36 && all.indexOf(s) === i) : [0];
  let out!: ReturnType<typeof attempt>;
  function attempt(hfs: number, minRatio: number) {
    const headLines = hfs ? Math.ceil((headLen * 0.5 * hfs) / 1600) : 0;
    const hgap = dense ? 28 : 40;
    const avail = H - (headLines ? headLines * Math.round(hfs * 1.1) + hgap : 0);
    const fsH = Math.floor((avail - chrome) / (n * ratio));
    const fs = Math.max(22, Math.min(n <= 6 ? 40 : 36, fsH, fsW));
    const lh = Math.max(Math.round(fs * minRatio), Math.min(Math.round(fs * ratio), Math.floor((avail - chrome) / n)));
    const need = Math.ceil((cols + gutterCh) * 0.6 * fs + PAD_R + 4);
    const notesW = Math.min(NOTES_MAX, Math.max(notesMin, W - GAP - need));
    const panelH = chrome + n * lh;
    // Notes: the largest size at which every note fits its equal slot.
    const heights = (nfs: number) => {
      const perLine = ((notesW - 26) * 0.94) / (nfs * 0.53);
      return f.steps.map((s) => LABEL_LH + 6 + Math.ceil(plain(s.note).length / perLine) * Math.round(nfs * 1.36));
    };
    const notesH = (nfs: number) => N * Math.max(...heights(nfs)) + (N - 1) * ngap;
    const nfs = [30, 28, 26, 24, 22].filter((s) => s <= (N <= 2 ? 30 : N === 3 ? 26 : 24)).find((s) => notesH(s) <= avail) ?? 22;
    const stageH = Math.max(panelH, notesH(nfs));
    return { hfs, hgap, fs, lh, notesW, panelH, nfs, noteH: heights(nfs), stageH, fits: stageH <= avail };
  }
  // First a smaller headline, then (22 lines under a long headline) tighter code lines.
  search: for (const minRatio of [1.25, 1.18]) {
    for (const hfs of sizes) {
      out = attempt(hfs, minRatio);
      if (out.fits) break search;
    }
  }
  const panelTop = Math.round((out.stageH - out.panelH) / 2);
  return { ...out, n, N, digits, dense, bar, pad, ngap, panelW: W - GAP - out.notesW, panelTop, codeTop: panelTop + 1 + bar + pad };
}

export default defineTemplate({
  id: "code-walkthrough",
  kind: "slide",
  name: "Code walkthrough",
  category: "code",
  useWhen: "Explain up to 22 lines of code click by click: each step spotlights a range of lines and its note.",
  motion: ["entrance", "stagger", "spotlight"],
  notes:
    "The panel (.code-block.t-panel) has a title bar (.t-bar: file .t-tab, .t-lang label) and one .ln per line; numbers come from a CSS counter (--ln0), lines a step names get accent numbers (.x), and --fs / --lh, set inline from the line count and the longest line, size the code. With reveal \"click\" .t-code is a data-focus-group: a focused .ln gets the accent band (an inset box-shadow that sweeps across --pw) and the other lines dim to --dm-focus-dim (.3); the notes (.t-notes li) sit in equal slots, nudged toward their lines by margin-top, and dim to .4. Each step's connector (.t-cx path, shown only while its step is in focus) is drawn in px from --lh and the note positions, so change those only together. Token colors are the .tk-* rules at the end of the style.",
  fill,
  example: {
    headline: "A token bucket allows <em>short bursts</em> but holds the average rate.",
    filename: "rate-limit.ts",
    language: "ts",
    code: [
      "export class TokenBucket {",
      "  private tokens: number;",
      "  private last = Date.now();",
      "",
      "  constructor(private capacity: number, private perSecond: number) {",
      "    this.tokens = capacity;",
      "  }",
      "",
      "  take(): boolean {",
      "    const now = Date.now();",
      "    const refill = ((now - this.last) / 1000) * this.perSecond;",
      "    this.tokens = Math.min(this.capacity, this.tokens + refill);",
      "    this.last = now;",
      "    if (this.tokens < 1) return false;",
      "    this.tokens -= 1;",
      "    return true;",
      "  }",
      "}",
    ].join("\n"),
    steps: [
      { lines: "10-11", note: "Tokens refill from the time that passed, not from a timer, so an idle bucket costs nothing." },
      { lines: "12", note: "<em>Math.min</em> caps the bucket: a quiet hour never turns into a burst of 3,600 requests." },
      { lines: "14-16", note: "A request takes one token or is refused at once. The caller decides whether to wait or give up." },
    ],
    reveal: "click",
  },
  variants: [
    {
      label: "fewest",
      fill: {
        language: "sql",
        code: [
          "SELECT district, COUNT(*) AS permits",
          "FROM building_permits",
          "WHERE decided_at >= DATE '2026-01-01'",
          "GROUP BY district;",
        ].join("\n"),
        steps: [{ lines: 3, note: "Counts permits decided this year, not those filed: the backlog report uses filed_at instead." }],
      },
    },
    {
      label: "most-and-longest",
      fill: {
        headline: "The ferry timetable is rebuilt from the operator's export each night, and only valid trips go out.",
        filename: "jobs/rebuild_ferry_timetable.py",
        language: "python",
        firstLine: 118,
        code: [
          "def rebuild_timetable(export: Path, out: Path, today: date) -> int:",
          '    """Turn the operator export into the journey planner\'s feed."""',
          '    rows = pd.read_csv(export, parse_dates=["departs", "arrives"])',
          '    rows = rows[rows["departs"].dt.date >= today]',
          "",
          "    # A trip without both ends cannot be shown in the planner",
          '    rows = rows.dropna(subset=["from_pier", "to_pier", "arrives"])',
          '    rows = rows[rows["arrives"] > rows["departs"]]',
          "",
          "    # Tide-dependent sailings are published only once confirmed",
          '    tidal = rows["tide_window"].notna()',
          '    rows = rows[~tidal | rows["confirmed"]]',
          "",
          '    travel = rows["arrives"] - rows["departs"]',
          '    rows["duration_min"] = travel.dt.total_seconds() // 60',
          '    rows = rows.sort_values(["route", "departs"]).reset_index(drop=True)',
          "",
          '    tmp = out.with_suffix(".tmp")',
          '    rows.to_json(tmp, orient="records", date_format="iso")',
          "    tmp.replace(out)  # atomic: the planner never sees half a file",
          '    log.info("published %d trips for %s", len(rows), today.isoformat())',
          "    return len(rows)",
        ].join("\n"),
        steps: [
          { lines: "120-121", note: "Past departures are dropped first, so a late run at 00:10 never republishes yesterday's sailings by mistake." },
          { lines: "123-125", note: "Trips missing a pier or an arrival, or arriving before they leave, are typos in the export. They never reach riders." },
          { lines: "127-129", note: "Sailings that depend on the tide stay hidden until the harbour master confirms them, usually two days ahead." },
          { lines: "131-132", note: "Duration is computed once, here, so the planner and the printed timetable show the same number of minutes." },
          { lines: "135-137", note: "Writing to a temporary file and renaming it means the planner never reads a half-written feed during the night." },
        ],
        reveal: "click",
      },
    },
    {
      label: "handout-auto",
      fill: {
        headline: "A request that outlives its caller is <em>cancelled</em>, not left running.",
        filename: "handler.go",
        language: "go",
        code: [
          "func (s *Server) report(w http.ResponseWriter, r *http.Request) {",
          "\tctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)",
          "\tdefer cancel()",
          "",
          "\trows, err := s.db.QueryContext(ctx, reportSQL, r.URL.Query().Get(\"q\"))",
          "\tif errors.Is(err, context.DeadlineExceeded) {",
          "\t\thttp.Error(w, \"report took too long\", http.StatusGatewayTimeout)",
          "\t\treturn",
          "\t}",
          "\tif err != nil {",
          "\t\thttp.Error(w, err.Error(), http.StatusInternalServerError)",
          "\t\treturn",
          "\t}",
          "\tdefer rows.Close()",
          "\twriteCSV(w, rows)",
          "}",
        ].join("\n"),
        steps: [
          { lines: "2-3", note: "The deadline hangs off the request's own context: a closed browser tab cancels the query too." },
          { lines: "5", note: "QueryContext hands the deadline to the database driver, which stops the query on the server." },
          { lines: "6-8, 14", note: "A timeout gets its own status, and the rows are always closed, so no connection leaks." },
        ],
        reveal: "auto",
      },
    },
    {
      label: "overlap-no-headline",
      fill: {
        filename: "deploy.sh",
        language: "bash",
        code: [
          "#!/usr/bin/env bash",
          "set -euo pipefail",
          "",
          'img="registry.example.org/portal:$(git rev-parse --short HEAD)"',
          'docker build -t "$img" .',
          'docker push "$img"',
          'kubectl set image deploy/portal web="$img"',
          "kubectl rollout status deploy/portal --timeout=120s",
        ].join("\n"),
        steps: [
          { lines: "2", note: "Any failing command stops the script, so a broken build is never deployed." },
          { lines: "4-6", note: "Every image is tagged with its commit, so a rollback is one command away." },
          { lines: "6-8", note: "Push, switch, wait: the script fails if the new pods are not ready within <em>two minutes</em>." },
        ],
      },
    },
  ],
  title: (f) => (f.headline ? plain(f.headline) : `${f.filename ?? "The code"}: ${plain(f.steps[0].note)}`),
  render: (f) => {
    const click = f.reveal === "click";
    const L = layout(f);
    const first = f.firstLine;
    const last = first + L.n - 1;
    const sets = f.steps.map((s) => stepLines(s.lines, first, last) ?? [first]);

    // Which steps each line belongs to (a line may be in more than one); those lines get accent numbers.
    const owners = Array.from({ length: L.n }, (_, i) => sets.map((set, k) => (set.includes(first + i) ? k + 1 : 0)).filter(Boolean));
    const code = highlightLines(f.code, f.language)
      .map((html, i) => {
        const own = owners[i];
        return `<div class="${own.length ? "ln x" : "ln"}"${click && own.length ? ` data-focus="${own.join(" ")}"` : ""}>${html}</div>`;
      })
      .join("");

    // Equal note slots. Within its slot a note moves toward its lines (as far as its
    // estimated height allows), and its connector runs from the lines to the label.
    const slot = (L.stageH - (L.N - 1) * L.ngap) / L.N;
    const spans = sets.map((set) =>
      blocks(set.map((v) => v - first)).map(([a, b]): [number, number] => [L.codeTop + a * L.lh, L.codeTop + (b + 1) * L.lh]),
    );
    const shift = spans.map((sp, k) => {
      const mid = (sp[0][0] + sp[0][1] + sp[sp.length - 1][0] + sp[sp.length - 1][1]) / 4;
      return Math.round(Math.max(0, Math.min(mid - LABEL_LH / 2 - k * (slot + L.ngap), slot - L.noteH[k])));
    });
    const paths = spans
      .map((sp, k) => `<path data-focus="${k + 1}" d="${connector(sp, k * (slot + L.ngap) + shift[k] + LABEL_LH / 2)}"/>`)
      .join("");
    const notes = f.steps
      .map(
        (s, k) =>
          `<li${shift[k] ? ` style="margin-top:${shift[k]}px"` : ""}${click ? ` data-focus="${k + 1}"` : ""}><b class="t-at">${text(rangeLabel(sets[k]))}</b><p>${rich(s.note)}</p></li>`,
      )
      .join("");

    // The tab names the file; without one it names the language.
    const name = LANG_NAMES[f.language];
    const tab = f.filename ?? name;
    const bar = L.bar
      ? `<div class="t-bar"><span class="t-tab">${text(tab)}</span>${f.filename && name ? `<span class="t-lang">${name}</span>` : ""}</div>`
      : "";
    const t0 = f.headline ? 180 : 0;
    const vars = `--fs:${L.fs}px;--lh:${L.lh}px;--pw:${L.panelW}px;--hfs:${L.hfs}px;--hgap:${L.hgap}px;--bar:${L.bar}px;--pad:${L.pad}px;--ngap:${L.ngap}px`;
    return `${scopedStyle(compact(css))}
<div class="${cls("content", "t-code-walkthrough", L.dense && "is-dense")}" style="${vars}">
<div class="fill">
${f.headline ? `<h2 class="h2 t-head" data-anim="mask-up" data-duration="760ms">${keepWords(rich(f.headline))}</h2>` : ""}
<div class="t-stage" style="height:${L.stageH}px">
<div class="code-block t-panel" style="width:${L.panelW}px;top:${L.panelTop}px" data-anim="rise" data-duration="900ms" data-delay="${t0}ms">${bar}<div class="t-code" style="--ln0:${first - 1};--gw:${L.digits + 1}ch"${click ? " data-focus-group" : ""} data-stagger="${L.n > 14 ? 24 : 32}ms" data-anim-children="clip-reveal" data-duration="460ms" data-delay="${t0 + 260}ms">${code}</div></div>
${click ? `<svg class="t-cx" aria-hidden="true" width="${GAP}" height="${L.stageH}" style="left:${L.panelW}px">${paths}</svg>` : ""}
<ol class="t-notes" style="left:${L.panelW + GAP}px;width:${L.notesW}px;height:${L.stageH}px;grid-template-rows:repeat(${L.N},minmax(0,1fr));--nfs:${L.nfs}px" data-stagger="80ms" data-anim-children="fade-left" data-duration="620ms" data-delay="${t0 + 560}ms">${notes}</ol>
</div>
</div>
</div>`;
  },
});
