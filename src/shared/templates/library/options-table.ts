import { z } from "zod";
import { attr, cls, defineTemplate, line, num, reveal, rich, richLine, scopedStyle, step, text } from "../kit.js";

// A booktabs-style table: a strong rule under the option names, hairlines
// between rows, nothing boxed. The only color is the recommended column, a
// tinted band with a small label that comes in after the rows.
const css = `
.t-options-table { --ot-crit: 500px; --ot-pad: 22px; --ot-size: 28px; --ot-name: 34px; --dm-focus-dim: .3; }
.t-options-table .t-head { margin: 0 0 44px; padding-top: 6px; max-width: 1500px; font-size: 64px; line-height: 1.06; }
.t-options-table.is-long .t-head { font-size: 54px; line-height: 1.08; }
.t-options-table .t-table {
  position: relative; display: grid;
  grid-template-columns: var(--ot-crit) repeat(var(--ot-n), minmax(0, 1fr));
}
.t-options-table .t-row, .t-options-table .t-body {
  grid-column: 1 / -1; display: grid; grid-template-columns: subgrid; position: relative; z-index: 1;
}
.t-options-table .t-cols { grid-row: 1; border-bottom: 2px solid transparent; }
.t-options-table .t-rule { grid-area: 1 / 1 / 2 / -1; align-self: end; height: 2px; z-index: 1; background: var(--dm-ink-3); }
.t-options-table .t-body { grid-row: 2; }
.t-options-table .t-band {
  grid-row: 1 / 3; margin: 0 6px -12px; border-radius: var(--dm-radius); position: relative; z-index: 0;
  background: color-mix(in srgb, var(--dm-accent) 11%, transparent);
  box-shadow: inset 0 3px 0 var(--dm-accent);
}
.t-options-table .t-rec {
  position: absolute; left: 0; right: 0; top: 22px; text-align: center;
  font-size: 18px; line-height: 1; font-weight: 700; letter-spacing: 0.16em; text-transform: uppercase;
  white-space: nowrap; color: var(--dm-accent);
}
.t-options-table .t-opt {
  display: flex; align-items: flex-end; justify-content: center; text-align: center;
  padding: 64px 18px 20px; font-family: var(--dm-display-font); font-size: var(--ot-name);
  line-height: 1.1; font-weight: 700; letter-spacing: -0.01em; color: var(--dm-ink); text-wrap: balance;
}
.t-options-table .t-body .t-row { border-bottom: 1px solid var(--dm-line); }
.t-options-table .t-body .t-row:last-child { border-bottom: 0; }
.t-options-table .dm-focus .t-crit { color: var(--dm-ink); }
.t-options-table .t-body .t-row > * { padding: var(--ot-pad) 18px; font-size: var(--ot-size); line-height: 1.25; }
.t-options-table .t-body .t-crit { padding-left: 0; color: var(--dm-ink-2); text-wrap: pretty; }
.t-options-table .t-cell {
  display: flex; align-items: center; justify-content: center; text-align: center;
  font-weight: 600; color: var(--dm-ink); font-variant-numeric: tabular-nums; text-wrap: balance;
}
.t-options-table .t-m { position: relative; display: block; width: 1.4em; height: 1.04em; font-size: 1.2em; }
.t-options-table .t-m::before { content: ""; position: absolute; box-sizing: border-box; }
.t-options-table .t-yes::before {
  left: 0.46em; top: -0.08em; width: 0.48em; height: 0.88em; border: solid currentColor;
  border-width: 0 0.18em 0.18em 0; border-radius: 0.04em; transform: rotate(42deg);
}
.t-options-table .t-part { color: var(--dm-ink-2); }
.t-options-table .t-part::before {
  left: 0.3em; top: 0.12em; width: 0.8em; height: 0.8em; border-radius: 50%;
  border: 0.11em solid currentColor; background: linear-gradient(90deg, currentColor 50%, transparent 50%);
}
.t-options-table .t-no { color: var(--dm-ink-3); }
.t-options-table .t-no::before {
  left: 0.34em; right: 0.34em; top: calc(50% - 0.08em); height: 0.16em; border-radius: 0.08em; background: currentColor;
}
.t-options-table.no-rec .t-opt { padding-top: 20px; }
.t-options-table .t-note { margin: 30px 0 0; font-size: 20px; line-height: 1.45; color: var(--dm-ink-3); text-wrap: pretty; }
`;

type Mark = "yes" | "partial" | "no";
const MARK_LABEL: Record<Mark, string> = { yes: "Yes", partial: "Partly", no: "No" };

/** Values drawn as a mark; the symbols agents tend to type map onto the same three glyphs. */
const MARKS: Record<string, Mark> = {
  yes: "yes", "✓": "yes", "✔": "yes", "✔️": "yes", "✅": "yes", "☑": "yes", "☑️": "yes",
  partial: "partial", partly: "partial", half: "partial", "~": "partial", "◐": "partial",
  no: "no", "✗": "no", "✘": "no", "×": "no", "❌": "no", "-": "no", "–": "no", "—": "no",
};
const markOf = (v: string): Mark | undefined => MARKS[v.trim().toLowerCase()];

/** Type scale from roomy to tight: row padding, cell text, option names. */
const LEVELS = [
  { pad: 32, size: 34, name: 44 },
  { pad: 26, size: 30, name: 38 },
  { pad: 22, size: 28, name: 34 },
  { pad: 18, size: 26, name: 32 },
  { pad: 14, size: 24, name: 30 },
  { pad: 11, size: 22, name: 28 },
];

/** Lines a text of `len` characters takes at `size` px in `width` px; `em` is the average glyph width (generous). */
const lines = (len: number, size: number, width: number, em = 0.5) => Math.max(1, Math.ceil((len * size * em) / (width * 0.96)));

const value = z
  .string()
  .trim()
  .min(1)
  .max(28)
  .describe(
    '"yes", "partial" or "no" draw a mark (check, half circle, dash; ✓, ✗ and - work too); anything else is shown as short text, e.g. "€1.1M" or "Q2 2027".',
  );

export default defineTemplate({
  id: "options-table",
  kind: "slide",
  name: "Options table",
  category: "comparison",
  useWhen: "Two to four options compared on the same criteria, with one recommended.",
  motion: ["entrance", "stagger", "steps", "spotlight"],
  notes:
    "A CSS grid table: .t-cols holds the option names, .t-body the rows (subgrid, so columns line up), one .t-row per criterion; the strong rule under the names is its own element (.t-rule) so it can grow across. The recommended column is .t-band (accent tint with an inset accent top line) and its .t-rec label, placed by grid-column; it lands last (zoom-in) after the rows rise. With reveal \"click\" .t-body is a data-focus-group: each click spotlights one row (its label turns ink, the rest dim to --dm-focus-dim 0.3), and the last click brings the band and lifts the spotlight. Row padding, cell type, option-name size and the criteria column width are --ot-pad, --ot-size, --ot-name and --ot-crit, set inline on the root from how much the table holds. Marks are CSS glyphs sized in em (.t-yes, .t-part, .t-no; font-size on .t-m scales all three); keep them in ink so the band stays the only color.",
  fill: z
    .object({
      headline: richLine(110, "The conclusion the table supports, as a full sentence; mark the decisive words.").optional(),
      options: z
        .array(line(24, "Option name, a few words."))
        .min(2)
        .max(4)
        .describe("Two to four options, one per column, in the order to read them."),
      criteria: z
        .array(
          z.object({
            label: line(40, "What the options are compared on."),
            values: z.array(value).min(2).max(4).describe("One value per option, in the same order as options."),
          }),
        )
        .min(3)
        .max(7)
        .describe("Three to seven criteria, one per row, most important first."),
      recommended: line(24, "The recommended option, exactly as written in options.").optional(),
      recommendedLabel: line(16, "The small label on the recommended column, in the deck's language.").default("Recommended"),
      footnote: line(160, "Source of the figures or a short caveat, shown under the table.").optional(),
      reveal: reveal.describe('"click" spotlights the criteria one row per click, then brings in the recommendation highlight on the last click; "auto" shows it after the rows.'),
    })
    .superRefine((fill, ctx) => {
      const names = fill.options.map((o) => o.toLowerCase());
      if (new Set(names).size !== names.length) {
        ctx.addIssue({ code: "custom", path: ["options"], message: "Option names must be different from each other." });
      }
      fill.criteria.forEach((row, i) => {
        if (row.values.length !== fill.options.length) {
          ctx.addIssue({
            code: "custom",
            path: ["criteria", i, "values"],
            message: `Row "${row.label}" has ${row.values.length} values for ${fill.options.length} options; give one value per option, in the order of options.`,
          });
        }
      });
      if (fill.recommended && !names.includes(fill.recommended.toLowerCase())) {
        ctx.addIssue({
          code: "custom",
          path: ["recommended"],
          message: `"${fill.recommended}" is not one of the options (${fill.options.join(", ")}).`,
        });
      }
    }),
  example: {
    headline: "Buying the booking system gets every clinic live <em>a year sooner</em> than building it.",
    options: ["Build in-house", "Buy off the shelf", "Extend current system"],
    criteria: [
      { label: "Live in all 14 clinics", values: ["Q3 2028", "Q2 2027", "Q1 2028"] },
      { label: "Patients book online", values: ["yes", "yes", "partial"] },
      { label: "Linked to the patient record", values: ["yes", "partial", "yes"] },
      { label: "Hosted in our own data center", values: ["yes", "no", "yes"] },
      { label: "Cost over five years", values: ["€2.4M", "€1.1M", "€1.6M"] },
    ],
    recommended: "Buy off the shelf",
    footnote: "Costs from three vendor quotes and the IT cost model, March 2026.",
    reveal: "auto",
  },
  variants: [
    {
      label: "fewest",
      fill: {
        options: ["Paper form", "Online form"],
        criteria: [
          { label: "Can be filed at any hour", values: ["no", "yes"] },
          { label: "Average processing time", values: ["12 days", "3 days"] },
          { label: "Works without an account", values: ["yes", "partial"] },
        ],
      },
    },
    {
      label: "four-options",
      fill: {
        options: ["Self-hosted SQL", "Managed SQL", "Key-value store", "Document store"],
        criteria: [
          { label: "Runs in our EU region", values: ["yes", "yes", "yes", "yes"] },
          { label: "SQL and joins", values: ["yes", "yes", "no", "partial"] },
          { label: "Point-in-time recovery", values: ["partial", "yes", "yes", "yes"] },
          { label: "On-call load for the team", values: ["High", "Low", "Low", "Low"] },
          { label: "Monthly cost at today's load", values: ["$1,900", "$2,600", "$3,400", "$3,100"] },
        ],
        recommended: "Managed SQL",
        footnote: "Prices from the providers' public calculators for 2 TB and 4,000 writes per second, May 2026.",
      },
    },
    {
      label: "most-and-longest",
      fill: {
        headline:
          "The shared regional warehouse halves delivery times to rural stores without <em>a new building</em>.",
        options: ["Expand the city depot", "New rural warehouse", "Shared regional hub", "Third-party logistics"],
        criteria: [
          { label: "Delivery time to the most remote store", values: ["52 hours", "20 hours", "24 hours", "30 hours"] },
          { label: "Capital cost before the first delivery", values: ["€6.2M", "€14.8M", "€3.1M", "none"] },
          { label: "Running cost per year", values: ["€1.9M", "€2.7M", "€2.2M", "€3.4M"] },
          { label: "Open by the next peak season", values: ["yes", "no", "yes", "yes"] },
          { label: "Own staff keep the routes", values: ["yes", "yes", "partial", "no"] },
          { label: "Room to grow after 2030", values: ["no", "yes", "partial", "yes"] },
          { label: "Planning permission needed", values: ["Extension, 9-12 months", "New site, 18-24 months", "Change of use only", "Not needed"] },
        ],
        recommended: "Shared regional hub",
        recommendedLabel: "Preferred option",
        footnote: "Delivery times from route simulations on 2025 order data; costs from the board paper of February 2026, including leases over ten years.",
        reveal: "click",
      },
    },
  ],
  title: (fill) =>
    fill.headline
      ? fill.headline.replace(/<[^>]+>/g, "")
      : fill.recommended
        ? `${fill.recommended} is the recommended option.`
        : `${fill.options.slice(0, -1).join(", ")} and ${fill.options[fill.options.length - 1]} compared.`,
  render: (fill) => {
    const n = fill.options.length;
    const rows = fill.criteria.length;
    const recIndex = fill.recommended ? fill.options.findIndex((o) => o.toLowerCase() === fill.recommended!.toLowerCase()) : -1;
    // Fit the type to the room: the largest level whose estimated height stays inside the safe zone.
    const crit = n === 2 ? 600 : n === 3 ? 500 : 460;
    const col = (1680 - crit) / n - 36;
    const plain = fill.headline?.replace(/<[^>]+>/g, "") ?? "";
    const headSize = plain.length > 72 ? 54 : 64;
    const fixed =
      (plain ? lines(plain.length, headSize, 1500) * headSize * 1.08 + 50 : 0) + (fill.footnote ? 30 + lines(fill.footnote.length, 20, 1680, 0.48) * 29 : 0) + (recIndex < 0 ? 46 : 90);
    const height = (l: (typeof LEVELS)[number]) =>
      fixed +
      Math.max(...fill.options.map((o) => lines(o.length, l.name, col))) * l.name * 1.1 +
      fill.criteria.reduce((h, row) => {
        const most = Math.max(
          lines(row.label.length, l.size, crit - 18, 0.47),
          ...row.values.map((v) => (markOf(v) ? 1 : lines(v.length, l.size, col, 0.53))),
        );
        return h + most * l.size * 1.25 + l.pad * 2 + 1;
      }, 0);
    // Four columns are narrow: they start one level down from the top, so names stay on one or two lines.
    const level = LEVELS.slice(n === 4 ? 2 : 0).find((l) => height(l) <= 770) ?? LEVELS[LEVELS.length - 1];
    // The headline masks up, the option names follow as one row, the rule under them grows across,
    // the rows rise in a quick stagger and the recommended column lands last. With reveal "click"
    // each click spotlights one row, and the last click brings the band and lifts the spotlight.
    const click = fill.reveal === "click";
    const t0 = fill.headline ? 160 : 40;
    const rowsAt = t0 + 260;
    const bandDelay = rowsAt + (rows - 1) * 55 + 220;
    const recAttrs = `data-anim="zoom-in"${click ? `${step(fill.reveal, rows + 1)} data-duration="640ms"` : ` data-delay="${bandDelay}ms" data-duration="760ms"`}`;
    const cell = (v: string) => {
      const mark = markOf(v);
      return mark
        ? `<span class="t-cell" role="cell"><i class="t-m t-${mark.slice(0, 4)}" role="img" aria-label="${MARK_LABEL[mark]}"></i></span>`
        : `<span class="t-cell" role="cell">${text(v)}</span>`;
    };
    const head = fill.options
      .map((o, i) =>
        i === recIndex
          ? `<span class="t-opt" role="columnheader" aria-label="${attr(`${o}, ${fill.recommendedLabel}`)}">${text(o)}</span>`
          : `<span class="t-opt" role="columnheader">${text(o)}</span>`,
      )
      .join("");
    const body = fill.criteria
      .map(
        (row, i) =>
          `<div class="t-row" role="row"${click ? ` data-focus="${i + 1}"` : ""}><span class="t-crit" role="rowheader">${text(row.label)}</span>${row.values.map(cell).join("")}</div>`,
      )
      .join("");
    const vars = `--ot-n: ${num(n, 2, 4, 0)}; --ot-crit: ${num(crit, 300, 700, 0)}px; --ot-pad: ${num(level.pad, 8, 32, 0)}px; --ot-size: ${num(level.size, 22, 34, 0)}px; --ot-name: ${num(level.name, 26, 44, 0)}px`;
    return `${scopedStyle(css)}
<div class="${cls("content", "t-options-table", recIndex < 0 && "no-rec", headSize < 64 && "is-long")}" style="${vars}">
  ${fill.headline ? `<h2 class="h2 t-head" data-anim="mask-up" data-duration="760ms">${rich(fill.headline)}</h2>` : ""}
  <div class="fill">
    <div class="t-table" role="table">
      ${recIndex >= 0 ? `<div class="t-band" aria-hidden="true" style="grid-column: ${recIndex + 2}" ${recAttrs}><span class="t-rec">${text(fill.recommendedLabel)}</span></div>` : ""}
      <div class="t-row t-cols" role="row" data-anim="mask-up" data-delay="${t0}ms" data-duration="700ms"><span role="columnheader"></span>${head}</div>
      <i class="t-rule" aria-hidden="true" data-anim="grow-x" data-delay="${t0 + 100}ms" data-duration="800ms"></i>
      <div class="t-body"${click ? " data-focus-group" : ""} data-stagger="55ms" data-anim-children="rise" data-duration="700ms" data-delay="${rowsAt}ms">${body}</div>
    </div>
    ${fill.footnote ? `<p class="t-note" data-anim="fade" data-delay="${bandDelay + 150}ms">${text(fill.footnote)}</p>` : ""}
  </div>
</div>`;
  },
});
