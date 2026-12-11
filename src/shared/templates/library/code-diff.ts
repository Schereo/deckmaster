import { z } from "zod";
import { cls, counter, defineTemplate, line, reveal, rich, richLine, scopedStyle, step, text } from "../kit.js";
import { type CodeLanguage, codeField, codeLanguage, codeTokenCss, highlightLines } from "../code.js";

/*
 * Layout: the claim (and an optional takeaway) in a column on the left, the
 * diff panel on the right. The panel's width and code size follow from the
 * longest line and the number of rows, so every row has a known height.
 * Removed rows are struck by a .t-s bar that grows across their text (and
 * dims it); added rows rise into their own slot, so nothing moves around.
 */
const W = 1680;
const H = 780;
const GAP = 96;
const PAD_R = 32;
const CLAIM_MIN = 480;
const CLAIM_MAX = 640;
const GUTTER = 3.5; // ch: marker column and the space after it
const STACK_NOTE = 520; // stacked: the note's column beside the headline

const LANG_NAMES: Record<CodeLanguage, string> = {
  ts: "TypeScript", js: "JavaScript", python: "Python", go: "Go", rust: "Rust", java: "Java", sql: "SQL",
  bash: "Shell", json: "JSON", yaml: "YAML", html: "HTML", css: "CSS", text: "Diff",
};

const css = `
.t-code-diff {
--row: color-mix(in srgb, var(--dm-ink) 6%, var(--dm-bg-deep));
& .t-split { display: grid; grid-template-columns: var(--cw) 1fr; column-gap: ${GAP}px; align-items: center; }
& .t-head { font-size: var(--hfs); line-height: 1.08; }
&.is-stacked .t-split { grid-template-columns: minmax(0, 1fr) ${STACK_NOTE}px; row-gap: 52px; align-items: end; }
&.is-stacked .t-claim { display: contents; }
&.is-stacked .t-head:last-child, &.is-stacked .t-panel { grid-column: 1 / -1; }
&.is-stacked .t-note { margin: 0; }
& .nb { display: inline-block; }
& .t-note { margin: 36px 0 0; font-size: 26px; line-height: 1.45; color: var(--dm-ink-2); text-wrap: pretty; }
& .t-panel { padding: 0; font-size: var(--fs); line-height: var(--lh); white-space: normal; background: var(--dm-bg-deep); color: var(--dm-ink-2); font-variant-ligatures: none; box-shadow: 0 36px 80px -44px rgba(0, 0, 0, .5); }
& .t-bar { display: flex; align-items: stretch; height: var(--bar); font-size: 19px; line-height: calc(var(--bar) - 1px); background: color-mix(in srgb, var(--dm-ink) 6%, var(--dm-bg-deep)); border-bottom: 1px solid var(--dm-line); }
& .t-tab { padding: 0 30px; margin-bottom: -1px; color: var(--dm-ink); background: var(--dm-bg-deep); box-shadow: inset 0 3px 0 var(--dm-accent); }
& .t-stat { margin-left: auto; padding: 0 28px; display: flex; gap: 20px; font-size: 25px; font-weight: 700; }
& .t-stat .is-del { color: var(--dm-ink-3); }
& .t-stat .is-add { color: var(--dm-accent); }
& .t-rows { padding: var(--pad) 0; }
& .ln { position: relative; height: var(--lh); padding: 0 ${PAD_R}px 0 ${GUTTER}ch; white-space: pre; }
& .ln::before { position: absolute; left: 1ch; font-weight: 700; }
& .ln.c { opacity: .62; }
& .ln.d { background: var(--row); }
& .ln.d::before { content: "\\2212"; color: var(--dm-ink-3); }
& .ln.a { overflow: hidden; color: var(--dm-ink); }
& .ln.a > span { display: block; margin: 0 -${PAD_R}px 0 -${GUTTER}ch; padding: 0 ${PAD_R}px 0 ${GUTTER}ch; background: color-mix(in srgb, var(--dm-accent) 16%, var(--dm-bg-deep)); box-shadow: inset 4px 0 0 var(--dm-accent); --dm-anim-duration: 560ms; }
& .ln.a > span::before { content: "+"; position: absolute; left: 1ch; font-weight: 700; color: var(--dm-accent); }
& .ln.h { color: var(--dm-ink-3); font-style: italic; }
& .ln.h::before { content: "\\22EF"; font-style: normal; }
& .ln.h:not(:first-child) { border-top: 1px dashed var(--dm-line); }
& .t-s { --dm-anim-duration: 420ms; position: absolute; top: 0; height: 100%; background: linear-gradient(var(--dm-ink-2), var(--dm-ink-2)) 0 54% / 100% 3px no-repeat, color-mix(in srgb, var(--row) 58%, transparent); }
}
${codeTokenCss(".t-code-diff")}
`;

/** The style travels with every slide, so it goes without optional spaces. */
const compact = (style: string) => style.replace(/\s*([{};,])\s*/g, "$1").replace(/:\s+/g, ":");

const plain = (s: string) => s.replace(/<[^>]+>/g, "");

/** Keeps hyphenated words whole, so a narrow headline never breaks after "hand-". */
const keepWords = (html: string) => html.replace(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)+/gu, (m) => `<span class="nb">${m}</span>`);

type Row = { kind: "a" | "d" | "c" | "h"; code: string };

const HEADER_RE = /^(diff --git |index [0-9a-f]|new file mode|deleted file mode|old mode|new mode|similarity index|rename (from|to) )/;
const HUNK_RE = /^@@(?:[^@]*@@)?\s*(.*)$/;

/**
 * Pasted `git diff` output, made to fit the line limits: the file headers at
 * the top shrink to one "+++ path" line (it names the tab), "@@ -l,s +l,s @@
 * name" keeps only the name (shortened to fit) and "\ No newline" notes go.
 */
function tidyDiff(raw: string): string {
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  let i = 0;
  let file = "";
  for (;;) {
    if (i < lines.length && (HEADER_RE.test(lines[i]) || !lines[i].trim())) i++;
    else if (/^--- /.test(lines[i] ?? "") && /^\+\+\+ /.test(lines[i + 1] ?? "")) {
      const path = /^\+\+\+ (?:b\/)?(\S+)/.exec(lines[i + 1])?.[1] ?? "";
      if (path !== "/dev/null") file = path.length > 60 ? path.split("/").slice(-2).join("/") : path;
      i += 2;
    } else break;
  }
  const body = lines
    .slice(i)
    .filter((l) => !l.startsWith("\\ "))
    .map((l) => {
      if (!l.startsWith("@@")) return l;
      const name = HUNK_RE.exec(l)?.[1].trim() ?? "";
      return `@@ @@ ${name.length > 70 ? `${name.slice(0, 69).trimEnd()}…` : name}`.trimEnd();
    });
  return [...(file ? [`+++ ${file}`] : []), ...body].join("\n");
}

/**
 * Rows of a tidied diff: "+", "-" and " " prefixes, lines without a prefix
 * are context, "@@" lines become separators that show the name after the
 * second @@. A first "+++ path" line names the file.
 */
function parseDiff(diff: string): { rows: Row[]; file?: string } {
  const lines = diff.split("\n");
  const file = /^\+\+\+ (?:b\/)?(\S+)$/.exec(lines[0])?.[1];
  const rows: Row[] = [];
  for (const l of lines.slice(file ? 1 : 0)) {
    if (l.startsWith("@@")) {
      const label = HUNK_RE.exec(l)?.[1].trim() ?? "";
      if (label || rows.length) rows.push({ kind: "h", code: label });
    } else if (l[0] === "+" || l[0] === "-" || l[0] === " ") rows.push({ kind: l[0] === "+" ? "a" : l[0] === "-" ? "d" : "c", code: l.slice(1) });
    else rows.push({ kind: "c", code: l });
  }
  // Shared indentation of the code goes, so an excerpt from deep inside a class sits flush left.
  const indents = rows.filter((r) => r.kind !== "h" && r.code.trim()).map((r) => /^ */.exec(r.code)![0].length);
  const cut = indents.length ? Math.min(...indents) : 0;
  for (const r of rows) if (r.kind !== "h") r.code = r.code.slice(cut);
  while (rows.length && rows[rows.length - 1].kind === "h") rows.pop();
  return { rows, file };
}

const DIFF_HELP =
  'A unified diff, up to 24 lines of at most 77 characters: each line starts with "+" (added), "-" (removed) or a space (unchanged); lines without a prefix count as unchanged. "@@ ... @@ name" lines become separators that show the name. Pasted git output works: its file headers only name the tab.';

const fill = z
  .object({
    headline: richLine(110, "The claim: what the change achieves, as a full sentence; up to 90 characters of text.").refine(
      (v) => plain(v).length <= 90,
      "Keep the headline to 90 characters of text.",
    ),
    filename: line(44, 'File name on the panel\'s tab, e.g. src/agenda.ts. Taken from a "+++ b/..." line when left out.').optional(),
    language: codeLanguage,
    diff: z
      .string()
      .transform(tidyDiff)
      .pipe(codeField(24, 77, DIFF_HELP))
      .describe(DIFF_HELP),
    note: line(170, "The takeaway in one or two sentences: what changes in behaviour, with a figure where there is one.").optional(),
    reveal: reveal.describe('"click": the first click strikes the removed lines, the next brings in the added ones. "auto": both play with the slide.'),
  })
  .superRefine((f, ctx) => {
    if (!parseDiff(f.diff).rows.some((r) => r.kind === "a" || r.kind === "d")) {
      ctx.addIssue({ code: "custom", path: ["diff"], message: 'The diff needs at least one line starting with "+" or "-".' });
    }
  });

type Fill = z.output<typeof fill>;

/**
 * Sizes in px. Side by side, the claim column takes what the panel leaves
 * (480 to 640 px). A short diff with long lines would get small code that
 * way, so it stacks instead: headline (and note beside it) above, panel at
 * full width, whenever that buys at least 4 px of code size.
 */
function layout(f: Fill, rows: Row[]) {
  const n = rows.length;
  const cols = Math.max(20, ...rows.map((r) => r.code.length + (r.kind === "h" ? 2 : 0)));
  const tight = n > 18;
  const bar = tight ? 48 : 56;
  const pad = tight ? 12 : 18;
  const chrome = bar + 2 * pad + 2;
  const ratio = n <= 10 ? 1.6 : n <= 16 ? 1.48 : 1.34;
  const len = plain(f.headline).length;
  // A short change can carry bigger code: it is the whole slide.
  const max = n <= 6 ? 40 : 34;
  const sized = (room: number, width: number) => {
    const fs = Math.max(22, Math.min(max, Math.floor((room - chrome) / (n * ratio)), Math.floor((width - PAD_R - 4) / ((cols + GUTTER) * 0.6))));
    const lh = Math.max(Math.round(fs * 1.25), Math.min(Math.round(fs * ratio), Math.floor((room - chrome) / n)));
    return { fs, lh };
  };

  const side = sized(H, W - GAP - CLAIM_MIN);
  const need = Math.ceil((cols + GUTTER) * 0.6 * side.fs + PAD_R + 4);
  const claimW = Math.min(CLAIM_MAX, Math.max(CLAIM_MIN, W - GAP - need));
  // The headline: the largest size that keeps it to three or four lines in its column.
  const hfs = [72, 64, 56, 50, 46].find((s) => Math.ceil((len * 0.56 * s) / claimW) <= (s >= 64 ? 3 : 4)) ?? 44;
  const base = { bar, pad, claimW, stacked: false };
  if (n > 12) return { ...base, ...side, hfs };

  const headW = f.note ? W - GAP - STACK_NOTE : 1600;
  const shfs = [64, 56, 50].find((s) => Math.ceil((len * 0.5 * s) / headW) <= 2) ?? 46;
  const headH = Math.ceil((len * 0.5 * shfs) / headW) * Math.round(shfs * 1.08);
  const noteH = f.note ? Math.ceil(f.note.length / ((STACK_NOTE * 0.94) / (26 * 0.53))) * Math.round(26 * 1.45) : 0;
  const top = sized(H - Math.max(headH, noteH) - 52, W);
  return top.fs >= side.fs + 4 ? { ...base, ...top, hfs: shfs, stacked: true } : { ...base, ...side, hfs };
}

export default defineTemplate({
  id: "code-diff",
  kind: "slide",
  name: "Code diff",
  category: "code",
  useWhen: "A change as a diff (code, config or a rule's wording): old lines get struck through, the new ones rise in.",
  motion: ["entrance", "steps", "counter"],
  notes:
    "The claim column (.t-claim: headline and optional .t-note, width --cw) sits left of the panel; a short diff with long lines stacks instead (.is-stacked: headline with the note beside it, panel at full width). The panel is a .code-block with a title bar (.t-tab, and .t-stat with counting -M and +N) and one .ln per row: .d removed (tint --row, minus marker), .a added, plain context at reduced opacity, .h separators from @@ lines. Each removed row carries a .t-s strike, placed in ch, that grows across its text (grow-x) and dims it; an added row's span (accent tint, gutter bar, + marker) rises (mask-up) into a slot reserved from the start, so nothing shifts. With reveal \"click\" step 1 strikes and step 2 brings the new code (one step for pure additions or removals); --fs and --lh, set inline from the rows, size the code. For a change in wording (a bylaw, a motion) use language \"text\".",
  fill,
  example: {
    headline: "Three lines of <em>ky</em> replace a hand-written retry loop.",
    filename: "src/council/agenda.ts",
    language: "ts",
    diff: [
      "@@ -21,14 +21,5 @@",
      " export async function loadAgenda(meetingId: string): Promise<Agenda> {",
      "-  let lastError: unknown;",
      "-  for (let attempt = 0; attempt < 3; attempt++) {",
      "-    try {",
      "-      const res = await fetch(`${API}/meetings/${meetingId}/agenda`);",
      "-      if (!res.ok) throw new Error(`HTTP ${res.status}`);",
      "-      return (await res.json()) as Agenda;",
      "-    } catch (err) {",
      "-      lastError = err;",
      "-      await sleep(500 * 2 ** attempt);",
      "-    }",
      "-  }",
      "-  throw lastError;",
      "+  return ky",
      "+    .get(`${API}/meetings/${meetingId}/agenda`, { retry: 3 })",
      "+    .json<Agenda>();",
      " }",
    ].join("\n"),
    note: "ky retries only answers worth retrying, such as 429 and 503, and backs off between attempts. The old loop fetched a 404 three times.",
    reveal: "auto",
  },
  variants: [
    {
      label: "fewest",
      fill: {
        headline: "The permit report needs <em>one index</em>, not a new database.",
        language: "sql",
        diff: ["+CREATE INDEX permits_decided_at_idx", "+  ON building_permits (decided_at);"].join("\n"),
      },
    },
    {
      label: "removal-click",
      fill: {
        headline: "The legacy time format is deleted, 21\u00a0months after its flag was switched off.",
        language: "python",
        diff: [
          "diff --git a/ferry/timetable.py b/ferry/timetable.py",
          "index 3f9c2e1..8a41d07 100644",
          "--- a/ferry/timetable.py",
          "+++ b/ferry/timetable.py",
          "@@ -52,8 +52,2 @@ def render_timetable(trips: list[Trip]) -> list[Row]:",
          "     rows = [to_row(t) for t in trips if t.published]",
          "-    if settings.LEGACY_TIMES:",
          "-        # Old printers expect local time without a zone",
          "-        for row in rows:",
          "-            row.departs = row.departs.astimezone(LOCAL).replace(tzinfo=None)",
          "-            row.arrives = row.arrives.astimezone(LOCAL).replace(tzinfo=None)",
          '-        log.warning("legacy time format used for %d rows", len(rows))',
          "     return sorted(rows, key=lambda r: (r.route, r.departs))",
        ].join("\n"),
        note: "Every pier display has read zoned times since March 2025, and no environment has set LEGACY_TIMES after that.",
        reveal: "click",
      },
    },
    {
      label: "most-and-longest",
      fill: {
        headline: "The budget export now rounds once per school, so the council's totals match to the cent.",
        filename: "cmd/budget-export/internal/report/totals.go",
        language: "go",
        diff: [
          " // SchoolTotals returns the budget of each school, keyed by school code.",
          "-func SchoolTotals(lines []BudgetLine) map[string]float64 {",
          "-\ttotals := make(map[string]float64)",
          "+func SchoolTotals(lines []BudgetLine) Totals {",
          "+\ttotals := make(Totals) // map[string]decimal.Decimal",
          " \tfor _, l := range lines {",
          "-\t\tamount := math.Round(l.Amount*l.Share*100) / 100 // rounds every line",
          "-\t\ttotals[l.School] += amount",
          "+\t\tshare := decimal.NewFromFloat(l.Share)",
          "+\t\tamount := decimal.NewFromFloat(l.Amount).Mul(share)",
          "+\t\ttotals[l.School] = totals[l.School].Add(amount)",
          " \t}",
          "+\tfor school, sum := range totals {",
          "+\t\ttotals[school] = sum.Round(2) // one rounding per school, at the end",
          "+\t}",
          " \treturn totals",
          " }",
          "@@ -131,5 +135,5 @@ func writeCSV(w io.Writer, totals Totals) error {",
          " \tfor _, school := range sortedKeys(totals) {",
          "-\t\trow := []string{school, strconv.FormatFloat(totals[school], 'f', 2, 64)}",
          "+\t\trow := []string{school, totals[school].StringFixed(2)}",
          " \t\tif err := cw.Write(row); err != nil {",
          ' \t\t\treturn fmt.Errorf("write %s: %w", school, err)',
          " \t\t}",
        ].join("\n"),
        note: "Rounding each of 14,200 budget lines had drifted the district total by 38.70 euros against the council's ledger for 2025.",
        reveal: "click",
      },
    },
    {
      label: "rule-text",
      fill: {
        headline: "The quorum becomes a share of seats instead of a fixed number of members.",
        filename: "standing-orders.md",
        language: "text",
        diff: [
          "Section 4. Quorum",
          "-(1) The council has a quorum when 20 members are present.",
          "+(1) The council has a quorum when more than half of its members",
          "+    are present.",
          " (2) Members who take part by video count as present.",
        ].join("\n"),
        note: "A fixed 20 was a majority of 39 seats. After the boundary review the council has 45 seats, and 20 would be a minority.",
      },
    },
  ],
  title: (f) => plain(f.headline),
  render: (f) => {
    const click = f.reveal === "click";
    const { rows, file } = parseDiff(f.diff);
    const L = layout(f, rows);
    const dels = rows.filter((r) => r.kind === "d").length;
    const adds = rows.filter((r) => r.kind === "a").length;
    // Click steps: strike first (when there is something to strike), then the new lines.
    const strikeStep = dels ? 1 : 0;
    const addStep = adds ? strikeStep + 1 : 0;
    // Auto timing: panel at 100 ms, strikes from 600 ms, new lines from 1000 ms (600 ms without strikes).
    const tStrike = click ? 0 : 600;
    const tAdd = click ? 0 : dels ? 1000 : 600;
    const gapOf = (count: number, max: number, cap: number) => (count > 1 ? Math.min(max, Math.round(cap / (count - 1))) : 0);
    const sGap = gapOf(dels, 45, 240);
    const aGap = gapOf(adds, 60, 240);

    const html = highlightLines(rows.filter((r) => r.kind !== "h").map((r) => r.code).join("\n"), f.language);
    let k = 0;
    let di = 0;
    let ai = 0;
    const body = rows
      .map((r) => {
        if (r.kind === "h") return `<div class="ln h">${text(r.code)}</div>`;
        const code = html[k++] ?? "";
        if (r.kind === "c") return `<div class="ln c">${code}</div>`;
        if (r.kind === "a") {
          // The tinted row is there from the start; its code rises into it.
          const t = tAdd + aGap * ai++;
          return `<div class="ln a"><span data-anim="mask-up"${t ? ` data-delay="${t}ms"` : ""}${step(f.reveal, addStep)}>${code}</span></div>`;
        }
        const indent = /^ */.exec(r.code)![0].length;
        const width = r.code.trim().length;
        const t = tStrike + sGap * di++;
        const strike = width
          ? `<i class="t-s" style="left:${GUTTER + indent}ch;width:${width}ch" data-anim="grow-x"${t ? ` data-delay="${t}ms"` : ""}${step(f.reveal, strikeStep)}></i>`
          : "";
        return `<div class="ln d">${code}${strike}</div>`;
      })
      .join("");

    const stat = (kind: "del" | "add", count: number, s: number, t: number) => {
      if (!count) return "";
      const c = counter(count, { prefix: kind === "add" ? "+" : "\u2212" });
      return `<span class="is-${kind}"${click ? step(f.reveal, s) : ""}><span${c.attrs} data-duration="700ms"${click ? "" : ` data-delay="${t}ms"`}>${c.text}</span></span>`;
    };
    const tab = f.filename ?? file ?? LANG_NAMES[f.language];
    const vars = `--cw:${L.claimW}px;--fs:${L.fs}px;--lh:${L.lh}px;--hfs:${L.hfs}px;--bar:${L.bar}px;--pad:${L.pad}px`;
    return `${scopedStyle(compact(css))}
<div class="${cls("content", "t-code-diff", L.stacked && "is-stacked")}" style="${vars}">
<div class="${cls("fill", "t-split")}">
<div class="t-claim">
<h2 class="h2 t-head" data-anim="mask-up" data-duration="760ms">${keepWords(rich(f.headline))}</h2>
${f.note ? `<p class="t-note" data-anim="fade-up" data-delay="240ms">${text(f.note)}</p>` : ""}
</div>
<div class="code-block t-panel" data-anim="rise" data-duration="850ms" data-delay="100ms"><div class="t-bar"><span class="t-tab">${text(tab)}</span><span class="t-stat">${stat("del", dels, strikeStep, tStrike)}${stat("add", adds, addStep, tAdd)}</span></div><div class="t-rows">${body}</div></div>
</div>
</div>`;
  },
});
