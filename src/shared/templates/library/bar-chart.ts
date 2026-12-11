import { z } from "zod";
import { cls, defineTemplate, line, reveal, rich, richLine, scopedStyle, step, text } from "../kit.js";
import { barsFill, checkHighlight, renderBars } from "./bars.js";

const css = `
.t-bar-chart .t-head { font-size: 64px; line-height: 1.06; max-width: 1500px; padding-top: 8px; }
.t-bar-chart .t-head.keep-em em { white-space: nowrap; }
.t-bar-chart.is-long .t-head { font-size: 54px; line-height: 1.1; }
.t-bar-chart .t-chart { flex: 1; min-height: 0; display: flex; flex-direction: column; justify-content: center; padding: 44px 0 64px; }
.t-bar-chart.is-few .t-bars { --bars-bar: 80px; --bars-pad: 28px; --bars-label: 36px; --bars-value: 52px; }
.t-bar-chart.is-roomy .t-bars { --bars-bar: 56px; --bars-pad: 16px; --bars-label: 32px; --bars-value: 38px; }
.t-bar-chart .t-source { margin: 0; font-size: 18px; letter-spacing: 0.02em; color: var(--dm-ink-3); }
`;

/** The headline without the tags rich() keeps. */
const plain = (s: string) => s.replace(/<\/?(em|strong)>|<br\s*\/?>/g, "");

export default defineTemplate({
  id: "bar-chart",
  kind: "slide",
  name: "Bar chart",
  category: "data",
  useWhen: "A claim proven by two to ten compared values, one bar highlighted, with an optional takeaway beside it.",
  motion: ["entrance", "stagger", "counter", "steps", "spotlight"],
  notes:
    "The headline is an .h2 (.t-head, 54px with .is-long); the chart is the bars block (.t-bars, see its notes) inside .t-chart, which centers it in the remaining height, and the root's .is-few (up to 3 bars) and .is-roomy (4 or 5) set larger --bars-* sizes so short charts fill the slide. The takeaway is .t-note, a third grid column of width --bars-note-w on the highlighted bar's row, joined to its value by the .t-lead line; .at-down, .at-mid and .at-up hang it below, across or above that row, and .is-free centers it beside the chart when nothing is highlighted. Recolor through --bars-color and --bars-muted rather than per bar, and keep exactly one bar in the accent. The headline masks up as one piece and the bars grow right behind it (see the bars block); with reveal \"click\" the leader and takeaway carry data-step=\"1\", and that click also spotlights the highlighted row (data-focus=\"1\" on its label, track and .t-note, data-focus-group on .t-grid, --dm-focus-dim on .t-bars), while the bars always enter with the slide.",
  fill: z
    .object({
      headline: richLine(110, "The claim the chart proves, as a full sentence; mark the decisive words."),
      ...barsFill.shape,
      takeaway: richLine(
        130,
        "The one thing to remember, in one or two sentences beside the chart; a line joins it to the highlighted bar.",
      ).optional(),
      source: line(120, 'Where the figures come from; shown after "Source:".').optional(),
      reveal: reveal.describe('"click" holds the takeaway back until the next click; "auto" shows it after the bars.'),
    })
    .superRefine(checkHighlight),
  example: {
    headline: "A heat pump heats a family home for <em>a third less</em> than a gas boiler.",
    items: [
      { label: "Oil boiler", value: 2310 },
      { label: "Gas boiler", value: 1840 },
      { label: "District heating", value: 1690 },
      { label: "Wood pellets", value: 1560 },
      { label: "Heat pump", value: 1220 },
    ],
    prefix: "€",
    highlight: "Heat pump",
    sort: "desc",
    takeaway: "At current tariffs the higher purchase price pays for itself in about eight years.",
    source: "Annual heating cost of a 140 m² detached house, regional energy agency, 2025",
  },
  variants: [
    {
      label: "fewest",
      fill: {
        headline: "Night buses now carry <em>twice as many</em> riders as the old shuttle.",
        items: [
          { label: "Shuttle, 2023", value: 410 },
          { label: "Night bus, 2025", value: 860 },
        ],
      },
    },
    {
      label: "takeaway-without-highlight",
      fill: {
        headline: "Most of a permit's eleven days are spent <em>waiting</em>, not working.",
        items: [
          { label: "Waiting for sign-off", value: 6.5 },
          { label: "Review", value: 2.5 },
          { label: "Corrections", value: 1.5 },
          { label: "Filing", value: 0.5 },
        ],
        suffix: " days",
        takeaway: "Cutting the queue between offices saves more time than any faster reviewer could.",
        source: "Process audit of 412 permits, building department, 2025",
      },
    },
    {
      label: "top-highlight",
      fill: {
        headline: "The app now brings in <em>more orders</em> than all other channels combined.",
        items: [
          { label: "Mobile app", value: 54 },
          { label: "Website", value: 27 },
          { label: "Marketplaces", value: 13 },
          { label: "Phone orders", value: 6 },
        ],
        suffix: "%",
        highlight: "Mobile app",
        takeaway: "Two thirds of app orders come from repeat customers reordering a saved basket.",
        source: "Order data, January to June 2025, 412,000 orders",
      },
    },
    {
      label: "most-and-longest",
      fill: {
        headline: "Riverside built the most new bike lanes, yet <em>three districts</em> still cycle more than it does.",
        items: [
          { label: "Harbour front and the old warehouses", value: 31.4 },
          { label: "University quarter around the campus", value: 38.2 },
          { label: "Old town inside the medieval walls", value: 12.6 },
          { label: "Riverside estates on the east bank", value: 27.9 },
          { label: "Northern suburbs past the ring road", value: 9.8 },
          { label: "Station district and the new market", value: 22.5 },
          { label: "Garden city with its terraced houses", value: 29.1 },
          { label: "Industrial park along the canal", value: 6.4 },
          { label: "Hillside villas above the vineyards", value: 4.7 },
          { label: "Western ring and the trade fair area", value: 15.3 },
        ],
        suffix: "%",
        sort: "desc",
        highlight: "Riverside estates on the east bank",
        takeaway:
          "All three districts ahead have secure bike parking at every station, which Riverside still lacks two years after its lanes opened.",
        source: "Household travel survey, share of all trips made by bike, autumn 2025, 6,800 respondents in ten districts",
        reveal: "click",
      },
    },
  ],
  title: (fill) => plain(fill.headline),
  render: (fill) => {
    const { headline, takeaway, source, reveal: mode, ...bars } = fill;
    // The headline masks up as one piece; the bars carry the wow right behind it.
    const click = mode === "click" && takeaway !== undefined;
    const chart = renderBars(bars, {
      delay: 180,
      note: takeaway ? rich(takeaway) : undefined,
      noteStep: click ? step(mode, 1) : undefined,
      focus: click ? 1 : undefined,
    });
    const n = bars.items.length;
    return `${scopedStyle(css)}
<div class="${cls("content", "t-bar-chart", plain(headline).length > 72 && "is-long", n <= 3 && "is-few", n > 3 && n <= 5 && "is-roomy")}">
  <h2 class="${cls("h2", "t-head", !/<em>[^<]{29,}<\/em>/.test(headline) && "keep-em")}" data-anim="mask-up">${rich(headline)}</h2>
  <div class="t-chart">${chart}</div>
  ${source ? `<p class="t-source" data-anim="fade" data-delay="700ms">Source: ${text(source)}</p>` : ""}
</div>`;
  },
});
