import { z } from "zod";
import { cls, defineTemplate, line, num, reveal, rich, richLine, scopedStyle, step, text } from "../kit.js";

/*
 * Plot geometry in px. The CSS below uses the same numbers, so the label
 * placement computed here matches what the browser draws.
 */
const SCALE = 64; // width of the y scale column, height of the x scale row
const PAD_X = 36; // inset of the dot area inside the plot
const PAD_Y = 60; // larger, so dots stay clear of the quadrant names
const PLOT_W = { split: 968, full: 1336 };
const PLOT_H = { plain: 716, captioned: 664 };

const css = `
.t-matrix-2x2 { --fig-w: ${PLOT_W.split + SCALE}px; --plot-h: ${PLOT_H.plain}px; --dot: var(--dm-ink-2); }
.t-matrix-2x2.is-full { --fig-w: ${PLOT_W.full + SCALE}px; }
.t-matrix-2x2.is-full.has-source { --plot-h: ${PLOT_H.captioned}px; }
.t-matrix-2x2 .split { grid-template-columns: 1fr var(--fig-w); gap: 88px; align-items: stretch; }
.t-matrix-2x2.is-full .split { grid-template-columns: var(--fig-w); justify-content: center; }
.t-matrix-2x2 .t-copy { display: flex; flex-direction: column; }
.t-matrix-2x2 .t-head { font-size: 60px; line-height: 1.06; padding-top: 6px; }
.t-matrix-2x2.is-long .t-head { font-size: 50px; }
.t-matrix-2x2 .t-context { font-size: 26px; margin-top: 30px; text-wrap: pretty; }
.t-matrix-2x2 .t-source { margin: auto 0 0; font-size: 18px; color: var(--dm-ink-3); text-wrap: pretty; }
.t-matrix-2x2 .t-fig { margin: 0; display: grid; grid-template: var(--plot-h) ${SCALE}px auto / ${SCALE}px 1fr; }
.t-matrix-2x2 .t-plot { grid-area: 1 / 2; position: relative; }
.t-matrix-2x2 .t-cross { position: absolute; width: 100%; height: 100%; fill: none; stroke: var(--dm-ink-3); stroke-opacity: .5; stroke-width: 2; }
.t-matrix-2x2 .t-scale { display: flex; align-items: center; gap: 16px; height: ${SCALE}px; padding-top: 18px; font-size: 22px; line-height: 1.08; color: var(--dm-ink-2); text-wrap: balance; }
.t-matrix-2x2 .t-scale b { color: var(--dm-ink); text-align: center; }
.t-matrix-2x2 .t-scale span:last-child { text-align: right; }
.t-matrix-2x2 .t-scale i { flex: 1 0 24px; height: 2px; position: relative; background: color-mix(in srgb, var(--dm-ink-3) 55%, transparent); }
.t-matrix-2x2 .t-scale i:last-of-type::after { content: ""; position: absolute; right: 0; top: -5px; width: 10px; height: 10px; border: solid var(--dm-ink-3); border-width: 2px 2px 0 0; transform: rotate(45deg); }
.t-matrix-2x2 .t-xs { grid-area: 2 / 2; }
.t-matrix-2x2 .t-ys { grid-area: 1 / 1; position: relative; }
.t-matrix-2x2 .t-ys .t-scale { position: absolute; top: 100%; width: var(--plot-h); padding: 0 0 14px; transform-origin: 0 0; transform: rotate(-90deg); }
.t-matrix-2x2 figcaption { grid-area: 3 / 2; padding-top: 22px; }
.t-matrix-2x2 .t-q { position: absolute; font: 600 26px/1.2 var(--dm-display-font); color: var(--dm-ink-3); white-space: nowrap; }
.t-matrix-2x2 :is(.q-tl, .q-tr) { top: 8px; }
.t-matrix-2x2 :is(.q-bl, .q-br) { bottom: 8px; }
.t-matrix-2x2 :is(.q-tl, .q-bl) { left: 16px; }
.t-matrix-2x2 :is(.q-tr, .q-br) { right: 16px; }
.t-matrix-2x2 .t-wash { position: absolute; width: 50%; height: 50%; background: color-mix(in srgb, var(--dm-accent) 9%, transparent); }
.t-matrix-2x2 :is(.w-tr, .w-br) { left: 50%; }
.t-matrix-2x2 :is(.w-bl, .w-br) { top: 50%; }
.t-matrix-2x2 .t-wash .t-q { color: var(--dm-accent); }
.t-matrix-2x2 .t-dots { position: absolute; inset: ${PAD_Y}px ${PAD_X}px; --dm-focus-dim: .4; }
.t-matrix-2x2 .t-pt { position: absolute; left: calc(var(--x) * 1%); top: calc(100% - var(--y) * 1%); --r: 9px; }
.t-matrix-2x2 .t-pt i { position: absolute; inset: calc(var(--r) * -1); border-radius: 50%; background: var(--dot); }
.t-matrix-2x2 .t-pt span { position: absolute; font-size: 22px; line-height: 1.2; color: var(--dm-ink-2); white-space: nowrap; }
.t-matrix-2x2 .is-hl { --r: 13px; --dot: var(--dm-accent); }
.t-matrix-2x2 .is-hl i { box-shadow: 0 0 0 9px color-mix(in srgb, var(--dm-accent) 22%, transparent); }
.t-matrix-2x2 .is-hl span { font-size: 26px; font-weight: 700; color: var(--dm-ink); }
.t-matrix-2x2 .at-r span { left: calc(var(--r) + 12px); top: -.6em; }
.t-matrix-2x2 .at-l span { right: calc(var(--r) + 12px); top: -.6em; }
.t-matrix-2x2 .at-t span { left: 0; bottom: calc(var(--r) + 8px); transform: translateX(-50%); }
.t-matrix-2x2 .at-b span { left: 0; top: calc(var(--r) + 8px); transform: translateX(-50%); }
.t-matrix-2x2 .at-tr span { left: 4px; bottom: calc(var(--r) + 6px); }
.t-matrix-2x2 .at-tl span { right: 4px; bottom: calc(var(--r) + 6px); }
.t-matrix-2x2 .at-br span { left: 4px; top: calc(var(--r) + 6px); }
.t-matrix-2x2 .at-bl span { right: 4px; top: calc(var(--r) + 6px); }
`;

type Box = { x0: number; y0: number; x1: number; y1: number };
type Item = { label: string; x: number; y: number; highlight?: boolean };

/** Estimated text width in px, calibrated on Inter (the widest of the theme fonts). */
function textWidth(t: string, fs: number, bold = false): number {
  let em = 0;
  for (const ch of t) {
    if (ch === " ") em += 0.27;
    else if ("fijlrt.,:;'!|()-I/".includes(ch)) em += 0.31;
    else if ("mwMW@%".includes(ch)) em += 0.86;
    else if (/[A-Z]/.test(ch)) em += 0.68;
    else if (/[0-9]/.test(ch)) em += 0.6;
    else em += 0.57;
  }
  return em * fs * (bold ? 1.1 : 1.04) + 6;
}

const overlap = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));

/** Estimated label box for a placement, in plot px (mirrors the .at-* rules). */
function labelBox(at: string, cx: number, cy: number, r: number, w: number, h: number): Box {
  const side = r + 12;
  const vert = r + 8;
  const diag = r + 6;
  switch (at) {
    case "r": return { x0: cx + side, x1: cx + side + w, y0: cy - h / 2, y1: cy + h / 2 };
    case "l": return { x0: cx - side - w, x1: cx - side, y0: cy - h / 2, y1: cy + h / 2 };
    case "t": return { x0: cx - w / 2, x1: cx + w / 2, y0: cy - vert - h, y1: cy - vert };
    case "b": return { x0: cx - w / 2, x1: cx + w / 2, y0: cy + vert, y1: cy + vert + h };
    case "tr": return { x0: cx + 4, x1: cx + 4 + w, y0: cy - diag - h, y1: cy - diag };
    case "tl": return { x0: cx - 4 - w, x1: cx - 4, y0: cy - diag - h, y1: cy - diag };
    case "br": return { x0: cx + 4, x1: cx + 4 + w, y0: cy + diag, y1: cy + diag + h };
    default: return { x0: cx - 4 - w, x1: cx - 4, y0: cy + diag, y1: cy + diag + h };
  }
}

const PLACES: Array<[string, number]> = [["r", 0], ["l", 3], ["t", 5], ["b", 6], ["tr", 8], ["br", 8], ["tl", 9], ["bl", 9]];

/**
 * Picks a label side for every dot: right of the dot unless that runs into
 * an edge, another dot, a label or a quadrant name. Greedy placement over a
 * few fixed orderings, each followed by repair passes; the cheapest wins.
 */
function placeLabels(items: Item[], w: number, h: number, quadNames: string[] | undefined): string[] {
  const iw = w - 2 * PAD_X;
  const ih = h - 2 * PAD_Y;
  const pts = items.map((it) => {
    const fs = it.highlight ? 26 : 22;
    return {
      cx: PAD_X + (it.x / 100) * iw,
      cy: PAD_Y + (1 - it.y / 100) * ih,
      r: it.highlight ? 13 : 9,
      lw: textWidth(it.label, fs, it.highlight),
      lh: fs * 1.2,
    };
  });
  const dots: Box[] = pts.map((p) => ({ x0: p.cx - p.r - 6, x1: p.cx + p.r + 6, y0: p.cy - p.r - 6, y1: p.cy + p.r + 6 }));
  // Quadrant names sit in the outer corners (.q-tl etc.: 16px from the side, 8px from the edge).
  const names: Box[] = (quadNames ?? []).map((q, i) => {
    const qw = textWidth(q, 26, true);
    const x0 = i % 2 ? w - 16 - qw : 16;
    const y0 = i >= 2 ? h - 8 - 32 : 8;
    return { x0: x0 - 8, x1: x0 + qw + 8, y0: y0 - 4, y1: y0 + 36 };
  });
  // Where something has to give, the highlighted item keeps its label and dot clear.
  const weight = (i: number, j: number) => (items[i].highlight || items[j].highlight ? 2 : 1);
  // Every candidate with its cost apart from other labels.
  const cands = pts.map((p, i) =>
    PLACES.map(([at, pref]) => {
      const box = labelBox(at, p.cx, p.cy, p.r, p.lw, p.lh);
      let cost = pref + 50 * (Math.max(0, -box.x0) + Math.max(0, box.x1 - w) + Math.max(0, -box.y0) + Math.max(0, box.y1 - h));
      dots.forEach((d, j) => {
        if (j !== i && overlap(box, d) > 0) cost += (600 + overlap(box, d)) * weight(i, j);
      });
      for (const n of names) if (overlap(box, n) > 0) cost += 300 + overlap(box, n);
      // Labels that straddle the cross read worse than ones inside a quadrant.
      if (box.x0 < w / 2 && box.x1 > w / 2) cost += 15;
      if (box.y0 < h / 2 && box.y1 > h / 2) cost += 15;
      return { at, box, cost };
    }),
  );
  const clash = (i: number, k: number, j: number, kj: number) => {
    const o = overlap(cands[i][k].box, cands[j][kj].box);
    return o > 0 ? (600 + o) * weight(i, j) : 0;
  };
  const costOf = (i: number, k: number, choice: number[]) =>
    cands[i][k].cost + choice.reduce((sum, kj, j) => (j === i || kj < 0 ? sum : sum + clash(i, k, j, kj)), 0);
  const best = (i: number, choice: number[]) => {
    let pick = 0;
    for (let k = 1; k < PLACES.length; k++) if (costOf(i, k, choice) < costOf(i, pick, choice)) pick = k;
    return pick;
  };
  const solve = (order: number[]) => {
    const choice = new Array<number>(items.length).fill(-1);
    for (const i of order) choice[i] = best(i, choice);
    for (let pass = 0; pass < 4; pass++) for (const i of order) choice[i] = best(i, choice);
    const total = choice.reduce((sum, k, i) => sum + cands[i][k].cost + choice.reduce((s2, kj, j) => (j > i ? s2 + clash(i, k, j, kj) : s2), 0), 0);
    return { choice, total };
  };
  // Orderings: highlighted first, then the most crowded first, then a few seeded shuffles.
  const idx = items.map((_, i) => i);
  const lead = (a: number, b: number) => Number(!!items[b].highlight) - Number(!!items[a].highlight);
  const crowd = (i: number) => pts.filter((q) => Math.hypot(q.cx - pts[i].cx, q.cy - pts[i].cy) < 220).length;
  const orders = [[...idx].sort(lead), [...idx].sort((a, b) => lead(a, b) || crowd(b) - crowd(a))];
  let seed = 7;
  for (let t = 0; t < 24; t++) {
    const o = [...idx];
    for (let i = o.length - 1; i > 0; i--) {
      seed = (seed * 16807) % 2147483647;
      const j = seed % (i + 1);
      [o[i], o[j]] = [o[j], o[i]];
    }
    orders.push(o.sort(lead));
  }
  const winner = orders.map(solve).reduce((a, b) => (b.total < a.total ? b : a));
  return winner.choice.map((k) => PLACES[k][0]);
}

const axis = (which: string, eg: string) =>
  z
    .object({
      label: line(24, `What the ${which} axis measures, e.g. "${eg}".`),
      low: line(20, "The low end in two or three words."),
      high: line(20, "The high end in two or three words."),
    })
    .describe(`The ${which} axis.`);

const QUAD_KEYS = ["tl", "tr", "bl", "br"] as const;

export default defineTemplate({
  id: "matrix-2x2",
  kind: "slide",
  name: "2x2 matrix",
  category: "comparison",
  useWhen: "Where options sit on two dimensions: competitors, bets or ideas plotted on a 2x2, one of them highlighted.",
  motion: ["entrance", "draw", "stagger", "steps", "spotlight"],
  notes:
    "Each dot is a .t-pt with --x and --y (0-100) inline and a label side class (.at-r, .at-l, .at-t, .at-b or a diagonal such as .at-tr) chosen to keep labels clear of edges, dots and quadrant names; if you move a dot, or dots sit closer than about 40 px, switch that class or nudge --x/--y. Highlighted items (.is-hl) carry the only accent; when they share a quadrant, it gets the .t-wash tint, whose accent copy of the quadrant name fades in over the ink-3 one (rename both). Plot size comes from --fig-w and --plot-h on the root, the dot color from --dot; the cross is an SVG drawn from the center, the axes are .t-scale rows (low, rule, name, rule, high; the y one is rotated and wraps to two lines when long). In motion the cross draws out of the center, the other dots pop in a quick sweep from left to right and the highlighted items land last (zoom-in) with the tint; with reveal \"click\" they land on the first click, and .t-dots (a data-focus-group) dims the other dots to --dm-focus-dim .4.",
  fill: z.object({
    headline: richLine(110, "The claim the map proves, as a full sentence; mark the decisive words.").optional(),
    context: line(150, "One sentence under the headline: what the map shows or where the positions come from.").optional(),
    x: axis("horizontal", "Coverage"),
    y: axis("vertical", "Price per trip"),
    quadrants: z
      .array(line(24, "A short quadrant name."))
      .length(4)
      .optional()
      .describe("Four quadrant names in the order top-left, top-right, bottom-left, bottom-right."),
    items: z
      .array(
        z.object({
          label: line(24, "The name of the item, short."),
          x: z.number().min(0).max(100).describe("Position on the horizontal axis, 0 (low, left) to 100 (high, right)."),
          y: z.number().min(0).max(100).describe("Position on the vertical axis, 0 (low, bottom) to 100 (high, top)."),
          highlight: z.boolean().optional().describe("Marks the item the slide is about (usually one)."),
        }),
      )
      .min(3)
      .max(10)
      .describe("Three to ten items to plot."),
    source: line(120, 'Where the positions come from; shown after "Source:".').optional(),
    reveal: reveal.describe('"click" plots the other items first and brings in the highlighted ones and their tint on the next click/→; "auto" shows all with the slide.'),
  }),
  example: {
    headline: "An on-demand shuttle would be the only ride to your door <em>under €3</em>.",
    context: "Today a ride to the door costs €8 or more, and everything cheaper runs on a fixed route with fixed stops.",
    x: { label: "Coverage", low: "Fixed route", high: "Door to door" },
    y: { label: "Price per trip", low: "Under €3", high: "Over €12" },
    quadrants: ["Express lines", "Private rides", "Public transit", "Open gap"],
    items: [
      { label: "City bus", x: 20, y: 12 },
      { label: "Tram", x: 12, y: 18 },
      { label: "Regional rail", x: 8, y: 36 },
      { label: "Airport express", x: 24, y: 76 },
      { label: "Taxi", x: 94, y: 92 },
      { label: "Ride hailing", x: 88, y: 74 },
      { label: "Car sharing", x: 66, y: 58 },
      { label: "On-demand shuttle", x: 80, y: 20, highlight: true },
    ],
    source: "City fare tables and mobility survey of 2,140 residents, 2025",
    reveal: "auto",
  },
  variants: [
    {
      label: "fewest",
      fill: {
        x: { label: "Effort", low: "Low", high: "High" },
        y: { label: "Impact", low: "Low", high: "High" },
        items: [
          { label: "Self-service refunds", x: 28, y: 82 },
          { label: "New billing system", x: 86, y: 70 },
          { label: "FAQ rewrite", x: 18, y: 30 },
        ],
      },
    },
    {
      label: "most-and-longest",
      fill: {
        headline: "Of ten roadmap bets, only <em>two promise a big retention gain</em> for under a month of work each.",
        context: "Each bet was scored by product and engineering leads in a joint session; positions are the median of eleven independent estimates.",
        x: { label: "Engineering time needed", low: "Under two weeks", high: "Over one quarter" },
        y: { label: "Expected retention gain", low: "Under one point", high: "Over five points" },
        quadrants: ["Quick wins worth taking", "Big strategic bets", "Fill-ins for slack time", "Costly distractions now"],
        items: [
          { label: "Guided onboarding steps", x: 30, y: 84, highlight: true },
          { label: "Slack and Teams alerts", x: 18, y: 66, highlight: true },
          { label: "Offline mode for mobile", x: 84, y: 80 },
          { label: "Usage-based pricing", x: 70, y: 62 },
          { label: "Custom report builder", x: 90, y: 40 },
          { label: "Dark mode", x: 22, y: 14 },
          { label: "Bulk import from Excel", x: 38, y: 44 },
          { label: "SSO for all plans", x: 56, y: 30 },
          { label: "AI meeting summaries", x: 64, y: 88 },
          { label: "Public status page", x: 10, y: 34 },
        ],
        source: "Roadmap scoring session, product and engineering leads, March 2025, n = 11 estimates per bet",
        reveal: "click",
      },
    },
    {
      label: "edges",
      fill: {
        x: { label: "Cost", low: "Low", high: "High" },
        y: { label: "Safety", low: "Low", high: "High" },
        quadrants: ["Cheap and safe", "Safe at a price", "Cheap and risky", "Avoid"],
        items: [
          { label: "Plan A", x: 0, y: 0 },
          { label: "Plan B", x: 100, y: 100, highlight: true },
          { label: "Plan C", x: 100, y: 0 },
          { label: "Plan D", x: 0, y: 100 },
          { label: "Plan E", x: 50, y: 50 },
          { label: "Plan F", x: 52, y: 54 },
          { label: "Plan G", x: 98, y: 96 },
        ],
        source: "Vendor quotes and risk review, finance team, May 2025",
      },
    },
  ],
  title: (fill) => {
    if (fill.headline) return fill.headline.replace(/<[^>]+>/g, "");
    const lc = (t: string) => (/^[A-Z][a-z]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t);
    const hl = fill.items.find((i) => i.highlight);
    return `${hl ? `${hl.label} compared` : "Compared"} on ${lc(fill.x.label)} and ${lc(fill.y.label)}`;
  },
  render: (fill) => {
    const click = fill.reveal === "click";
    const full = !fill.headline && !fill.context;
    const w = full ? PLOT_W.full : PLOT_W.split;
    const h = full && fill.source ? PLOT_H.captioned : PLOT_H.plain;
    const hl = fill.items.filter((i) => i.highlight);
    const quadOf = (i: { x: number; y: number }) => (i.y >= 50 ? 0 : 2) + (i.x >= 50 ? 1 : 0);
    const focus = hl.length && hl.every((i) => quadOf(i) === quadOf(hl[0])) ? quadOf(hl[0]) : -1;
    const places = placeLabels(fill.items, w, h, fill.quadrants);

    // The cross draws out of the center, the scales sweep along it, the dots pop in a quick sweep
    // left to right and the highlighted items land last, after a beat. With reveal "click" they land
    // on the click instead, and the other dots step back (spotlight).
    const order = fill.items
      .map((_, i) => i)
      .sort((a, b) => Number(!!fill.items[a].highlight) - Number(!!fill.items[b].highlight) || fill.items[a].x - fill.items[b].x);
    const others = fill.items.length - hl.length;
    const spot = click && hl.length > 0;
    const hlDelay = 480 + others * 45 + 160;
    const late = (delay: number) => (click ? ` data-delay="0ms"${step("click", 1)}` : ` data-delay="${delay}ms"`);
    const pts = order
      .map((i) => {
        const it = fill.items[i];
        return `<div class="${cls("t-pt", `at-${places[i]}`, it.highlight && "is-hl")}" style="--x:${num(it.x, 0, 100, 1)};--y:${num(it.y, 0, 100, 1)}"${it.highlight ? ` data-anim="zoom-in" data-duration="${click ? 640 : 700}ms"${late(hlDelay)}${spot ? ' data-focus="1"' : ""}` : ""}><i></i><span>${text(it.label)}</span></div>`;
      })
      .join("");

    // Every name sits in ink-3 from the start; the focus quadrant's wash carries an accent copy that fades in over it.
    const quads = fill.quadrants ?? [];
    const name = (i: number, hidden = "") => (quads[i] ? `<div class="t-q q-${QUAD_KEYS[i]}"${hidden}>${text(quads[i])}</div>` : "");
    const names = QUAD_KEYS.map((_, i) => name(i)).join("");
    const wash = focus >= 0 ? `<div class="t-wash w-${QUAD_KEYS[focus]}" data-anim="fade" data-duration="600ms"${late(hlDelay - 60)}>${name(focus, ' aria-hidden="true"')}</div>` : "";
    const cross = `<svg class="t-cross" viewBox="0 0 ${w} ${h}" aria-hidden="true" data-anim="draw" data-delay="100ms" data-duration="760ms">${["H" + w, "H0", "V0", "V" + h].map((d) => `<path d="M${w / 2} ${h / 2}${d}"/>`).join("")}</svg>`;
    const scale = (a: { label: string; low: string; high: string }) =>
      `<div class="t-scale" data-anim="clip-reveal" data-delay="260ms" data-duration="700ms"><span>${text(a.low)}</span><i></i><b>${text(a.label)}</b><i></i><span>${text(a.high)}</span></div>`;
    const source = fill.source ? `<p class="t-source" data-anim="fade" data-delay="800ms">Source: ${text(fill.source)}</p>` : "";

    const figure = `<figure class="t-fig">
    <div class="t-plot">${names ? `<div data-anim="fade" data-delay="440ms" data-duration="500ms">${names}</div>` : ""}${wash}${cross}<div class="t-dots"${spot ? " data-focus-group" : ""}${others ? ` data-stagger="45ms" data-anim-children="pop" data-delay="480ms"` : ""}>${pts}</div></div>
    <div class="t-ys">${scale(fill.y)}</div>
    <div class="t-xs">${scale(fill.x)}</div>
    ${full && source ? `<figcaption>${source}</figcaption>` : ""}
  </figure>`;

    const copy = full
      ? ""
      : `<div class="t-copy">
      ${fill.headline ? `<h2 class="statement t-head" data-anim="mask-up" data-duration="760ms">${rich(fill.headline)}</h2>` : ""}
      ${fill.context ? `<p class="sub t-context" data-anim="fade-up" data-delay="${fill.headline ? 560 : 160}ms">${text(fill.context)}</p>` : ""}
      ${source}
    </div>`;
    const long = (fill.headline ?? "").replace(/<[^>]+>/g, "").length > 68;

    return `${scopedStyle(css)}
<div class="${cls("content", "t-matrix-2x2", full && "is-full", fill.source && "has-source", long && "is-long")}">
  <div class="split">${copy}
    ${figure}
  </div>
</div>`;
  },
});
