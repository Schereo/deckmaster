import { z } from "zod";
import { cls, defineTemplate, line, reveal, scopedStyle, step, text } from "../kit.js";

/*
 * Milestones on a time axis. The shared look comes first, then two layouts
 * chosen by the width of the block's own container: from 1000 px (1300 px for
 * seven or eight items) a horizontal axis (up to four items hang the date above
 * and the text below it, five or more alternate above and below), narrower a
 * vertical axis. Positions are shares of the track (--cols columns, --n rows,
 * --k = now), so the axis pieces, dots and labels line up without measuring.
 * The CSS is nested under .t-timeline and written without optional spaces: it
 * travels with every slide.
 */
const BASE = `
--r: 10px; container-type: inline-size; width: 100%;
& .t-track { --w: calc(100cqw/var(--cols)); display: grid; }
& .t-m { display: contents; }
& .t-axis { display: flex; align-items: center; }
& .t-axis i { flex: none; background: var(--dm-accent); }
& .t-axis .t-todo { background: repeating-linear-gradient(var(--g, 90deg), var(--dm-ink-3) 0 10px, transparent 0 18px); }
& .t-axis .t-all { background: var(--dm-ink-3); }
& .t-now { flex: none; display: flex; align-items: center; gap: 14px; }
& .t-now i { flex: 1; }
& .t-now b { font: 800 clamp(18px, var(--w)*.1, 20px)/1 var(--dm-font); letter-spacing: .1em; text-transform: uppercase; text-align: center; color: var(--dm-accent); }
& .t-dot { z-index: 1; width: calc(2*var(--r)); height: calc(2*var(--r)); border-radius: 50%; background: var(--dm-accent); }
& .is-future .t-dot { background: var(--dm-bg); box-shadow: inset 0 0 0 3px var(--dm-ink-3); }
& .is-next .t-dot { box-shadow: inset 0 0 0 3px var(--dm-accent); }
& .is-key .t-dot { --h: 0 0 0 6px color-mix(in srgb, var(--dm-accent) 24%, transparent); scale: 1.4; box-shadow: var(--h); }
& .is-key.is-future .t-dot { box-shadow: inset 0 0 0 3px var(--dm-accent), var(--h); }
& .t-date { font: 700 26px/1.2 var(--dm-display-font); font-variant-numeric: lining-nums; color: var(--dm-ink); }
& strong { display: block; font-size: 26px; line-height: 1.2; color: var(--dm-ink); }
& p { margin: 8px 0 0; font-size: 22px; line-height: 1.4; color: var(--dm-ink-2); }
& :is(strong, p) { text-wrap: balance; }
& .is-future .t-date { color: var(--dm-ink-2); }
& .is-future strong { color: var(--dm-ink-2); }
& .is-future p { color: var(--dm-ink-3); }
& :is(.is-next, .is-key) .t-date { color: var(--dm-accent); }
& .is-key strong { color: var(--dm-ink); }
--dm-focus-dim: .3;
& .t-dot { transition: scale .5s cubic-bezier(.16, 1, .3, 1); }
& .t-m:has(.dm-focus) .t-dot { scale: 1.5; }
& .is-key:has(.dm-focus) .t-dot { scale: 1.75; }
`;

const WIDE = (bp: number) => `
@container (width >= ${bp}px) {
& .t-track { grid-template-columns: repeat(var(--cols), minmax(0, 1fr)); grid-template-rows: auto 0 auto; }
& .t-label { display: contents; }
& .t-axis { grid-area: 2/1/3/-1; align-self: start; height: 40px; margin-top: -20px; --dm-anim-duration: var(--draw); }
& .t-axis i { height: 4px; }
& .t-axis :is(.t-todo, .t-all) { flex: 1; height: 2px; }
& .t-done { width: calc(var(--k)*var(--w) + var(--r)); }
& .t-now { width: var(--w); }
&:not(.is-alt) .is-end { width: calc(var(--w) - var(--r)); }
& .t-dot { grid-area: 2/var(--c); align-self: start; margin-top: calc(-1*var(--r)); }
& :is(.t-date, .t-body), &.is-alt .t-label { margin-left: calc(var(--r) - 1px); border-left: 2px solid color-mix(in srgb, var(--dm-ink-3) 50%, transparent); padding: 0 28px 0 22px; }
& .is-key :is(.t-date, .t-body, .t-label) { border-left-color: var(--dm-accent); }
& .t-date { grid-area: 1/var(--c); align-self: end; padding-bottom: 26px; font-size: clamp(30px, min(var(--w)*.11, (var(--w) - 64px)/(var(--dl)*.62)), 60px); line-height: 1.1; }
& .t-body { grid-area: 3/var(--c); padding-top: 26px; }
& strong { font-size: clamp(24px, 2cqw, 32px); line-height: 1.18; }
&.is-alt .t-label { display: flex; flex-direction: column; gap: 6px; grid-area: 3/var(--c)/auto/span 2; align-self: start; padding-top: 30px; }
&.is-alt .is-up .t-label { grid-row: 1; align-self: stretch; padding: 0 28px 30px 22px; }
&.is-alt :is(.t-date, .t-body) { align-self: auto; margin: 0; padding: 0; border: 0; }
&.is-alt .t-date { font-size: clamp(28px, min(var(--w)*.16, (2*var(--w) - 64px)/(var(--dl)*.62)), 40px); }
&.is-alt strong { font-size: clamp(24px, var(--w)*.11, 28px); }
}
`;

const NARROW = (bp: number) => `
@container (width < ${bp}px) {
& .t-track { grid-template-columns: minmax(150px, max-content) calc(2*var(--r)) minmax(0, 1fr); grid-auto-rows: minmax(84px, auto); column-gap: 24px; }
& .t-axis { --g: 180deg; --t: calc(var(--r) + 6px); display: grid; align-items: stretch; grid-template-rows: subgrid; grid-area: 1/1/span var(--n)/3; --dm-anim-duration: 240ms; }
& .t-axis > * { justify-self: end; width: 4px; margin: var(--t) calc(var(--r) - 2px) calc(-1*var(--t)) 0; }
& .t-axis > :is(.t-todo, .t-all) { width: 2px; margin-right: calc(var(--r) - 1px); }
& .t-axis > .t-all { grid-row: 1/var(--n); }
& .t-done { grid-row: 1/calc(var(--k) + 1); }
& .t-now { grid-row: calc(var(--k) + 1); position: relative; flex-direction: column; gap: 0; }
& .t-axis > .t-todo { grid-row: calc(var(--k) + 2)/var(--n); }
& .t-axis > .is-end { margin-bottom: 0; }
&.is-late .t-axis > .t-todo { display: none; }
& .t-now i { width: 4px; }
& .t-now .t-todo { width: 2px; }
& .t-now b { position: absolute; right: calc(var(--r) + 26px); top: 50%; translate: 0 -50%; white-space: nowrap; }
& .t-dot { grid-area: var(--c)/2; margin-top: 6px; }
& .t-label { display: grid; grid-template-columns: subgrid; grid-area: var(--c)/1/auto/-1; align-self: start; padding-bottom: 28px; }
& .t-date { text-align: right; }
& .t-body { grid-column: 3; }
&.is-many .t-track { grid-auto-rows: minmax(72px, auto); }
&.is-many .t-label { padding-bottom: 16px; }
&.is-many p { display: none; }
}
`;

/** Drops the optional spaces after `{ ; : ,` and before braces. */
function tight(source: string): string {
  return source.trim().replace(/([{;:,])[ ]+/g, "$1").replace(/[ ]+([{}])/g, "$1");
}

/**
 * The block's CSS. `bp` is the container width below which the axis turns
 * vertical. Date sizes follow --dl (the longest date, in characters) so that
 * 'September 2023' stays on one line; bp is the width where that still holds.
 */
function timelineCss(bp: number, wideOnly: boolean): string {
  return tight(`.t-timeline {\n${BASE}${WIDE(bp)}${wideOnly ? "" : NARROW(bp)}}`);
}

const item = z.object({
  date: line(14, "When, as a short label: 'Mar 2025', 'Q2 2026', '2019'. Shorter labels get larger type."),
  title: line(40, "What happens at this point, in a few words."),
  detail: line(80, "One short line of detail, with a figure where there is one.").optional(),
});

export const timelineFill = z.object({
  items: z.array(item).min(3).max(8).describe("Three to eight milestones in time order, oldest first."),
  now: z
    .number()
    .int()
    .min(0)
    .max(7)
    .optional()
    .describe(
      "0-based index of the last milestone already reached. Milestones up to it show as done, later ones as planned, with a marker for the present between them. Leave out for a plain sequence.",
    ),
  nowLabel: z
    .string()
    .trim()
    .min(1)
    .max(11)
    .default("Today")
    .describe('Text of the marker for the present, e.g. "Today", "This week" or "Heute". It sits in the gap on the axis.'),
  highlight: z
    .number()
    .int()
    .min(0)
    .max(7)
    .optional()
    .describe("0-based index of the one milestone the story is about (a launch, a deadline): drawn larger and in the accent."),
  reveal: reveal.describe('"click" keeps the axis and dots in place and adds one milestone\'s text per click/→; "auto" shows them with the slide.'),
});

export type TimelineFill = z.output<typeof timelineFill>;

/**
 * The auto-mode clock of the entrance, for a slide that times something to it:
 * `reach(i)` is when the axis sweep reaches milestone i and its dot lands (ms after
 * the slide starts), `settled` when the last label has landed.
 */
export function timelineClock(items: number, options: { delay?: number; click?: boolean } = {}) {
  const alt = items >= 5;
  const cols = alt ? items + 1 : items;
  const base = Math.max(0, options.delay ?? 0);
  const draw = Math.round(Math.min(1000, Math.max(700, cols * 150)));
  const reach = (i: number) => base + 80 + Math.round((draw * i) / cols);
  return { draw, reach, settled: reach(items - 1) + (options.click ? 480 : alt ? 660 : 680) };
}

/**
 * The timeline as HTML. `delay` (ms) shifts the entrance, for a slide that
 * shows its headline first; `wideOnly` leaves out the vertical layout for
 * narrow containers, for a slide that always gives the timeline full width.
 */
export function renderTimeline(fill: TimelineFill, options: { delay?: number; wideOnly?: boolean } = {}): string {
  const items = fill.items;
  const n = items.length;
  const alt = n >= 5;
  const cols = alt ? n + 1 : n;
  const now = fill.now === undefined ? -1 : Math.min(fill.now, n - 1);
  const key = fill.highlight === undefined ? -1 : Math.min(fill.highlight, n - 1);
  const click = fill.reveal === "click";
  const base = Math.max(0, options.delay ?? 0);
  // Side by side, every label needs room for its date at the smallest size
  // (about .62em per character) plus its padding; below that the axis turns vertical.
  const dl = Math.min(14, Math.max(...items.map((it) => it.date.length)));
  const need = (dl * 0.62 * (alt ? 28 : 30) + 64) * (alt ? cols / 2 : cols);
  const bp = Math.max(n > 6 ? 1300 : 1000, Math.ceil(need / 50) * 50);
  // The axis sweeps in over `draw` ms; each dot pops as the sweep reaches it, then its label
  // unrolls from the axis: upwards (clip-up, pole first) above it, dropping (fade-down) below it.
  const { draw, reach } = timelineClock(n, options);
  // With reveal "click" the axis and dots arrive with the slide and each click brings one label into the spotlight.
  const anim = (name: string, i: number, autoMs: number, clickMs: number, ms: number) =>
    click
      ? ` data-anim="${name}" data-duration="${ms - 60}ms"${clickMs ? ` data-delay="${clickMs}ms"` : ""}${step(fill.reveal, i + 1)} data-focus="${i + 1}"`
      : ` data-anim="${name}" data-duration="${ms}ms" data-delay="${reach(i) + autoMs}ms"`;

  // Done: accent bar to the last reached dot. Then the marker, centered between
  // that dot and the next one (or the end of the axis). Then the planned part.
  const axis =
    now < 0
      ? `<i class="t-all"></i>`
      : `${now > 0 ? `<i class="t-done"></i>` : ""}<span class="${cls("t-now", now === n - 1 && "is-end")}"><i></i><b>${text(
          fill.nowLabel,
        )}</b><i class="t-todo"></i></span><i class="t-todo"></i>`;

  const milestones = items
    .map((it, i) => {
      const state = cls(
        now < 0 || i <= now ? "is-past" : "is-future",
        key < 0 && now >= 0 && i === now + 1 && "is-next",
        i === key && "is-key",
        alt && i % 2 === 0 && "is-up",
      );
      const up = alt && i % 2 === 0;
      const date = `<span class="t-date"${alt ? "" : anim("clip-up", i, 30, 0, 620)}>${text(it.date)}</span>`;
      const body = `<div class="t-body"${alt ? "" : anim("fade-down", i, 100, 70, 580)}><strong>${text(it.title)}</strong>${
        it.detail ? `<p>${text(it.detail)}</p>` : ""
      }</div>`;
      // The milestone the story is about lands like a focus pull; the others pop.
      const dot = i === key ? `data-anim="zoom-in" data-duration="760ms"` : `data-anim="pop" data-duration="480ms"`;
      return `<div class="t-m ${state}" style="--c:${i + 1}"><i class="t-dot" ${dot} data-delay="${reach(i)}ms"></i><div class="t-label"${
        alt ? (up ? anim("clip-up", i, 30, 0, 640) : anim("fade-down", i, 60, 0, 600)) : ""
      }>${date}${body}</div></div>`;
    })
    .join("");

  return `${scopedStyle(timelineCss(bp, Boolean(options.wideOnly)))}
<div class="${cls("t-timeline", alt && "is-alt", n > 6 && "is-many", now >= n - 2 && "is-late")}" style="--n:${n};--cols:${cols};--dl:${dl};--draw:${draw}ms${now < 0 ? "" : `;--k:${now}`}">
<div class="t-track"><div class="t-axis" data-anim="clip-reveal" data-ease="linear"${base ? ` data-delay="${base}ms"` : ""}>${axis}</div>${milestones}</div>
</div>`;
}

export default defineTemplate({
  id: "timeline",
  kind: "block",
  name: "Timeline",
  category: "process",
  useWhen: "Three to eight dated milestones on one axis, showing what is done and what is still planned.",
  motion: ["draw", "stagger", "steps", "spotlight"],
  notes:
    "Set now to the last milestone reached: the axis runs as an accent bar up to the marker (nowLabel) and continues dashed, later milestones are muted, and the next one is picked out unless highlight names the milestone the story is about (.is-key: haloed dot, accent date, accent pole). Positions come from CSS variables, --n, --cols, --k (now) and --dl (characters of the longest date, which sets the date size) on .t-timeline and --c on each .t-m, so keep them in step when you add or remove a milestone by hand; --r is the dot radius. Up to four items put the date above the axis and the text below, five or more alternate (.is-alt; .is-up labels sit above). Below the width in the two @container rules (1000 px, more for seven or eight items or long dates) the same markup turns vertical and drops the details from seven items on, so give a half column at most six. Motion: the axis sweeps in left to right (clip-reveal over --draw, quick when vertical), each dot pops as the sweep reaches it (the .is-key dot lands with zoom-in), and each label unrolls from the axis, clip-up above it and fade-down below; with reveal \"click\" axis and dots arrive with the slide and each click adds one milestone's text and spotlights it (data-focus: its dot grows, the rest dims to --dm-focus-dim).",
  fill: timelineFill,
  example: {
    items: [
      { date: "Jan 2026", title: "Inventory complete", detail: "312 services mapped to an owning team" },
      { date: "Apr 2026", title: "First service moved", detail: "Billing API, moved without downtime" },
      { date: "Sep 2026", title: "Half of all traffic", detail: "51 percent of requests served by the new cluster" },
      { date: "Feb 2027", title: "Last service moved", detail: "Payments and reporting in one maintenance window" },
      { date: "Jun 2027", title: "Data center closed", detail: "The lease ends and the hardware goes back" },
    ],
    now: 2,
    reveal: "auto",
  },
  variants: [
    {
      label: "fewest",
      fill: {
        items: [
          { date: "2019", title: "Founded in Leipzig" },
          { date: "2022", title: "First public tender won" },
          { date: "2025", title: "Office in Vienna" },
        ],
      },
    },
    {
      label: "four-all-done",
      fill: {
        items: [
          { date: "Q1 2026", title: "Interviews in 24 wards", detail: "Paper handovers cost nurses 40 minutes per shift" },
          { date: "Q2 2026", title: "Prototype in two wards", detail: "Tablets at the bedside on wards 3 and 5" },
          { date: "Q3 2026", title: "Rollout to the hospital", detail: "All 14 wards on the new handover form" },
          { date: "Q4 2026", title: "Paper forms retired", detail: "The last printed form was collected on 30 November" },
        ],
        now: 3,
        highlight: 2,
      },
    },
    {
      label: "four-longest",
      fill: {
        items: [
          { date: "September 2025", title: "Pilot with three municipal utilities", detail: "Meter data from 41,000 homes read every fifteen minutes instead of once a year" },
          { date: "February 2026", title: "Billing on actual use in all pilot homes", detail: "Customers see their use by the hour and the bill follows the real readings" },
          { date: "November 2026", title: "Rollout to the remaining 52 utilities", detail: "Each utility moves in its own two-week window, starting with the smallest" },
          { date: "December 2027", title: "Every household billed on real readings", detail: "Estimated bills end for 1.3 million customers across the whole service area" },
        ],
        now: 1,
        nowLabel: "We are here",
        highlight: 3,
      },
    },
    {
      label: "five-just-started",
      fill: {
        items: [
          { date: "Week 1", title: "Kick-off with all teams" },
          { date: "Week 3", title: "Data model agreed", detail: "One customer record instead of three" },
          { date: "Week 6", title: "First import", detail: "A copy of last year's orders in the new system" },
          { date: "Week 9", title: "Parallel run", detail: "Both systems book every order for a month" },
          { date: "Week 13", title: "Switch-over", detail: "The old system becomes read-only" },
        ],
        now: 0,
        nowLabel: "This week",
      },
    },
    {
      label: "most-and-longest",
      fill: {
        items: [
          { date: "September 2023", title: "Planning approval by the state authority", detail: "Two objections were settled and no appeal was filed within the six-week deadline" },
          { date: "February 2024", title: "Utility lines moved out of the street", detail: "Water, gas and fiber were relocated along 3.4 km before any track work began" },
          { date: "October 2024", title: "Track laying starts at the depot end", detail: "Two crews working toward each other from the depot and from the main station" },
          { date: "June 2025", title: "Bridge over the canal lifted into place", detail: "The 62-meter steel span was set in one night while the canal was closed to boats" },
          { date: "March 2026", title: "Overhead lines and substations done", detail: "Both substations were energized and tested by the grid operator in March" },
          { date: "December 2026", title: "Test runs at night with empty trams", detail: "Driving at line speed between 11 pm and 4 am, six nights a week, all winter" },
          { date: "April 2027", title: "Driver training on the finished line", detail: "38 drivers certified on the new route before the timetable change in spring" },
          { date: "October 2027", title: "Opening with the winter timetable", detail: "Line 4 runs every 7.5 minutes from 5 am and replaces bus routes 14 and 41" },
        ],
        now: 5,
        nowLabel: "We are here",
        highlight: 7,
        reveal: "click",
      },
    },
  ],
  render: (fill) => renderTimeline(fill),
});
