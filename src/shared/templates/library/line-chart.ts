import { z } from "zod";
import { attr, cls, defineTemplate, line, num, scopedStyle, text } from "../kit.js";

// Geometry is in percent of the plot box, so the chart stretches to any size
// while text (HTML) and strokes keep their real size. The main line is drawn
// as segments in an SVG without a viewBox: a stretched viewBox would need
// non-scaling strokes, and those break the dash-based draw-in.
const css = `
.t-line-chart {
  --lc-muted: color-mix(in srgb, var(--dm-ink-3) 72%, var(--dm-bg));
  container-type: inline-size; width: 100%; height: 100%; min-height: 360px;
  display: grid; grid-template: auto auto minmax(150px, 1fr) auto / var(--lc-l) minmax(0, 1fr) var(--lc-r);
  font: 18px/1.25 var(--dm-font); color: var(--dm-ink-3);
}
.t-line-chart .lc-key { grid-column: 1 / 3; display: flex; flex-wrap: wrap; gap: 6px 40px; margin-bottom: 30px; font-size: 20px; color: var(--dm-ink-2); }
.t-line-chart .lc-key span { display: flex; align-items: center; gap: 12px; }
.t-line-chart .lc-key i { width: 30px; height: 3px; background: var(--lc-muted); }
.t-line-chart .lc-key span:first-child { color: var(--dm-ink); font-weight: 700; }
.t-line-chart .lc-key span:first-child i { height: 5px; background: var(--dm-accent); }
.t-line-chart .lc-band { grid-area: 2 / 2; display: flex; }
.t-line-chart .lc-note {
  margin: 0 0 0 var(--x); max-width: 21em; padding: 0 0 20px 16px; border-left: 2px solid var(--dm-ink-3);
  font-size: 20px; line-height: 1.3; color: var(--dm-ink-2); text-wrap: balance;
}
.t-line-chart .lc-note.is-left { margin: 0 calc(100% - var(--x)) 0 auto; padding: 0 16px 20px 0; border: 0; border-right: 2px solid var(--dm-ink-3); text-align: right; }
.t-line-chart .lc-y, .t-line-chart .lc-plot, .t-line-chart .lc-r { grid-row: 3; position: relative; }
.t-line-chart .lc-y { display: flex; flex-direction: column; justify-content: space-between; align-items: flex-end; padding-right: 18px; font-variant-numeric: tabular-nums; }
.t-line-chart .lc-y span, .t-line-chart .lc-x span { display: flex; align-items: center; justify-content: center; white-space: nowrap; }
.t-line-chart .lc-y span { height: 0; }
.t-line-chart .lc-plot > * { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
.t-line-chart .lc-area i { display: block; height: 100%; background: linear-gradient(color-mix(in srgb, var(--dm-accent) 20%, transparent), transparent 90%); }
.t-line-chart .lc-flat * { fill: none; vector-effect: non-scaling-stroke; }
.t-line-chart .lc-flat line { stroke: var(--dm-line); shape-rendering: crispEdges; }
.t-line-chart .lc-flat > g:first-child { --dm-anim-duration: 760ms; }
.t-line-chart .lc-flat .lc-base { stroke: color-mix(in srgb, var(--dm-ink-3) 65%, transparent); }
.t-line-chart .lc-flat polyline { stroke: var(--lc-muted); stroke-width: 3; stroke-linejoin: round; stroke-linecap: round; }
.t-line-chart .lc-s line {
  stroke: var(--dm-accent); stroke-width: 5; stroke-linecap: round;
  --dm-anim-delay: calc(var(--t0) + var(--i) * var(--lc-seg)); --dm-anim-duration: var(--lc-seg); --dm-anim-ease: linear;
}
.t-line-chart .lc-s line:last-child { --dm-anim-duration: calc(2 * var(--lc-seg)); --dm-anim-ease: cubic-bezier(0.3, 0.6, 0.5, 1); }
.t-line-chart .lc-lead { stroke: var(--dm-ink-3); stroke-width: 2; }
.t-line-chart .lc-ring { fill: var(--dm-bg); stroke: var(--dm-accent); stroke-width: 4; }
.t-line-chart .lc-pt { fill: var(--dm-accent); }
.t-line-chart :is(.lc-ring, .lc-pt) { transform-box: fill-box; transform-origin: center; }
.t-line-chart .lc-dot2 { fill: var(--lc-muted); }
.t-line-chart .lc-end { transform-box: fill-box; transform-origin: center; fill: var(--dm-accent); }
.t-line-chart .lc-halo { fill: color-mix(in srgb, var(--dm-accent) 22%, transparent); }
.t-line-chart .lc-r span { position: absolute; left: 26px; margin-top: -0.58em; font: 800 32px/1.15 var(--dm-font); color: var(--dm-ink); white-space: nowrap; }
.t-line-chart .lc-r .lc-v2 { font-size: 22px; font-weight: 600; color: var(--dm-ink-3); }
.t-line-chart .lc-x { grid-area: 4 / 2; display: flex; justify-content: space-between; margin-top: 16px; font-size: 19px; }
.t-line-chart .lc-x span { width: 0; }
.t-line-chart .lc-x .on { color: var(--dm-ink); font-weight: 700; }
.t-line-chart .lc-x .h { visibility: hidden; }
@container (max-width: 1000px) { .t-line-chart .lc-x .h { visibility: visible; } .t-line-chart .lc-x .hn { visibility: hidden; } }
`;

const series = z.object({
  name: line(28, 'Series name for the key above the chart, e.g. "2025" or "Online orders".'),
  values: z
    .array(z.number().finite())
    .min(4)
    .max(16)
    .describe("One number per label, in the same order as labels. Scale large numbers and say so in suffix (4.2 with \"M\")."),
});

/** The fields of the chart; slides that wrap it spread these into their own fill. */
const shape = {
  labels: z
    .array(line(8, 'One period, e.g. "Mar", "Q2 24" or "2025".'))
    .min(4)
    .max(16)
    .describe("X-axis labels in time order, 4 to 16."),
  series: z
    .array(series)
    .min(1)
    .max(2)
    .describe("The series to draw: the main one first (accent line with end value), optionally a second one drawn muted for comparison."),
  prefix: z.string().trim().max(3).optional().describe('Put before every value, e.g. "$".'),
  suffix: z.string().max(5).optional().describe('Put after every value, e.g. "%", "k" or " h".'),
  decimals: z
    .number()
    .int()
    .min(0)
    .max(2)
    .optional()
    .describe("Decimals of the end value. Default: as many as the main series uses."),
  highlight: z
    .object({
      index: z.number().int().min(0).max(15).describe("Position of the marked point in labels, from 0."),
      note: line(48, 'What happened there, in a few words, e.g. "Price cut to $9".'),
    })
    .optional()
    .describe("One point of the main series to annotate: a ring on the line and a short note above the chart."),
  yMin: z
    .number()
    .finite()
    .optional()
    .describe("Lowest value of the y-axis (never above the data). Default 0; a rounded floor instead when values go below 0 or all lie above 70% of the highest."),
};

type ChartShape = { labels: string[]; series: Array<{ name: string; values: number[] }>; highlight?: { index: number } };

/** Values must match the labels one to one; the highlight must point at a label. */
export function checkLineChart(fill: ChartShape, ctx: z.RefinementCtx): void {
  const n = fill.labels.length;
  fill.series.forEach((s, i) => {
    if (s.values.length !== n) {
      ctx.addIssue({
        code: "custom",
        path: ["series", i, "values"],
        message: `series[${i}] ("${s.name}") has ${s.values.length} values but there are ${n} labels: give exactly one value per label.`,
      });
    }
  });
  if (fill.highlight && fill.highlight.index >= n) {
    ctx.addIssue({
      code: "custom",
      path: ["highlight", "index"],
      message: `highlight.index ${fill.highlight.index} points past the last label (index ${n - 1}).`,
    });
  }
}

export const lineChartFill = z.object(shape).superRefine(checkLineChart);
export type LineChartFill = z.output<typeof lineChartFill>;

export interface LineChartOptions {
  /** Milliseconds before the lines start drawing, to follow a headline. */
  delay?: number;
  /** Click step that draws the main line with its area, note and end value (the comparison line stays). */
  step?: number;
}

function decimalsOf(v: number): number {
  for (let d = 0; d < 3; d++) if (Math.abs(Math.round(v * 10 ** d) - v * 10 ** d) < 1e-6) return d;
  return 2;
}

function format(v: number, d: number, prefix = "", suffix = ""): string {
  const abs = Math.abs(v);
  const digits = abs >= 1000 ? abs.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }) : abs.toFixed(d);
  const negative = v < 0 && abs >= 0.5 * 10 ** -d;
  // A typographic minus (U+2212), as wide as a plus and level with the figures.
  return `${negative ? "\u2212" : ""}${prefix}${digits}${suffix}`;
}

/** A y-axis with 2 to 4 even steps (3 to 5 gridlines) at round values. */
export function niceScale(values: number[], yMin?: number): { lo: number; hi: number; ticks: number[]; decimals: number } {
  const min = Math.min(...values);
  let max = Math.max(...values);
  // A flat series sits in the middle of the axis; otherwise a zoomed axis leaves a little room below.
  const flat = max - min < 1e-9;
  const pad = flat ? Math.abs(max) * 0.25 || 1 : (max - min) * 0.15;
  let lo: number;
  if (yMin !== undefined) lo = Math.min(yMin, min);
  else if (min < 0 || (max > 0 && min >= 0.7 * max)) lo = min >= 0 ? Math.max(0, min - pad) : min - pad;
  else lo = 0;
  if (flat) max += pad;
  if (max - lo < 1e-9) max = lo + 1;
  // Steps of 2.5 only where they stay whole numbers, or where the data have decimals anyway.
  const fractional = values.some((v) => !Number.isInteger(v));
  for (let e = -3; e < 16; e++) {
    for (const m of e >= 1 || (fractional && e === 0) ? [1, 2, 2.5, 5] : [1, 2, 5]) {
      const step = Number((m * 10 ** e).toPrecision(6));
      const a = Math.floor(lo / step + 1e-9) * step;
      const b = Math.ceil(max / step - 1e-9) * step;
      const n = Math.round((b - a) / step);
      if (n <= 4) {
        const ticks = Array.from({ length: n + 1 }, (_, k) => Number((a + k * step).toPrecision(12)));
        return { lo: ticks[0], hi: ticks[n], ticks, decimals: decimalsOf(step) };
      }
    }
  }
  return { lo, hi: max, ticks: [lo, max], decimals: 2 };
}

/** Width of a string in em, measured on Inter (the widest theme font), to size gutters without measuring. */
export function ems(s: string): number {
  let w = 0;
  for (const c of s) w += /[.,:;' ]/.test(c) ? 0.28 : /[%@MW]/.test(c) ? 0.96 : /[mw]/.test(c) ? 0.85 : /[A-Z]/.test(c) ? 0.72 : /[a-z]/.test(c) ? 0.56 : 0.66;
  return w;
}

/**
 * The x labels to show when labels `px` wide would collide in a plot `width` px wide: the
 * highlighted, last and first labels, then a regular rhythm from the first one, with a stride
 * that also lands on the highlighted and the last label where one can (e.g. every third month);
 * labels too close to those give way.
 */
function thin(n: number, px: number, width: number, anchor?: number): Set<number> {
  const min = Math.max(1, Math.ceil((px + 14) / (width / (n - 1))));
  let k = min;
  let best = Infinity;
  for (let c = min; c <= 2 * min; c++) {
    const score = (anchor !== undefined && anchor % c ? 1 : 0) + ((n - 1) % c ? 1 : 0) + (c - min) / (10 * min);
    if (score < best) [best, k] = [score, c];
  }
  const order = [...(anchor === undefined ? [] : [anchor]), n - 1, 0];
  for (let i = k; i < n - 1; i += k) order.push(i);
  const kept: number[] = [];
  for (const i of order) if (kept.every((j) => Math.abs(i - j) >= min)) kept.push(i);
  return new Set(kept);
}

/**
 * When the main line starts and ends drawing, so a slide can time its own pieces to it. The pen
 * moves at one speed, `seg` per segment, and takes twice that for the last one, where it eases out
 * and lands on the end point. On a click it starts at once and is a little quicker.
 */
export function lineChartTiming(n: number, options: LineChartOptions = {}): { seg: number; start: number; end: number } {
  const m = n - 1;
  const click = options.step !== undefined;
  const total = click ? Math.min(820, Math.max(640, 60 * m)) : Math.min(1050, Math.max(850, 90 * m));
  const seg = Math.round(total / (m + 1));
  const start = click ? 0 : (options.delay ?? 0) + 150;
  return { seg, start, end: start + seg * (m + 1) };
}

export function renderLineChart(fill: LineChartFill, options: LineChartOptions = {}): string {
  const n = fill.labels.length;
  const [main, other] = fill.series;
  const { lo, hi, ticks, decimals: tickDecimals } = niceScale(fill.series.flatMap((s) => s.values), fill.yMin);
  const x = (i: number) => num((i / (n - 1)) * 100);
  const y = (v: number) => num(((hi - v) / (hi - lo)) * 100);
  const pre = fill.prefix ?? "";
  const suf = fill.suffix ?? "";
  const last = main.values[n - 1];
  const endText = format(last, fill.decimals ?? Math.max(...main.values.map(decimalsOf)), pre, suf);
  const otherText = other ? format(other.values[n - 1], fill.decimals ?? Math.max(...other.values.map(decimalsOf)), pre, suf) : "";
  // A zero tick reads "0" or "$0", not "0k"; percent and degree signs stay.
  const tickTexts = ticks.map((t) =>
    t === 0 && !/^\s*[%°]/.test(suf) ? `${pre}0` : format(t, Math.min(tickDecimals, decimalsOf(t)), pre, suf),
  );

  // The stage builds first: gridlines grow from the axis, labels and the comparison line fade in.
  // Then the pen draws the main line in one stroke; markers pop as it passes them, the highlight's
  // leader shoots up to its note, and the end point and value land with the pen.
  const { seg, start, end } = lineChartTiming(n, options);
  const click = options.step !== undefined;
  const stepAttr = click ? ` data-step="${Math.max(1, Math.round(options.step ?? 1))}"` : "";
  const at = (ms: number) => ` data-delay="${ms}ms"${stepAttr}`;
  const passes = (i: number) => (i >= n - 1 ? end : start + i * seg);
  const d0 = options.delay ?? 0;
  const stage = ` data-anim="fade" data-delay="${d0 + 80}ms"`;
  const intro = ` data-anim="fade" data-delay="${d0 + 100}ms"`;

  // Gutters fit the tick labels on the left and the end value on the right.
  const labelPx = Math.max(...fill.labels.map((l) => ems(l) * 19));
  const left = Math.max(44, Math.max(...tickTexts.map((t) => ems(t) * 18)) + 24, labelPx / 2 + 4);
  const right = Math.max(ems(endText) * 33 + 34, ems(otherText) * 23 + 34, labelPx / 2 + 4);

  // Labels that would collide are thinned out (a second level below 1000 px, see the container query).
  const hl = fill.highlight && fill.highlight.index < n ? fill.highlight : undefined;
  const wide = thin(n, labelPx, 880, hl?.index);
  const narrow = thin(n, labelPx, 480, hl?.index);
  const labels = fill.labels
    .map((l, i) => {
      const c = cls(!wide.has(i) && "h", !narrow.has(i) && "hn", hl?.index === i && "on");
      return `<span${c ? ` class="${c}"` : ""}>${text(l)}</span>`;
    })
    .join("");

  const base = lo >= 0 ? lo : hi <= 0 ? hi : 0;
  const area = `polygon(0% ${y(base)}%, ${main.values.map((v, i) => `${x(i)}% ${y(v)}%`).join(", ")}, 100% ${y(base)}%)`;
  const grid = ticks.map((t) => `<line${t === base ? ' class="lc-base"' : ""} x2="100" y1="${y(t)}" y2="${y(t)}"/>`).join("");
  const segments = main.values
    .slice(1)
    .map((v, i) => `<line${click ? ` data-anim="draw"${stepAttr}` : ""} x1="${x(i)}%" y1="${y(main.values[i])}%" x2="${x(i + 1)}%" y2="${y(v)}%" style="--i:${i}"/>`)
    .join("");

  let note = "";
  let lead = "";
  let ring = "";
  if (hl) {
    const hx = x(hl.index);
    const hy = y(main.values[hl.index]);
    const t = passes(hl.index);
    note = `<div class="lc-band"><p class="${cls("lc-note", hl.index / (n - 1) > 0.58 && "is-left")}" style="--x:${hx}%" data-anim="fade-up" data-duration="520ms"${at(t + 200)}>${text(hl.note)}</p></div>`;
    lead = `<line class="lc-lead" data-anim="draw" data-duration="360ms"${at(t + 60)} x1="${hx}%" x2="${hx}%" y1="${hy}%" y2="0"/>`;
    ring = `<circle class="lc-ring" data-anim="pop"${at(t)} cx="${hx}%" cy="${hy}%" r="9"/>`;
  }
  // Short series get a dot on every measured point, so the line does not pretend to be continuous.
  const points =
    n <= 7
      ? main.values
          .slice(0, -1)
          .map((v, i) => (i === hl?.index ? "" : `<circle class="lc-pt" data-anim="pop"${at(passes(i))} cx="${x(i)}%" cy="${y(v)}%" r="6"/>`))
          .join("")
      : "";
  const comparison = other
    ? `<polyline points="${other.values.map((v, i) => `${x(i)},${y(v)}`).join(" ")}"/>`
    : "";
  // The comparison's end value, muted, in the same column as the main one and kept 36 px clear of it.
  let otherEnd = "";
  if (other) {
    const [y1, y2] = [y(last), y(other.values[n - 1])];
    const top = Number(y2) >= Number(y1) ? `max(${y2}%, ${y1}% + 36px)` : `min(${y2}%, ${y1}% - 36px)`;
    otherEnd = `<span class="lc-v2" style="top:${top}"${intro}>${text(otherText)}</span>`;
  }

  return `${scopedStyle(css)}
<div class="t-line-chart" style="--lc-l:${num(left, 0, 400, 0)}px;--lc-r:${num(right, 0, 400, 0)}px;--lc-seg:${seg}ms">
  <div class="lc-key"${stage}>${fill.series.map((s) => `<span><i></i>${text(s.name)}</span>`).join("")}</div>
  ${note}
  <div class="lc-y"${stage}>${tickTexts.map((t) => `<span>${text(t)}</span>`).reverse().join("")}</div>
  <div class="lc-plot">
    <div class="lc-area" data-anim="clip-reveal" data-ease="linear" data-duration="${end - start}ms"${at(start)}><i style="clip-path:${attr(area)}"></i></div>
    <svg class="lc-flat" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><g data-anim="grow-x" data-delay="${d0}ms">${grid}</g>${comparison ? `<g${intro}>${comparison}</g>` : ""}</svg>
    <svg aria-hidden="true">${lead}${other ? `<circle class="lc-dot2"${intro} cx="100%" cy="${y(other.values[n - 1])}%" r="6"/>` : ""}<g class="lc-s" style="--t0:${start}ms"${click ? "" : ' data-anim="draw"'}>${segments}</g>${points}${ring}<g class="lc-end" data-anim="pop"${at(end - Math.round(seg / 2))}><circle class="lc-halo" cx="100%" cy="${y(last)}%" r="18"/><circle cx="100%" cy="${y(last)}%" r="8"/></g></svg>
  </div>
  <div class="lc-r"><span style="top:${y(last)}%" data-anim="mask-up" data-duration="560ms"${at(end - 40)}>${text(endText)}</span>${otherEnd}</div>
  <div class="lc-x"${stage}>${labels}</div>
</div>`;
}

export default defineTemplate({
  id: "line-chart",
  kind: "block",
  name: "Line chart",
  category: "data",
  useWhen: "A trend over 4 to 16 periods: one accent line, an optional muted comparison and one annotated point.",
  motion: ["draw", "entrance"],
  notes:
    "Fills its container in width and height (at least 360 px tall); points sit in percent of .lc-plot so text and strokes keep their real size, and the main line must stay <line> segments (a stretched viewBox breaks its draw-in). The main line is .lc-s (accent, stroke-width 5), drawn at --lc-seg per segment (set on the root; the last segment takes twice as long and eases out, so the pen lands on the end point as the dot pops), after the gridlines have grown from the axis; its tint is .lc-area i and its end value the first span in .lc-r; the comparison is the polyline in .lc-flat, colored by --lc-muted, with its end value .lc-v2. --lc-l and --lc-r size the tick and end-value gutters, .lc-note is the highlight note above the plot. X labels that would collide carry h (hidden from 1000 px wide up) or hn (hidden below); remove the class to show one.",
  fill: lineChartFill,
  example: {
    labels: ["Q1 23", "Q2 23", "Q3 23", "Q4 23", "Q1 24", "Q2 24", "Q3 24", "Q4 24", "Q1 25", "Q2 25"],
    series: [
      { name: "Share filed online", values: [14, 16, 19, 22, 31, 44, 53, 58, 63, 67] },
      { name: "State average", values: [12, 13, 14, 16, 17, 19, 21, 22, 24, 25] },
    ],
    suffix: "%",
    highlight: { index: 4, note: "Paper signature dropped from the form" },
  },
  variants: [
    {
      label: "fewest",
      fill: {
        labels: ["2022", "2023", "2024", "2025"],
        series: [{ name: "Paying members", values: [1180, 1420, 1655, 2040] }],
      },
    },
    {
      label: "most-and-longest",
      fill: {
        labels: [
          "Jan 2024", "Feb 2024", "Mar 2024", "Apr 2024", "May 2024", "Jun 2024", "Jul 2024", "Aug 2024",
          "Sep 2024", "Oct 2024", "Nov 2024", "Dec 2024", "Jan 2025", "Feb 2025", "Mar 2025", "Apr 2025",
        ],
        series: [
          { name: "Recurring revenue, Europe", values: [3.12, 3.3, 3.41, 3.62, 3.88, 4.05, 4.21, 4.18, 4.6, 5.02, 5.37, 5.9, 6.41, 6.2, 7.48, 8.15] },
          { name: "Recurring revenue, Americas", values: [4.4, 4.48, 4.52, 4.61, 4.7, 4.74, 4.9, 4.95, 5.01, 5.12, 5.2, 5.24, 5.31, 5.36, 5.42, 5.5] },
        ],
        prefix: "$",
        suffix: "M",
        decimals: 2,
        highlight: { index: 13, note: "Self-serve checkout opens in all EU countries" },
      },
    },
    {
      label: "negative",
      fill: {
        labels: ["2019", "2020", "2021", "2022", "2023", "2024"],
        series: [{ name: "Net migration, thousands", values: [4.2, 1.1, -2.6, -5.8, -3.1, 0.4] }],
        decimals: 1,
        highlight: { index: 0, note: "Last year before the plant closed" },
      },
    },
    {
      label: "narrow-range",
      fill: {
        labels: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
        series: [
          { name: "On-time departures", values: [93.1, 94.4, 92.8, 95.2, 96.1, 96.8, 97.4] },
          { name: "Target", values: [95, 95, 95, 95, 95, 95, 95] },
        ],
        suffix: "%",
        highlight: { index: 6, note: "New dispatch rules live" },
      },
    },
  ],
  render: (fill) => renderLineChart(fill),
});
