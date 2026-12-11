import { z } from "zod";
import { cls, counter, defineTemplate, line, num, reveal, rich, richLine, scopedStyle, text } from "../kit.js";

const GAP = 56;

const css = `
.t-kpi-strip { --gap: ${GAP}px; }
.t-kpi-strip .t-head { font-size: 64px; line-height: 1.06; max-width: 1400px; padding-top: 6px; }
.t-kpi-strip.is-long .t-head { font-size: 54px; line-height: 1.08; max-width: 1460px; }
.t-kpi-strip .t-strip {
  display: grid; grid-template-columns: var(--lead) repeat(var(--n), minmax(0, 1fr)); grid-template-rows: auto auto auto 1fr;
  column-gap: var(--gap); margin-top: auto;
}
.t-kpi-strip.has-source .t-strip { margin-bottom: 76px; }
.t-kpi-strip.no-head .t-strip { margin-bottom: auto; }
.t-kpi-strip .t-num {
  grid-row: 1; align-self: end; margin: 0 0 max(30px, calc(var(--l) * 0.17)); white-space: nowrap;
  font-family: var(--dm-display-font); font-weight: 700; font-size: var(--s); line-height: 0.9; letter-spacing: -0.045em;
  color: var(--dm-ink); font-variant-numeric: lining-nums tabular-nums; text-box: trim-both cap alphabetic;
}
.t-kpi-strip .t-num.is-lead { font-size: var(--l); color: var(--dm-accent); }
.t-kpi-strip .t-v { display: inline-block; text-align: right; }
.t-kpi-strip .t-v.is-after { text-align: left; }
.t-kpi-strip .t-v::before { content: attr(data-count-orig); display: block; height: 0; overflow: hidden; visibility: hidden; }
.t-kpi-strip .t-pre { font-size: 0.5em; vertical-align: 0.62em; letter-spacing: -0.02em; margin-right: 0.04em; }
.t-kpi-strip .t-sym { font-size: 0.55em; letter-spacing: -0.02em; margin-left: 0.02em; }
.t-kpi-strip .t-unit { font-family: var(--dm-font); font-size: max(0.18em, 34px); font-weight: 600; letter-spacing: -0.01em; color: var(--dm-ink-2); margin-left: 0.35em; }
.t-kpi-strip .t-rule {
  grid-row: 2; grid-column: 1 / -1; position: relative; height: 4px;
  background: linear-gradient(var(--dm-line), var(--dm-line)) left bottom / 100% 1px no-repeat;
}
.t-kpi-strip .t-rule::before { content: ""; position: absolute; inset: 0 auto 0 0; width: var(--lead); background: var(--dm-accent); }
.t-kpi-strip .t-txt { grid-row: 3 / span 2; padding-top: 26px; }
.t-kpi-strip .t-txt:not(.is-lead) { display: grid; grid-template-rows: subgrid; align-content: start; }
.t-kpi-strip .t-txt strong { display: block; font-size: 24px; line-height: 1.3; font-weight: 700; color: var(--dm-ink); text-wrap: balance; }
.t-kpi-strip .t-txt span { display: block; margin-top: 8px; font-size: 22px; line-height: 1.4; color: var(--dm-ink-2); text-wrap: pretty; }
.t-kpi-strip .t-txt.is-lead strong { font-size: 30px; }
.t-kpi-strip .t-txt.is-lead span { font-size: 24px; max-width: 560px; }
.t-kpi-strip .t-source { position: absolute; left: 0; bottom: 0; margin: 0; font-size: 18px; letter-spacing: 0.02em; color: var(--dm-ink-3); }
`;

const figure = z.object({
  value: z.number().finite().min(-9_999_999).max(9_999_999).describe("The number. Abbreviate large ones: 4.2 with suffix \"M\"."),
  prefix: z.string().min(1).max(3).optional().describe('Before the number, e.g. "$".'),
  suffix: z
    .string()
    .min(1)
    .max(8)
    .optional()
    .describe('After the number. A symbol ("%", "x", "k") sits close; a word (" min", " yrs") becomes a smaller unit.'),
  decimals: z.number().int().min(0).max(2).optional().describe("Decimal places; default 0 for whole numbers, else 1."),
  label: line(48, "What the number measures, in a few words."),
  note: line(64, "One short line of context, e.g. the period or the comparison.").optional(),
});

type Figure = z.output<typeof figure>;

/** Width of a figure in em of its number size (widest of the theme fonts at 700), unit excluded. */
function figureEm(f: Figure): number {
  const c = counter(Math.abs(f.value), { decimals: decimals(f), group: Math.abs(f.value) >= 1000 });
  const symbol = /^\s|[a-z]{3}/i.test(f.suffix ?? "") ? "" : (f.suffix ?? "").trim();
  let em = (f.prefix?.trim().length ?? 0) * 0.36 + (f.value < 0 ? 0.6 : 0);
  for (const ch of c.text) em += /[0-9]/.test(ch) ? 0.62 : 0.22;
  for (const ch of symbol) em += 0.55 * (ch === "%" ? 0.97 : /[MW]/.test(ch) ? 1.05 : 0.66);
  return em;
}

/** The unit's width in px at a number size (font-size max(0.18em, 34px), about 0.6em per letter). */
function unitPx(f: Figure, size: number): number {
  const unit = /^\s|[a-z]{3}/i.test(f.suffix ?? "") ? (f.suffix ?? "").trim() : "";
  return unit ? Math.max(0.18 * size, 34) * (0.35 + 0.6 * unit.length) : 0;
}

/** Largest size (stepping down from max) at which the figure fits `width` px. */
function fit(f: Figure, width: number, max: number): number {
  const em = figureEm(f);
  let size = max;
  while (size > 48 && size * em + unitPx(f, size) > width) size -= 2;
  return size;
}

function decimals(f: Figure): number {
  return f.decimals ?? (Number.isInteger(f.value) ? 0 : 1);
}

/** The figure's markup; only the digits count, so the prefix, sign and suffix stay put. */
function figureHtml(f: Figure, delayMs: number, durationMs: number): string {
  const c = counter(Math.abs(f.value), { decimals: decimals(f), group: Math.abs(f.value) >= 1000 });
  const suffix = f.suffix ?? "";
  const unit = /^\s|[a-z]{3}/i.test(suffix) ? suffix.trim() : "";
  const symbol = unit ? "" : suffix.trim();
  return [
    f.prefix?.trim() ? `<span class="t-pre">${text(f.prefix.trim())}</span>` : "",
    f.value < 0 ? "\u2212" : "",
    `<span class="${cls("t-v", (f.prefix?.trim() || f.value < 0) && "is-after")}"${c.attrs} data-delay="${delayMs}ms" data-duration="${durationMs}ms">${c.text}</span>`,
    symbol ? `<span class="t-sym">${text(symbol)}</span>` : "",
    unit ? `<span class="t-unit">${text(unit)}</span>` : "",
  ].join("");
}

export default defineTemplate({
  id: "kpi-strip",
  kind: "slide",
  name: "Key figures",
  category: "numbers",
  useWhen: "Two to four figures where one leads: a large lead number and smaller supporting ones on one baseline.",
  motion: ["entrance", "counter", "stagger", "steps"],
  notes:
    "The figures stand on one baseline (.t-num, trimmed to cap height and baseline) above a hairline (.t-rule) whose accent segment marks the lead column. The lead column width (--lead) and the sizes (--l for the lead, --s for the others) are set inline from the figures' length; change them together. The lead carries the accent and the larger label; keep the others in ink so the hierarchy holds. Supporting labels and notes sit on shared rows (each .t-txt is a subgrid), so their notes start on one line; only the digits in .t-v count, at their final width, so % and units never slide. The lead zooms in and counts first while the hairline grows from the left; the supporting figures rise in one quick stagger, each label just behind its figure (data-delay on .t-num, its counter and .t-txt), and with reveal \"click\" every supporting figure waits for its own click.",
  fill: z.object({
    headline: richLine(120, "Optional claim above the figures, as a full sentence.").optional(),
    figures: z
      .array(figure)
      .min(2)
      .max(4)
      .describe("Two to four figures. The first is the lead and is shown largest; the others support it."),
    source: line(120, 'Where the figures come from; shown after "Source:".').optional(),
    reveal: reveal.describe('"click" reveals each supporting figure on its own click; "auto" counts them in one after another.'),
  }),
  example: {
    headline: "Residents moved their bookings to the app, and they <em>stay with it</em>.",
    figures: [
      { value: 38400, label: "Residents booking through the app", note: "Monthly average, up from 9,100 at launch" },
      { value: 71, suffix: "%", label: "Still active after 90 days", note: "Of all first-time bookers" },
      { value: 4.6, suffix: " / 5", label: "Average store rating", note: "From 2,310 reviews" },
      { value: 3, suffix: " min", label: "Median time to book", note: "Was 12 min by phone" },
    ],
    source: "City service portal analytics, January to September 2025; App Store and Google Play",
    reveal: "auto",
  },
  variants: [
    {
      label: "fewest",
      fill: {
        figures: [
          { value: 92, suffix: "%", label: "Of permits decided within the legal deadline" },
          { value: 5.2, suffix: " weeks", label: "Median time to a decision" },
        ],
      },
    },
    {
      label: "three-click",
      fill: {
        headline: "Parallel review halved the wait <em>without new staff</em>.",
        figures: [
          { value: 5.2, suffix: " weeks", label: "Median permit time", note: "Down from 11 weeks before the pilot" },
          { value: 386, label: "Permits in the pilot", note: "January to June 2025" },
          { value: 0, label: "Extra reviewers hired", note: "Same three offices, same rules" },
        ],
        source: "Building department, pilot evaluation, July 2025",
        reveal: "click",
      },
    },
    {
      label: "most-and-longest",
      fill: {
        headline: "The school retrofit paid back faster than any other measure in the climate plan, and it <em>cut heating</em> by a third.",
        figures: [
          { value: 1284500, prefix: "€", label: "Saved on energy bills across all three schools", note: "Metered since 2022 and corrected for the weather of each winter" },
          { value: 34.6, suffix: "%", label: "Less heating energy per square metre of floor", note: "Against the 2019 baseline of all three buildings, heating only" },
          { value: -1240, suffix: " t", label: "CO2 per year compared with the 2019 baseline", note: "Using the regional grid factor for 2024 and district heat data" },
          { value: 6.8, suffix: " yrs", label: "Payback period on the full retrofit investment", note: "The 2021 budget assumed 9 years for the same set of measures" },
        ],
        source: "Facilities management, metered consumption 2022 to 2025, audited by the regional energy agency; climate plan 2021",
      },
    },
  ],
  title: (fill) => {
    if (fill.headline) return fill.headline.replace(/<[^>]+>/g, "");
    const f = fill.figures[0];
    const label = /^.[a-z]/.test(f.label) ? f.label[0].toLowerCase() + f.label.slice(1) : f.label;
    return `${f.prefix ?? ""}${counter(f.value, { decimals: decimals(f), group: Math.abs(f.value) >= 1000 }).text}${f.suffix ?? ""} ${label}`;
  },
  render: (fill) => {
    const click = fill.reveal === "click";
    const [lead, ...rest] = fill.figures;
    const n = rest.length;
    const maxLeadCol = n === 1 ? 1000 : n === 2 ? 840 : 720;
    const l = fit(lead, maxLeadCol, (fill.headline ? 280 : 320) + (3 - n) * 40);
    const leadCol = Math.max(n === 1 ? 760 : 520, Math.ceil(l * figureEm(lead) + unitPx(lead, l)) + 16);
    const restCol = (1680 - leadCol - n * GAP) / n;
    const s = Math.min(Math.round(l * 0.5), ...rest.map((f) => fit(f, restCol, 220)));

    // The lead zooms in and counts with the slide; its label and the supporting figures follow in one
    // quick stagger, each label just behind its figure. With reveal "click" each supporting figure
    // waits for its own click and plays the same moves, faster.
    const stepped = (i: number) => click && i > 0;
    const numDelay = (i: number) => (stepped(i) ? 0 : i === 0 ? 120 : 540 + (i - 1) * 80);
    const txtDelay = (i: number) => (stepped(i) ? 90 : i === 0 ? 460 : numDelay(i) + 100);
    const at = (i: number, ms: number) => `${stepped(i) ? ` data-step="${i}"` : ""} data-delay="${ms}ms"`;
    const numAnim = (i: number) =>
      i === 0 ? ` data-anim="zoom-in" data-duration="1100ms"` : ` data-anim="rise" data-duration="${stepped(i) ? 600 : 800}ms"`;
    const counterMs = (i: number) => (i === 0 ? 1200 : stepped(i) ? 650 : 900);

    const nums = fill.figures
      .map(
        (f, i) =>
          `<p class="${cls("t-num", i === 0 && "is-lead")}"${numAnim(i)}${at(i, numDelay(i))}>${figureHtml(f, numDelay(i), counterMs(i))}</p>`,
      )
      .join("");
    const texts = fill.figures
      .map(
        (f, i) =>
          `<div class="${cls("t-txt", i === 0 && "is-lead")}" data-anim="fade-up"${at(i, txtDelay(i))}${stepped(i) ? ' data-duration="480ms"' : ""}><strong>${text(f.label)}</strong>${f.note ? `<span>${text(f.note)}</span>` : ""}</div>`,
      )
      .join("");

    return `${scopedStyle(css)}
<div class="${cls("content", "t-kpi-strip", !fill.headline && "no-head", (fill.headline?.replace(/<[^>]+>/g, "").length ?? 0) > 72 && "is-long", fill.source && "has-source")}" style="--lead:${num(leadCol, 400, 1000, 0)}px;--n:${n};--l:${num(l, 48, 400, 0)}px;--s:${num(s, 40, 220, 0)}px">
  ${fill.headline ? `<h2 class="h2 t-head" data-anim="mask-up" data-duration="820ms">${rich(fill.headline)}</h2>` : ""}
  <div class="t-strip">
    ${nums}
    <div class="t-rule" aria-hidden="true" data-anim="grow-x" data-duration="1000ms" data-delay="260ms"></div>
    ${texts}
  </div>
  ${fill.source ? `<p class="t-source" data-anim="fade" data-delay="${click ? 640 : 1000}ms">Source: ${text(fill.source)}</p>` : ""}
</div>`;
  },
});
