import { z } from "zod";
import { cls, counter, defineTemplate, line, num, reveal, rich, richLine, scopedStyle, step, text } from "../kit.js";

const MAX_W = 860; // width of the widest bar in px (--max)
const FLOOR = 2; // narrowest bar, in percent of the widest, so a tiny stage still shows

/** Target bar and gap heights by number of stages; rows shrink when the headline takes more room. */
const SIZES: Record<number, { bar: number; gap: number }> = {
  3: { bar: 104, gap: 84 },
  4: { bar: 88, gap: 68 },
  5: { bar: 76, gap: 56 },
  6: { bar: 64, gap: 48 },
};

const css = `
.t-funnel { --max: ${MAX_W}px; --bar-fill: color-mix(in srgb, var(--dm-ink) 16%, transparent); --cone-fill: color-mix(in srgb, var(--dm-ink) 7%, transparent); }
.t-funnel .t-head { font-size: 64px; line-height: 1.06; max-width: 1500px; padding-top: 8px; margin-bottom: 48px; }
.t-funnel.is-long .t-head { font-size: 54px; line-height: 1.08; }
.t-funnel .t-body { flex: 1; min-height: 0; display: flex; flex-direction: column; justify-content: center; }
.t-funnel .t-stage { flex: 0 1 auto; min-height: 0; display: flex; flex-direction: column; }
.t-funnel .t-row, .t-funnel .t-gap { position: relative; }
.t-funnel .t-row { flex: 0 1 var(--bar-h); min-height: 44px; }
.t-funnel .t-gap { flex: 0 1 var(--gap-h); min-height: 32px; }
.t-funnel .t-bar { position: absolute; top: 0; bottom: 0; left: calc(50% - var(--max) * var(--w) / 200); width: calc(var(--max) * var(--w) / 100); display: flex; align-items: center; justify-content: center; border-radius: calc(var(--dm-radius) * .3); }
.t-funnel .t-bar .t-bg { position: absolute; inset: 0; border-radius: inherit; background: var(--bar-fill); transform-origin: 50% 50%; }
.t-funnel .t-v { position: relative; font: 800 36px/1 var(--dm-display-font); color: var(--dm-ink); font-variant-numeric: tabular-nums; white-space: nowrap; }
.t-funnel .is-out .t-v { position: absolute; left: calc(100% + 18px); }
.t-funnel .t-lab { position: absolute; top: 0; bottom: 0; right: calc(50% + var(--max) * var(--w) / 200 + 28px); width: 380px; display: flex; align-items: center; justify-content: flex-end; text-align: right; font-size: 26px; font-weight: 600; line-height: 1.15; color: var(--dm-ink); }
.t-funnel .t-cone { position: absolute; left: calc(50% - var(--max) / 2); width: var(--max); height: 100%; fill: var(--cone-fill); }
.t-funnel .t-pct { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: 22px; font-weight: 600; color: var(--dm-ink-2); white-space: nowrap; }
.t-funnel .is-out .t-pct { justify-content: flex-start; padding-left: calc(50% + var(--max) * var(--wm) / 200 + 18px); }
.t-funnel .t-hot { position: absolute; inset: 0; }
.t-funnel .t-hot .t-cone { fill: color-mix(in srgb, var(--dm-accent) 85%, transparent); transform-origin: 50% 50%; }
.t-funnel .t-hot .t-pct { font-size: 26px; font-weight: 800; color: var(--dm-bg); }
.t-funnel .is-out .t-hot .t-pct { color: var(--dm-accent); }
.t-funnel .t-note { position: absolute; top: 0; bottom: 0; right: 0; left: calc(50% + var(--max) * var(--wm) / 200 + var(--sx)); display: flex; align-items: center; gap: 20px; font-size: 24px; line-height: 1.35; color: var(--dm-ink-2); }
.t-funnel .t-note::before { content: ""; flex: none; width: calc(var(--max) * (var(--wt) - var(--wm)) / 200 + var(--tx)); height: 2px; background: var(--dm-accent); }
.t-funnel .t-note span { max-width: 400px; text-wrap: pretty; }
.t-funnel.is-dense .t-v { font-size: 30px; }
.t-funnel.is-dense .t-lab { font-size: 24px; }
.t-funnel .t-source { margin: 24px 0 0; font-size: 18px; color: var(--dm-ink-3); }
`;

/** Width of a figure in px, measured on Inter (the widest theme font): digits, separators, percent sign. */
function figWidth(t: string, fs: number): number {
  let em = 0;
  for (const ch of t) em += /[0-9]/.test(ch) ? 0.68 : ".,".includes(ch) ? 0.3 : ch === "%" ? 0.96 : 0.62;
  return em * fs;
}

/** Step conversion as text: one decimal under 10 percent, whole numbers above. */
function pct(value: number): string {
  return value > 0 && value < 9.95 ? `${value.toFixed(1)}%` : `${Math.round(value)}%`;
}

export default defineTemplate({
  id: "funnel",
  kind: "slide",
  name: "Funnel",
  category: "data",
  useWhen: "A conversion funnel of three to six stages, with step conversion and the largest drop called out.",
  motion: ["entrance", "stagger", "counter", "steps", "spotlight"],
  notes:
    "Each stage is a .t-row whose --w (percent of the widest bar, --max on the root) sets the .t-bar width, true to the value down to a 2% floor; its fill is the inner .t-bg, which grows from the center line while the figure counts and the label, hugging the bar's left edge, slides out. Between stages a .t-gap holds the taper (.t-cone SVG polygon) and the step conversion (.t-pct); a figure or percentage too wide for its bar or taper sits to its right via .is-out (remove the class if you widen the bar). The gap with the lowest conversion is .is-drop: its .t-hot layer (accent taper, grow-x from the center line, and percentage) opens as the last bar lands, then the optional .t-note slides out; its offsets --sx/--tx clear outside figures. Colors are --bar-fill and --cone-fill on the root, heights --bar-h and --gap-h. With reveal \"click\" each later stage arrives with its taper on a click, and the click that brings the drop spotlights it with the bar above (data-focus) until the next click.",
  fill: z.object({
    headline: richLine(110, "The claim the funnel proves, as a full sentence; mark the decisive words.").optional(),
    stages: z
      .array(
        z.object({
          label: line(30, 'Stage name, e.g. "Started a trial".'),
          value: z.number().min(0).max(1e9).describe("How many reached this stage (people, accounts, deals)."),
        }),
      )
      .min(3)
      .max(6)
      .describe("Three to six stages, top of the funnel first. Percentages between stages are computed."),
    takeaway: line(120, "The one thing to remember about the largest drop: why it happens or what it costs, in one sentence beside it.").optional(),
    source: line(120, 'Where the figures come from; shown after "Source:".').optional(),
    reveal: reveal.describe('"click" adds one stage with its taper per click/→, top to bottom; "auto" pours the funnel in with the slide.'),
  }),
  example: {
    headline: "Trials stall at the invite: <em>six in ten</em> never bring in a colleague.",
    stages: [
      { label: "Signed up for a trial", value: 18240 },
      { label: "Connected a data source", value: 11560 },
      { label: "Invited a colleague", value: 4730 },
      { label: "Built a first report", value: 3890 },
      { label: "Converted to paid", value: 2150 },
    ],
    takeaway: "Inviting someone needs an admin role, and most trial users do not have one.",
    source: "Product analytics, trial cohorts January to June 2025, n = 18,240 accounts",
    reveal: "auto",
  },
  variants: [
    {
      label: "fewest",
      fill: {
        stages: [
          { label: "Applied online", value: 2480 },
          { label: "Documents complete", value: 1910 },
          { label: "Permit issued", value: 1620 },
        ],
      },
    },
    {
      label: "most-and-longest",
      fill: {
        headline: "Only <em>one in fifty</em> store visitors completes an order, and most of them leave before the cart.",
        stages: [
          { label: "Visited a product page online", value: 1284000 },
          { label: "Added an item to the cart", value: 196400 },
          { label: "Started the checkout process", value: 88200 },
          { label: "Entered shipping and payment", value: 41700 },
          { label: "Reached the order review page", value: 31900 },
          { label: "Completed and paid the order", value: 24650 },
        ],
        takeaway: "Product pages load in 4.8 seconds on mobile, and 71 percent of visits come from phones.",
        source: "Web analytics for all storefronts, September to November 2025, sessions deduplicated by device",
        reveal: "click",
      },
    },
    {
      label: "steep",
      fill: {
        headline: "We hire <em>11 of 640</em> applicants, and only one in seven interview loops ends in an offer.",
        stages: [
          { label: "Applications", value: 640 },
          { label: "Phone screens", value: 210 },
          { label: "Interview loops", value: 96 },
          { label: "Offers", value: 14 },
          { label: "Hires", value: 11 },
        ],
        takeaway: "Two of three rejected loops fail on the system design round.",
        source: "Applicant tracking system, engineering roles, 2025",
        reveal: "click",
      },
    },
  ],
  title: (fill) => {
    if (fill.headline) return fill.headline.replace(/<[^>]+>/g, "");
    const first = fill.stages[0];
    const last = fill.stages[fill.stages.length - 1];
    const lc = (t: string) => (/^[A-Z][a-z]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t);
    return first.value > 0
      ? `${pct((last.value / first.value) * 100)} get from ${lc(first.label)} to ${lc(last.label)}`
      : `From ${lc(first.label)} to ${lc(last.label)}`;
  },
  render: (fill) => {
    const click = fill.reveal === "click";
    const n = fill.stages.length;
    const size = SIZES[n] ?? SIZES[6];
    const dense = n >= 5;
    const max = Math.max(...fill.stages.map((s) => s.value), 0);
    const group = max >= 1000;
    const decimals = fill.stages.some((s) => !Number.isInteger(s.value)) ? 1 : 0;
    const valueFont = dense ? 30 : 36;

    // Widths are true to the values (percent of the widest bar) down to a thin floor. A figure that
    // does not fit inside its bar, or a percentage that does not fit its taper, moves to the right (.is-out).
    const px = (w: number) => (w / 100) * MAX_W;
    const widths = fill.stages.map((s) => Math.min(100, Math.max(FLOOR, max > 0 ? (s.value / max) * 100 : 0)));
    const figs = fill.stages.map((s) => counter(s.value, { group, decimals }));
    const valueW = figs.map((c) => figWidth(c.text, valueFont));
    const rowOut = widths.map((w, i) => px(w) < valueW[i] + 32);
    const rates = fill.stages.map((s, i) => (i && fill.stages[i - 1].value > 0 ? (s.value / fill.stages[i - 1].value) * 100 : null));
    let drop = -1;
    rates.forEach((r, i) => {
      if (r !== null && r < 100 && (drop < 0 || r < (rates[drop] ?? Infinity))) drop = i;
    });
    const mids = widths.map((w, i) => (i ? (widths[i - 1] + w) / 2 : w));
    const pctW = rates.map((r, i) => (r === null ? 0 : figWidth(pct(r), i === drop ? 26 : 22)));
    const gapOut = mids.map((m, i) => i > 0 && rates[i] !== null && px(m) < pctW[i] + 20);

    // The takeaway starts right of everything beside the drop: both bars, figures set outside them, and the
    // outside percentages around them. Each candidate is [width percent, px offset] from the center line.
    const noteVars = (i: number) => {
      const sx = gapOut[i] ? 18 + pctW[i] + 14 : 12;
      const cands: Array<[number, number]> = [[mids[i], sx + 52]];
      for (const j of [i - 1, i]) cands.push([widths[j], rowOut[j] ? 18 + valueW[j] + 40 : 72]);
      for (const j of [i - 1, i + 1]) if (gapOut[j]) cands.push([mids[j], 18 + pctW[j] + 40]);
      const [wt, b] = cands.reduce((m, c) => (px(c[0]) / 2 + c[1] > px(m[0]) / 2 + m[1] ? c : m));
      return `--sx:${Math.round(sx)}px;--wt:${num(wt, 0, 100, 1)};--tx:${Math.round(b - 20 - sx)}px`;
    };

    // Auto: the bars grow from the center line one after another, each label pushed out to the left and
    // its figure counting; the drop's accent taper opens as the last bar lands, then the takeaway slides out.
    // Click: stage 0 arrives with the slide, every later stage plays the same moves, faster, from its click.
    const gapMs = n >= 5 ? 90 : 110;
    const start = (i: number) => 240 + i * gapMs;
    const hot = start(n - 1) + 240;
    const fast = (i: number) => click && i > 0;
    const t = (i: number, autoMs: number, clickMs: number) => (fast(i) ? clickMs : start(i) + autoMs);
    const anim = (name: string, ms: number, duration?: number) =>
      ` data-anim="${name}" data-delay="${Math.round(ms)}ms"${duration ? ` data-duration="${duration}ms"` : ""}`;
    // The click that brings the largest drop spotlights it with the bar above; the next click lifts it.
    const spot = click && drop > 1;
    const stages = fill.stages
      .map((s, i) => {
        const c = figs[i];
        const lift = spot && i === drop - 1;
        const row = `<div class="${cls("t-row", rowOut[i] && "is-out")}" style="--w:${num(widths[i], 0, 100, 1)}"${lift ? ` data-focus="${drop}"` : ""}><div class="t-lab"${anim("fade-left", t(i, 100, 100), fast(i) ? 480 : 0)}>${text(s.label)}</div><div class="t-bar"><i class="t-bg"${anim("grow-x", t(i, 0, 60), fast(i) ? 520 : 700)}></i><span class="t-v"${c.attrs}${anim("fade", t(i, 80, 100), fast(i) ? 600 : 0)}>${c.text}</span></div></div>`;
        const stepAttrs = fast(i) ? `${anim("fade", 0, 200)}${step("click", i)}${spot && i === drop ? ` data-focus="${drop}"` : ""}` : "";
        if (!i) return `<div class="t-stage">${row}</div>`;
        const [a, b] = [widths[i - 1] / 2, widths[i] / 2];
        const cone = (attrs = "") =>
          `<svg class="t-cone"${attrs} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polygon points="${num(50 - a)},0 ${num(50 + a)},0 ${num(50 + b)},100 ${num(50 - b)},100"/></svg>`;
        const rate = rates[i];
        const label = (attrs = "") => (rate === null ? "" : `<div class="t-pct"${attrs}>${pct(rate)}</div>`);
        const isDrop = i === drop;
        // The drop's accent taper opens from the center line, then its percentage appears.
        const lit = isDrop
          ? `<div class="t-hot">${cone(anim("grow-x", click ? 200 : hot, click ? 420 : 600))}${label(anim("fade", click ? 300 : hot + 180, click ? 340 : 0))}</div>`
          : label(anim("fade", t(i, 200, 180), fast(i) ? 400 : 0));
        const note =
          isDrop && fill.takeaway
            ? `<div class="t-note" style="${noteVars(i)}"${anim("fade-right", click ? 280 : hot + 220, click ? 380 : 520)}><span>${text(fill.takeaway)}</span></div>`
            : "";
        const wm = gapOut[i] || note ? ` style="--wm:${num(mids[i], 0, 100, 1)}"` : "";
        const gap = `<div class="${cls("t-gap", isDrop && "is-drop", gapOut[i] && "is-out")}"${wm}>${cone(anim("fade", t(i, 40, 0), fast(i) ? 320 : 0))}${lit}${note}</div>`;
        return `<div class="t-stage"${stepAttrs}${lift ? " data-focus-group" : ""}>${gap}${row}</div>`;
      })
      .join("");

    const long = (fill.headline ?? "").replace(/<[^>]+>/g, "").length > 64;
    return `${scopedStyle(css)}
<div class="${cls("content", "t-funnel", dense && "is-dense", long && "is-long")}" style="--bar-h:${size.bar}px;--gap-h:${size.gap}px">
  ${fill.headline ? `<h2 class="h2 t-head" data-anim="mask-up" data-duration="820ms">${rich(fill.headline)}</h2>` : ""}
  <div class="t-body"${spot ? " data-focus-group" : ""}>${stages}</div>
  ${fill.source ? `<p class="t-source" data-anim="fade" data-delay="${click ? 700 : 900}ms">Source: ${text(fill.source)}</p>` : ""}
</div>`;
  },
});
