import { z } from "zod";
import { cls, counter, defineTemplate, line, num, scopedStyle, text } from "../kit.js";

const css = `
.t-bars { container-type: inline-size; width: 100%; --bars-bar: 44px; --bars-pad: 14px; --bars-label: 30px; --bars-value: 34px; --bars-color: var(--dm-accent); --bars-muted: color-mix(in srgb, var(--dm-ink) 24%, transparent); --bars-rail: color-mix(in srgb, var(--dm-ink) 7%, transparent); --bars-note-w: 460px; --dm-focus-dim: 0.36; }
.t-bars.is-few { --bars-bar: 64px; --bars-pad: 24px; --bars-label: 34px; --bars-value: 42px; }
.t-bars.is-dense { --bars-bar: 32px; --bars-pad: 9px; --bars-label: 26px; --bars-value: 29px; }
.t-bars .t-grid { display: grid; grid-template-columns: fit-content(34%) minmax(0, 1fr); }
.t-bars .t-grid.has-note { grid-template-columns: fit-content(30%) minmax(0, 1fr) var(--bars-note-w); }
.t-bars .t-label { grid-column: 1; align-self: center; padding: var(--bars-pad) 32px var(--bars-pad) 0; font-size: max(22px, calc(var(--bars-label) * var(--bars-k, 1))); line-height: 1.2; color: var(--dm-ink-2); text-wrap: balance; }
.t-bars .t-track { grid-column: 2; display: flex; align-items: center; min-width: 0; padding: var(--bars-pad) 0; border-left: 2px solid var(--dm-line); font: 700 max(22px, calc(var(--bars-value) * var(--bars-k, 1)))/1 var(--dm-display-font); font-variant-numeric: tabular-nums; }
.t-bars .t-bar { flex: none; width: calc((100% - var(--bars-room)) * var(--p)); height: var(--bars-h, var(--bars-bar)); background: var(--bars-color); border-radius: 0 calc(var(--dm-radius) / 4) calc(var(--dm-radius) / 4) 0; --dm-anim-duration: 1000ms; --dm-anim-ease: cubic-bezier(0.25, 1, 0.5, 1); }
.t-bars.has-scale .t-track { background: linear-gradient(var(--bars-rail), var(--bars-rail)) 0 50% / calc(100% - var(--bars-room)) var(--bars-h, var(--bars-bar)) no-repeat; }
.t-bars .t-val { flex: none; margin-left: 0.45em; color: var(--dm-ink); white-space: nowrap; }
.t-bars.is-hl .t-bar { background: var(--bars-muted); }
.t-bars.is-hl .t-val { color: var(--dm-ink-3); }
.t-bars.is-hl .is-on .t-bar { background: var(--bars-color); }
.t-bars.is-hl .is-on .t-val { color: var(--dm-ink); font-size: 1.25em; }
.t-bars .t-label.is-on { color: var(--dm-ink); font-weight: 700; }
@container (max-width: 880px) {
.t-bars .t-grid { --bars-k: 0.84; grid-template-columns: fit-content(42%) minmax(0, 1fr); }
.t-bars .t-label { padding-right: 22px; }
.t-bars .t-grid.can-stack { --bars-h: min(32px, var(--bars-bar)); grid-template-columns: minmax(0, 1fr); }
.t-bars .can-stack .t-label { grid-column: 1; padding: calc(var(--bars-pad) + 2px) 0 7px; line-height: 1.15; }
.t-bars .can-stack .t-track { grid-column: 1; padding: 0; border-left: 0; }
.t-bars.is-few .can-stack { --bars-h: 56px; }
.t-bars.is-dense .can-stack { --bars-h: 20px; }
.t-bars.is-dense .can-stack .t-label { padding: 12px 0 5px; }
.t-bars.is-dense .can-stack .t-track { font-size: 22px; }
}
`;

/** Only when a wrapping slide adds a note: the leader line and the note column. */
const noteCss = `
.t-bars .t-lead { flex: 1 0 40px; height: 2px; margin-left: 16px; background: var(--bars-color); }
.t-bars .t-note { grid-column: 3; height: 0; align-self: center; display: flex; align-items: center; }
.t-bars .t-note > p { margin: 0; padding: 4px 0 4px 32px; border-left: 2px solid var(--bars-color); font: 400 32px/1.3 var(--dm-display-font); color: var(--dm-ink); text-wrap: pretty; }
.t-bars .t-note em { font-style: normal; color: var(--dm-accent); }
.t-bars .at-down { align-items: flex-start; }
.t-bars .at-down > p { margin-top: -0.7em; }
.t-bars .at-up { align-items: flex-end; }
.t-bars .at-up > p { margin-bottom: -0.7em; }
.t-bars .is-free > p { margin-left: 56px; }
`;

export const barsFill = z
  .object({
    items: z
      .array(
        z.object({
          label: line(36, "Category name, a few words."),
          value: z
            .number()
            .min(0)
            .max(1e12)
            .describe('The value, zero or more. Keep it short: 2.4 with suffix "M" reads better than 2400000.'),
        }),
      )
      .min(2)
      .max(10)
      .describe("Two to ten bars, top to bottom in the order given (or set sort)."),
    prefix: z.string().trim().max(3).optional().describe('Before each value, e.g. "$" or "€".'),
    suffix: z.string().max(6).optional().describe('After each value, e.g. "%", " h" or "k" (a leading space is kept).'),
    decimals: z.number().int().min(0).max(2).optional().describe("Decimal places for every value; default: as many as the data has, up to two."),
    highlight: z
      .string()
      .trim()
      .max(36)
      .optional()
      .describe("The label of the one bar the story is about, exactly as in items (any case): it takes the accent, the others turn neutral. Without it every bar uses the accent."),
    sort: z.enum(["none", "desc"]).default("none").describe('"desc" orders the bars from largest to smallest; "none" keeps the given order.'),
    max: z
      .number()
      .positive()
      .max(1e12)
      .optional()
      .describe("Scale maximum, e.g. 100 for percentages; draws a faint rail up to it. Default: the largest value."),
  })
  .superRefine(checkHighlight);

/** A highlight that matches no label would silently flatten the chart, so it is an error that names the labels. */
export function checkHighlight(fill: { items: Array<{ label: string }>; highlight?: string }, ctx: z.RefinementCtx): void {
  const want = fill.highlight?.toLowerCase();
  if (want && !fill.items.some((i) => i.label.toLowerCase() === want)) {
    const labels = fill.items.map((i) => JSON.stringify(i.label)).join(", ");
    ctx.addIssue({ code: "custom", path: ["highlight"], message: `"${fill.highlight}" is not one of the labels: ${labels}` });
  }
}

export type BarsFill = z.output<typeof barsFill>;

/** Extras for a slide that wraps the block. */
export interface BarsOptions {
  /** Where the entrance starts, in ms (after the slide's own headline). */
  delay?: number;
  /** Escaped HTML for a note beside the chart, joined to the highlighted bar by a leader line. */
  note?: string;
  /** Attribute string from step() when the note waits for a click. */
  noteStep?: string;
  /** Click step that puts the highlighted row (and the note) in the spotlight; the other rows step back. */
  focus?: number;
}

function places(value: number): number {
  const s = String(value);
  const dot = s.indexOf(".");
  return dot < 0 || s.includes("e") ? 0 : Math.min(2, s.length - dot - 1);
}

export function renderBars(fill: BarsFill, options: BarsOptions = {}): string {
  const items = fill.sort === "desc" ? [...fill.items].sort((a, b) => b.value - a.value) : fill.items;
  const n = items.length;
  const largest = Math.max(...items.map((i) => i.value));
  const scale = Math.max(fill.max ?? 0, largest) || 1;
  const decimals = fill.decimals ?? Math.max(...items.map((i) => places(i.value)));
  const format = { prefix: fill.prefix, suffix: fill.suffix, decimals, group: largest >= 1000 };
  const want = fill.highlight?.toLowerCase();
  const hl = want ? items.findIndex((i) => i.label.toLowerCase() === want) : -1;
  const note = options.note;

  // Room at the right of the plot for the longest value label (the highlighted one is set 1.25x larger).
  const digits = { minimumFractionDigits: decimals, maximumFractionDigits: decimals };
  const plain = (v: number) => (format.group ? v.toLocaleString("en-US", digits) : v.toFixed(decimals));
  const chars = Math.max(
    ...items.map((item, i) => `${fill.prefix ?? ""}${plain(item.value)}${fill.suffix ?? ""}`.length * (i === hl ? 1.25 : 1)),
  );
  const room = `calc(${num(chars + 0.4, 0, 99, 1)}ch + 0.45em${note && hl >= 0 ? " + 56px" : ""})`;

  // One gesture: the bars grow out of the axis top to bottom, each value slides out of its bar's tip
  // as the bar lands (the highlighted one counts up with its bar), then the leader grows to the note.
  const base = options.delay ?? 0;
  const gap = n > 7 ? 50 : n > 3 ? 70 : 110;
  const landed = base + (n - 1) * gap + 440;
  const spot = options.focus && hl >= 0 ? ` data-focus="${Math.max(1, Math.round(options.focus))}"` : "";
  const rows = items
    .map((item, i) => {
      const on = i === hl;
      const d = base + i * gap;
      const c = counter(item.value, format);
      const p = item.value > 0 ? Math.max(item.value / scale, 0.004) : 0;
      const bar = `<span class="t-bar" style="--p:${num(p, 0, 1, 4)}" data-anim="grow-x" data-delay="${d}ms"></span>`;
      const value = on
        ? `<span class="t-val"${c.attrs} data-anim="fade-right" data-delay="${d + 100}ms" data-duration="1000ms">${c.text}</span>`
        : `<span class="t-val" data-anim="fade-right" data-delay="${d + 300}ms">${c.text}</span>`;
      const lead = on && note
        ? `<i class="t-lead" aria-hidden="true" data-anim="grow-x"${options.noteStep ? `${options.noteStep} data-duration="380ms"` : ` data-delay="${landed}ms" data-duration="420ms"`}></i>`
        : "";
      const focus = on ? spot : "";
      return (
        `<div class="${cls("t-label", on && "is-on")}" data-anim="fade" data-delay="${d}ms"${focus}>${text(item.label)}</div>` +
        `<div class="${cls("t-track", on && "is-on")}"${focus}>${bar}${value}${lead}</div>`
      );
    })
    .join("");

  let aside = "";
  if (note) {
    const at = hl < 0 ? "is-free" : hl < n / 3 ? "at-down" : hl >= (2 * n) / 3 ? "at-up" : "at-mid";
    const row = hl < 0 ? `1 / span ${n}` : String(hl + 1);
    const delay = options.noteStep ? `${options.noteStep} data-delay="120ms" data-duration="520ms"` : ` data-delay="${landed + 200}ms" data-duration="560ms"`;
    aside = `<div class="t-note ${at}" style="grid-row:${row}"${spot}><p data-anim="fade-right"${delay}>${note}</p></div>`;
  }

  const stack = n <= 3 || items.some((i) => i.label.length > 20);
  return `${scopedStyle(note ? css + noteCss : css)}
<div class="${cls("t-bars", hl >= 0 && "is-hl", fill.max !== undefined && "has-scale", n <= 3 && "is-few", n >= 8 && "is-dense")}" style="--bars-room:${room}">
<div class="${cls("t-grid", note && "has-note", stack && "can-stack")}"${spot ? " data-focus-group" : ""}>${rows}${aside}</div>
</div>`;
}

export default defineTemplate({
  id: "bars",
  kind: "block",
  name: "Bars",
  category: "data",
  useWhen: "Two to ten values compared as horizontal bars, one highlighted; fits full width or a half column.",
  motion: ["entrance", "stagger", "counter"],
  notes:
    "Each row is a .t-label and a .t-track; a .t-bar is --p long (its value divided by the scale maximum, 0 to 1), so when you change a figure by hand, change --p, the text and data-count together. --bars-room keeps space at the right for the widest value label, so every bar shares one scale. The highlighted row carries .is-on and --bars-color (the accent), the others --bars-muted; bar thickness, row padding and type sizes are --bars-bar, --bars-pad, --bars-label and --bars-value, which .is-few (up to 3 bars) and .is-dense (8 or more) change. Below 880px of width the type shrinks and, with few bars or labels over 20 characters (.can-stack), each label moves above its bar. Each .t-bar grows out of that baseline (grow-x; the order is its data-delay, the pace --dm-anim-duration and --dm-anim-ease on .t-bar) and its value slides out of the tip as it lands, the highlighted one counting up with its bar: keep every bar starting at the shared baseline (the left border of .t-track).",
  fill: barsFill,
  example: {
    items: [
      { label: "Password resets", value: 31 },
      { label: "Invoice questions", value: 18 },
      { label: "Delivery status", value: 14 },
      { label: "Plan changes", value: 9 },
      { label: "Bug reports", value: 6 },
      { label: "Data exports", value: 4 },
    ],
    suffix: " h",
    highlight: "Password resets",
  },
  variants: [
    {
      label: "fewest",
      fill: {
        items: [
          { label: "Old checkout", value: 38.5 },
          { label: "New checkout", value: 61.2 },
        ],
        suffix: "%",
        max: 100,
        highlight: "New checkout",
      },
    },
    {
      label: "most-and-longest",
      fill: {
        items: [
          { label: "Field service and installation", value: 7840 },
          { label: "Customer onboarding and training", value: 9315 },
          { label: "Hardware replacement under warranty", value: 2913 },
          { label: "Billing and contract changes", value: 4204 },
          { label: "Network outages in rural districts", value: 12480 },
          { label: "Account security and access", value: 1641 },
          { label: "Moving house with an active line", value: 5476 },
          { label: "Router setup over the phone", value: 3109 },
          { label: "Complaints about technician visits", value: 1389 },
          { label: "Cancellations within the first year", value: 8052 },
        ],
        suffix: " h",
        sort: "desc",
      },
    },
  ],
  render: (fill) => renderBars(fill),
});
