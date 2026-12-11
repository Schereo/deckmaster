import { z } from "zod";
import { cls, counter, defineTemplate, line, num, reveal, rich, richLine, scopedStyle, text } from "../kit.js";
import { checkLineChart, ems, lineChartFill, lineChartTiming, niceScale, renderLineChart } from "./line-chart.js";

const css = `
.t-trend .t-head { max-width: 1440px; padding-top: 6px; font-size: 64px; line-height: 1.06; }
.t-trend.is-long .t-head { font-size: 54px; max-width: none; }
.t-trend .t-head .nw { white-space: nowrap; }
.t-trend .t-body { flex: 1; min-height: 0; display: flex; gap: 72px; margin-top: 52px; }
.t-trend .t-chart { flex: 1; min-width: 0; }
.t-trend .t-key { flex: none; width: 420px; position: relative; container-type: inline-size; }
.t-trend .t-key .stat { position: absolute; left: 0; right: 0; padding: 4px 0 8px 40px; border-left: 2px solid var(--dm-line); }
.t-trend .t-key .v { font-size: min(150px, calc((100cqi - 42px) / var(--w))); line-height: 0.92; white-space: nowrap; }
.t-trend .t-key .l { margin-top: 20px; font-size: 24px; font-weight: 500; line-height: 1.35; color: var(--dm-ink-2); text-wrap: balance; }
.t-trend .t-source { margin: 30px 0 0; font-size: 18px; letter-spacing: 0.02em; color: var(--dm-ink-3); }
`;

/**
 * "+38%" counts up from 0 when its text is a number with at most a sign and a currency symbol
 * in front; anything else ("Q3", "No. 1") stays as written. A leading hyphen becomes a typographic minus and counts as part of the prefix, so
 * "-50%" shows as "−50%" and runs through "−12%", "−31%" like a gain would.
 */
function countUp(value: string): { attrs: string; text: string } {
  const shown = value.replace(/^-(?=\D?\d)/, "\u2212");
  const m = /^(\D*?)(\d[\d,]*(?:\.\d+)?)(\D*)$/.exec(shown);
  if (m) {
    const c = counter(Number(m[2].replace(/,/g, "")), {
      prefix: m[1],
      suffix: m[3],
      decimals: (m[2].split(".")[1] ?? "").length,
      group: m[2].includes(","),
    });
    if (/^[+\u2212~]?[$€£¥]?$/.test(m[1]) && c.text === text(shown)) return c;
  }
  return { attrs: "", text: text(shown) };
}

const fill = z
  .object({
    headline: richLine(120, "The claim the trend proves, as a full sentence; mark the decisive words."),
    ...lineChartFill.shape,
    keyNumber: z
      .object({
        value: line(8, 'The number to remember, e.g. "+38%", "-12%", "$4.2M" or "2.1 pts". Numbers count up; other text stays as written.'),
        label: line(64, "What the number measures, in a few words."),
      })
      .optional()
      .describe("A key figure beside the end of the line. Leave it out to give the chart the full width."),
    source: line(120, 'Where the data come from; shown after "Source:".').optional(),
    reveal: reveal.describe('"click" shows the axis and comparison first, draws the main line on the first click/→ and counts up the key number on the second; "auto" plays it all with the slide.'),
  })
  .superRefine(checkLineChart);

export default defineTemplate({
  id: "trend",
  kind: "slide",
  name: "Trend",
  category: "data",
  useWhen: "A claim about change over time: a line chart with one key number beside where the line ends.",
  motion: ["entrance", "draw", "counter", "steps"],
  notes:
    "Wraps the line-chart block (.t-chart) and a key figure in a 420 px rail (.t-key .stat; .v shrinks to fit via --w). The figure sits level with the end of the main line (inline top: clamp(...)), so the line lands on it; delete that top to pin it elsewhere, or leave out keyNumber to give the chart the full width. The headline masks up; as the pen lands, the figure's rule fades in and .v zooms in and counts up (data-delay on .stat, .v and .l); with reveal \"click\" the comparison shows first, the main line draws on the first click and the figure zooms in on the second. Hyphenated words in the headline sit in .nw so a balanced line never breaks at the hyphen. Chart classes and timing: see the line-chart block.",
  fill,
  example: {
    headline: "Line 4 gained riders as soon as trams ran <em>every 10 minutes</em>.",
    labels: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
    series: [
      { name: "Weekday riders, 2025", values: [18.2, 18.9, 19.4, 19.1, 21.6, 23.8, 24.9, 25.3, 26.4, 27.1, 26.8, 27.5] },
      { name: "2024", values: [17.6, 18.0, 18.5, 18.3, 18.8, 19.0, 18.4, 18.7, 19.6, 19.9, 19.7, 19.9] },
    ],
    suffix: "k",
    decimals: 1,
    highlight: { index: 4, note: "10-minute service starts" },
    keyNumber: { value: "+38%", label: "weekday riders in December, against December 2024" },
    source: "Automatic passenger counters on Line 4, weekday averages, 2024-2025",
    reveal: "auto",
  },
  variants: [
    {
      label: "fewest",
      fill: {
        headline: "Membership doubled in <em>three years</em>.",
        labels: ["2022", "2023", "2024", "2025"],
        series: [{ name: "Paying members", values: [1020, 1310, 1655, 2040] }],
      },
    },
    {
      label: "most-and-longest",
      fill: {
        headline:
          "Europe overtook the Americas in November and pulled <em>$2.65M ahead</em> once self-serve checkout opened across the EU.",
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
        keyNumber: { value: "+$5.03M", label: "monthly recurring revenue added in Europe since January 2024" },
        source: "Billing system, monthly recurring revenue at month end, January 2024 to April 2025, in US dollars",
        reveal: "click",
      },
    },
    {
      label: "falling",
      fill: {
        headline: "Median wait for a building permit fell <em>below six weeks</em> once reviews ran in parallel.",
        labels: ["Q1 24", "Q2 24", "Q3 24", "Q4 24", "Q1 25", "Q2 25", "Q3 25"],
        series: [{ name: "Median weeks to a permit", values: [11.2, 10.8, 11.4, 8.9, 7.1, 6.2, 5.6] }],
        decimals: 1,
        suffix: " wk",
        highlight: { index: 3, note: "Parallel review starts" },
        keyNumber: { value: "-50%", label: "median wait since the first quarter of 2024" },
        source: "Building department case system, 412 permits per quarter on average",
      },
    },
    {
      label: "level-end",
      fill: {
        headline: "The new wing added floor space but <em>not energy use</em> per square meter.",
        labels: ["2019", "2020", "2021", "2022", "2023", "2024", "2025"],
        series: [{ name: "kWh per square meter", values: [142, 138, 131, 127, 129, 128, 130] }],
        keyNumber: { value: "-8%", label: "energy per square meter since 2019" },
        source: "Facilities metering, city hall campus, 2019-2025",
      },
    },
  ],
  title: (f) => f.headline.replace(/<[^>]+>/g, ""),
  render: (f) => {
    const click = f.reveal === "click";
    const n = f.labels.length;
    const chart = click ? { step: 1 } : { delay: 150 };
    // One gesture: the headline masks up, the pen draws the line, and as it lands on the end point
    // the key number zooms in beside it and counts up (in click mode: line on click 1, number on click 2).
    const { end } = lineChartTiming(n, chart);
    const keyDelay = end - 120;
    let key = "";
    if (f.keyNumber) {
      const count = countUp(f.keyNumber.value);
      const w = ems(f.keyNumber.value) * 1.02;
      // Level with the end of the line: the chart's plot starts below its key row (and note) and
      // ends above the x labels; the figure is centred on the end point and kept inside the rail.
      const { lo, hi } = niceScale(f.series.flatMap((s) => s.values), f.yMin);
      const endY = (hi - f.series[0].values[n - 1]) / (hi - lo);
      const plotTop = 55 + (f.highlight ? (ems(f.highlight.note) * 20 > 400 ? 72 : 46) : 0);
      const half = Math.min(150, 378 / w) * 0.46 + 4;
      const top = `clamp(0px, calc(${plotTop}px + ${num(endY, 0, 1, 3)} * (100% - ${plotTop + 40}px) - ${num(half, 0, 99, 0)}px), 100% - 260px)`;
      // The rule fades in, the number zooms in and counts up, the label follows; in click mode on the second click.
      const t0 = click ? 0 : keyDelay;
      key = `<div class="t-key" style="--w:${num(w, 1, 12)}">
      <div class="stat" style="top:${top}"${click ? ' data-step="2"' : ""} data-anim="fade" data-delay="${t0}ms" data-duration="300ms">
        <div class="v" data-anim="zoom-in" data-delay="${t0}ms" data-duration="${click ? 640 : 760}ms"${count.attrs}>${count.text}</div>
        <div class="l" data-anim="fade-up" data-delay="${t0 + (click ? 180 : 260)}ms" data-duration="480ms">${text(f.keyNumber.label)}</div>
      </div>
    </div>`;
    }
    // A balanced headline must not break after the hyphen of "self-serve" or "10-minute".
    const headline = rich(f.headline).replace(/[^\s<>]*\w-\w[^\s<>]*/g, (w) => `<span class="nw">${w}</span>`);
    return `${scopedStyle(css)}
<div class="${cls("content", "t-trend", f.headline.length > 80 && "is-long")}">
  <h2 class="h2 t-head" data-anim="mask-up">${headline}</h2>
  <div class="t-body">
    <div class="t-chart">${renderLineChart(f, chart)}</div>
    ${key}
  </div>
  ${f.source ? `<p class="t-source" data-anim="fade" data-delay="600ms">Source: ${text(f.source)}</p>` : ""}
</div>`;
  },
});
