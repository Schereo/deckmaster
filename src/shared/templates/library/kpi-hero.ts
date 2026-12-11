import { z } from "zod";
import { cls, counter, defineTemplate, line, num, reveal, rich, richLine, scopedStyle, text } from "../kit.js";

const css = `
.t-kpi-hero .t-grid {
  display: grid; grid-template-columns: minmax(440px, max-content) minmax(0, 720px); column-gap: 112px; align-items: end;
}
.t-kpi-hero .t-grid > * { grid-row: 1; }
.t-kpi-hero .t-grid > .t-claim { grid-column: 2; }
.t-kpi-hero .t-grid > .t-cmp, .t-kpi-hero .t-grid > .t-context { grid-row: 2; align-self: start; margin-top: 60px; }
.t-kpi-hero .t-grid > .t-cmp { grid-column: 1; width: 0; min-width: 100%; }
.t-kpi-hero .t-grid > .t-context { grid-column: 2; }
.t-kpi-hero .t-fig {
  margin: 0; font-family: var(--dm-display-font); font-weight: 700; font-size: var(--fig, 480px);
  line-height: 0.9; letter-spacing: -0.045em; color: var(--dm-accent); white-space: nowrap;
  font-variant-numeric: lining-nums tabular-nums; text-box: trim-both cap alphabetic;
}
.t-kpi-hero .t-v { display: inline-block; text-align: right; }
.t-kpi-hero .t-v.is-after { text-align: left; }
.t-kpi-hero .t-v::before { content: attr(data-count-orig); display: block; height: 0; overflow: hidden; visibility: hidden; }
.t-kpi-hero .t-pre { font-size: 0.5em; vertical-align: 0.62em; letter-spacing: -0.02em; margin-right: 0.04em; }
.t-kpi-hero .t-sign { margin-right: 0.02em; }
.t-kpi-hero .t-sym { font-size: 0.55em; letter-spacing: -0.02em; margin-left: 0.02em; }
.t-kpi-hero .t-unit {
  font-family: var(--dm-font); font-size: max(0.16em, 44px); font-weight: 600; letter-spacing: -0.01em;
  color: var(--dm-ink-2); margin-left: 0.4em;
}
.t-kpi-hero .t-bars { display: grid; gap: 10px; margin-bottom: 26px; }
.t-kpi-hero .t-bars i { display: block; height: 14px; }
.t-kpi-hero .t-now { background: var(--dm-accent); }
.t-kpi-hero .t-was { background: color-mix(in srgb, var(--dm-ink-3) 42%, transparent); }
.t-kpi-hero .t-cmp.is-plain { padding-top: 28px; border-top: 1px solid var(--dm-line); }
.t-kpi-hero .t-delta { margin: 0; font-size: 28px; line-height: 1.35; color: var(--dm-ink-2); text-wrap: balance; }
.t-kpi-hero .t-delta b { color: var(--dm-ink); font-weight: 700; white-space: nowrap; }
.t-kpi-hero .t-delta svg { width: 0.78em; height: 0.78em; margin-right: 0.42em; vertical-align: -0.05em; color: var(--dm-accent); }
.t-kpi-hero .t-delta.has-icon { padding-left: 1.2em; text-indent: -1.2em; }
.t-kpi-hero .t-claim { font-size: 60px; line-height: 1.08; max-width: none; text-box: trim-both cap alphabetic; }
.t-kpi-hero.is-long .t-claim { font-size: 52px; line-height: 1.1; }
.t-kpi-hero .t-context { margin: 0; font-size: 28px; line-height: 1.45; color: var(--dm-ink-2); text-wrap: pretty; }
.t-kpi-hero .t-source { position: absolute; left: 0; bottom: 0; margin: 0; font-size: 18px; letter-spacing: 0.02em; color: var(--dm-ink-3); }
`;

const UP = `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 17V3M4 9l6-6 6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const DOWN = `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3v14M4 11l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/** A figure as plain text: "$4.2M", "38%", "11 weeks". */
function format(value: number, decimals: number, prefix = "", suffix = ""): string {
  const digits =
    Math.abs(value) >= 1000
      ? value.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
      : value.toFixed(decimals);
  return `${prefix}${digits}${suffix}`;
}

/**
 * The largest size (px) at which the figure fits a column of `width` px. Glyph
 * widths are the widest of the three theme fonts (Newsreader, Lato, Inter at 700).
 */
function fitSize(digits: string, prefix: string, symbol: string, unit: string, width: number, max: number): number {
  let em = prefix.length * 0.36;
  for (const ch of digits) em += /[0-9]/.test(ch) ? 0.62 : /[.,]/.test(ch) ? 0.22 : 0.6;
  for (const ch of symbol) em += 0.55 * (ch === "%" ? 0.97 : /[MW]/.test(ch) ? 1.05 : 0.66);
  for (let size = max; size > 100; size -= 4) {
    const unitPx = unit ? Math.max(0.16 * size, 44) * (0.4 + 0.6 * unit.length) : 0;
    if (size * em + unitPx <= width) return size;
  }
  return 100;
}

export default defineTemplate({
  id: "kpi-hero",
  kind: "slide",
  name: "Big number",
  category: "numbers",
  useWhen: "One number carries the slide: a huge counting figure, why it matters, and what it was before.",
  motion: ["entrance", "counter", "steps"],
  notes:
    "The figure (.t-fig) and the claim stand on one baseline: both are trimmed to cap height and baseline (text-box), and the first row of .t-grid aligns to its end. The first column hugs the figure (at least 440px) and the claim column is at most 720px, so a short figure sits close to its claim; the figure size comes inline as --fig, so lower it to give the claim more room. Only the digits in .t-v count, and .t-v keeps their final width while counting, so the prefix (.t-pre), a symbol suffix such as % (.t-sym) and a word unit such as weeks (.t-unit) never move. The comparison pairs two proportional bars (.t-now in the accent, .t-was muted; left out when a value is negative) with the \"Down from\" line (.t-delta). The figure zooms in while it counts, the claim rises after it and the bars grow from the left, the old value first; with reveal \"click\" the comparison waits for one click.",
  fill: z.object({
    value: z
      .number()
      .finite()
      .min(-9_999_999)
      .max(9_999_999)
      .describe("The number. Abbreviate large ones and put the unit in suffix: 4.2 with suffix \"bn\", not 4200000000."),
    prefix: z.string().min(1).max(3).optional().describe('Before the number, e.g. "$" or "€".'),
    suffix: z
      .string()
      .min(1)
      .max(12)
      .optional()
      .describe('After the number. A symbol ("%", "x", "M", "bn") sits close; a word (" weeks", " kWh") becomes a smaller unit.'),
    decimals: z.number().int().min(0).max(2).optional().describe("Decimal places shown; default 0 for whole numbers, else 1."),
    claim: richLine(120, 'Why the number matters, as a full sentence; mark the decisive words. It may continue the number ("Of all calls ..." after 38%); the slide title then starts with the number.'),
    context: line(150, "One sentence of context under the claim.").optional(),
    from: z
      .number()
      .finite()
      .min(-9_999_999)
      .max(9_999_999)
      .optional()
      .describe('The previous value in the same unit (prefix and suffix are reused), shown as "Down from 11 weeks" under two proportional bars; the bars are left out when a value is negative.'),
    fromLabel: line(36, 'When or what the previous value was, e.g. "in 2023" or "before the pilot".').optional(),
    source: line(110, 'Where the number comes from; shown after "Source:".').optional(),
    reveal: reveal.describe('"click" holds the comparison back for one click; "auto" shows everything with the slide.'),
  }),
  example: {
    value: 5.2,
    suffix: " weeks",
    claim: "Building permits now clear in half the time, because three offices review <em>in parallel</em>.",
    context: "Same reviewers, same rules. Only the routing changed: files go to all offices at once.",
    from: 11,
    fromLabel: "before the pilot",
    source: "Building department, median of 386 permits, January to June 2025",
    reveal: "auto",
  },
  variants: [
    {
      label: "fewest",
      fill: { value: 38, suffix: "%", claim: "Of all calls to the service line are about <em>one form</em>." },
    },
    {
      label: "longest",
      fill: {
        value: 1.28,
        prefix: "€",
        suffix: "M",
        decimals: 2,
        claim: "Energy savings from the school retrofit paid back the first three buildings <em>two years early</em>, without new staff.",
        context: "Measured against the 2019 baseline for heating, lighting and ventilation in all three buildings, and corrected for the weather of every winter since.",
        from: 0.91,
        fromLabel: "projected in the 2021 business case",
        source: "Facilities management, metered consumption 2022 to 2025, audited by the regional energy agency in March 2026",
        reveal: "click",
      },
    },
    {
      label: "short-figure",
      fill: {
        value: 9,
        suffix: " days",
        claim: "A single-family house is now approved in under two weeks, <em>without a single visit</em> to the town hall.",
        from: 77,
        fromLabel: "with paper forms in 2023",
        source: "Building department, permits for one- and two-family houses, 2025",
      },
    },
    {
      label: "negative",
      fill: {
        value: -2.4,
        suffix: "%",
        decimals: 1,
        claim: "Ridership fell for the <em>first time in a decade</em> after the fare change.",
        from: 3.1,
        fromLabel: "growth in 2024",
        source: "Transit authority, annual ridership report 2025",
      },
    },
    {
      label: "widest-number",
      fill: {
        value: 1284500,
        suffix: " kWh",
        claim: "Saved in the first winter, <em>more than the plan</em> promised for two.",
        from: 912000,
        fromLabel: "planned",
      },
    },
  ],
  title: (fill) => {
    const claim = fill.claim.replace(/<[^>]+>/g, "");
    // A claim that continues the number ("Of all calls ...") becomes "38% of all calls ...".
    if (!/^(of|more|less|fewer|faster|slower|higher|lower|per|is|are|was|were|saved|spent|cut)\b/i.test(claim)) return claim;
    const suffix = /^\s|[a-z]{3}/i.test(fill.suffix ?? "") ? ` ${fill.suffix?.trim()}` : (fill.suffix ?? "");
    const decimals = fill.decimals ?? (Number.isInteger(fill.value) ? 0 : 1);
    return `${format(fill.value, decimals, fill.prefix?.trim(), suffix)} ${claim[0].toLowerCase()}${claim.slice(1)}`;
  },
  render: (fill) => {
    const click = fill.reveal === "click";
    const decimals = fill.decimals ?? (Number.isInteger(fill.value) ? 0 : 1);
    const prefix = fill.prefix?.trim() ?? "";
    const suffix = fill.suffix ?? "";
    const unit = /^\s|[a-z]{3}/i.test(suffix) ? suffix.trim() : "";
    const symbol = unit ? "" : suffix.trim();
    // The sign stays outside the counter: a true minus that does not move while the digits count.
    const c = counter(Math.abs(fill.value), { decimals, group: Math.abs(fill.value) >= 1000 });
    const sign = fill.value < 0 ? "\u2212" : "";
    const size = fitSize(sign + c.text, prefix, symbol, unit, 860, 480);

    let comparison = "";
    if (fill.from !== undefined) {
      const fromDecimals = Number.isInteger(fill.from) ? 0 : Math.max(1, decimals);
      const was = format(fill.from, fromDecimals, prefix, unit ? ` ${unit}` : symbol).replace("-", "\u2212");
      const dir = fill.value < fill.from ? "Down" : fill.value > fill.from ? "Up" : "Unchanged";
      const icon = dir === "Down" ? DOWN : dir === "Up" ? UP : "";
      const max = Math.max(fill.value, fill.from);
      const bar = (name: string, v: number, ms: number) =>
        `<i class="${name}" style="width:${num((v / max) * 100, v > 0 ? 1 : 0, 100, 1)}%" data-anim="grow-x" data-duration="${click ? 520 : 760}ms"${at(ms, click)}></i>`;
      // The old value grows first, then the new one races it and stops at its own length.
      const bars =
        fill.value >= 0 && fill.from >= 0 && max > 0
          ? `<div class="t-bars" aria-hidden="true">${bar("t-now", fill.value, click ? 110 : 760)}${bar("t-was", fill.from, click ? 0 : 620)}</div>`
          : "";
      // Without bars the comparison opens with a hairline, which arrives with its text.
      const plain = bars ? "" : ` data-anim="fade"${at(click ? 0 : 640, click)}`;
      comparison = `<div class="${cls("t-cmp", !bars && "is-plain")}"${plain}>${bars}<p class="${cls("t-delta", icon && "has-icon")}" data-anim="fade-up"${at(click ? 180 : 880, click)}${click ? ' data-duration="460ms"' : ""}>${icon}${dir} from <b>${text(was)}</b>${fill.fromLabel ? ` ${text(fill.fromLabel)}` : ""}</p></div>`;
    }

    return `${scopedStyle(css)}
<div class="${cls("content", "t-kpi-hero", fill.claim.replace(/<[^>]+>/g, "").length > 95 && "is-long")}">
  <div class="fill t-grid">
    <p class="t-fig" style="--fig:${num(size, 100, 480, 0)}px" data-anim="zoom-in" data-duration="1100ms">${prefix ? `<span class="t-pre">${text(prefix)}</span>` : ""}${sign ? `<span class="t-sign">${sign}</span>` : ""}<span class="${cls("t-v", (prefix || sign) && "is-after")}"${c.attrs} data-duration="1200ms">${c.text}</span>${symbol ? `<span class="t-sym">${text(symbol)}</span>` : ""}${unit ? `<span class="t-unit">${text(unit)}</span>` : ""}</p>
    <h2 class="statement t-claim" data-anim="rise" data-delay="380ms" data-duration="900ms">${rich(fill.claim)}</h2>
    ${comparison}
    ${fill.context ? `<p class="t-context" data-anim="fade-up" data-delay="600ms">${text(fill.context)}</p>` : ""}
  </div>
  ${fill.source ? `<p class="t-source" data-anim="fade" data-delay="${click ? 700 : 1080}ms">Source: ${text(fill.source)}</p>` : ""}
</div>`;
  },
});

/** Timing for the comparison: a delay after the entrance, or one click and a short offset. */
function at(ms: number, click: boolean): string {
  return `${click ? ' data-step="1"' : ""} data-delay="${ms}ms"`;
}
