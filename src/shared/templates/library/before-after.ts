import { z } from "zod";
import { cls, defineTemplate, line, num, reveal, rich, richLine, scopedStyle, step, text } from "../kit.js";

// The before side is quiet (small, ink-3, plain hairlines). The after side sits
// on an accent-tinted field that bleeds off the bottom-right corner, set in
// large display type. The field's left edge is the pivot, marked by an arrow disc.
const css = `
.t-before-after { --ba-before: 500px; --ba-gap: 150px; --ba-size: 48px; --ba-bsize: 28px; --ba-bpad: 20px; }
.t-before-after .t-head { margin: 0 0 56px; padding-top: 4px; max-width: 1560px; }
.t-before-after.is-long .t-head { font-size: 50px; }
.t-before-after .t-cmp {
  position: relative; grid-template-columns: var(--ba-before) minmax(0, 1fr);
  grid-template-rows: auto 1fr; gap: 0 var(--ba-gap);
  align-items: start; align-content: start; padding-top: 60px;
}
.t-before-after.no-head .t-cmp { grid-template-rows: auto auto; align-content: center; padding-top: 0; }
.t-before-after .t-field {
  position: absolute; top: 0; right: -120px; bottom: -140px;
  left: calc(var(--ba-before) + var(--ba-gap) / 2);
  background: color-mix(in srgb, var(--dm-accent) 9%, transparent);
  border-left: 2px solid var(--dm-accent);
}
.t-before-after.no-head .t-field { top: -160px; }
.t-before-after .t-after { grid-column: 2; grid-row: 1 / 3; }
.t-before-after .t-label {
  position: relative; margin: 0 0 22px; font-size: 20px; line-height: 28px; font-weight: 700;
  letter-spacing: 0.16em; text-transform: uppercase; color: var(--dm-ink-3);
}
.t-before-after .t-after .t-label { color: var(--dm-accent); }
.t-before-after .t-lab { display: inline-block; }
.t-before-after .t-pivot {
  position: absolute; top: -22px; left: calc(var(--ba-gap) / -2 - 35px);
  width: 72px; height: 72px; border-radius: 50%; display: grid; place-items: center;
  background: var(--dm-accent); color: var(--dm-bg);
}
.t-before-after .t-before .rules > li {
  padding: var(--ba-bpad) 0; font-size: var(--ba-bsize); line-height: 1.36;
  color: var(--dm-ink-3); text-wrap: pretty;
}
.t-before-after .t-after .rules > li {
  position: relative; padding: calc(var(--ba-size) * 0.46) 0 calc(var(--ba-size) * 0.54);
  border-color: color-mix(in srgb, var(--dm-accent) 28%, transparent);
  font-family: var(--dm-display-font); font-size: var(--ba-size); line-height: 1.12;
  font-weight: 700; letter-spacing: -0.015em; color: var(--dm-ink); text-wrap: balance;
}
.t-before-after .t-after .rules > li::before {
  content: ""; position: absolute; left: 0; top: -2px; width: 64px; height: 3px; background: var(--dm-accent);
}
.t-before-after.is-solo .t-after .rules > li { line-height: 1.06; letter-spacing: -0.025em; border-bottom: 0; }
.t-before-after .t-source {
  grid-column: 1; grid-row: 2; align-self: end; margin: 32px 0 0;
  font-size: 18px; line-height: 1.4; color: var(--dm-ink-3); text-wrap: pretty;
}
.t-before-after.is-paired .t-cmp { grid-template-rows: auto repeat(var(--ba-n), auto) 1fr; }
.t-before-after.is-paired.no-head .t-cmp { grid-template-rows: auto repeat(var(--ba-n), auto) auto; }
.t-before-after.is-paired :is(.t-before, .t-after) { grid-row: 1 / -2; display: grid; grid-template-rows: subgrid; }
.t-before-after.is-paired .rules { grid-row: 2 / -1; display: grid; grid-template-rows: subgrid; }
.t-before-after.is-paired .rules > li { display: flex; align-items: center; }
.t-before-after.is-paired .t-source { grid-row: -2 / -1; }
.t-before-after.is-paired.is-solo .t-before .rules > li { border-bottom: 0; }
`;

/** The pivot's arrow; it draws itself through the disc right after the disc pops. */
const arrow = (delay: number) =>
  `<svg viewBox="0 0 24 24" width="32" height="32" aria-hidden="true"><path d="M4.5 12h14.5M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" data-anim="draw" data-delay="${delay}ms" data-duration="420ms"/></svg>`;

/** Lines a text of `len` characters takes at `size` px in a column `width` px wide (generous estimate). */
const lines = (len: number, size: number, width: number) => Math.max(1, Math.ceil((len * size * 0.5) / (width * 0.92)));

/** After-side sizes (largest first) and before-side sizes with the padding above and below each point. */
const AFTER_SIZES = [80, 72, 64, 56, 52, 48, 44, 40, 36];
const BEFORE_PAD: Record<number, number> = { 28: 20, 26: 17, 24: 14, 22: 11 };
const BEFORE_SIZES = [28, 26, 24, 22];

/** Estimated height of one after point at `s` px (line height `lh`) and one before point at `b` px. */
const afterH = (p: string, s: number, lh: number) => lines(p.length, s, 1030) * s * lh + s + 1;
const beforeH = (p: string, b: number) => lines(p.length, b, 500) * b * 1.36 + BEFORE_PAD[b] * 2 + 1;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/**
 * The largest after size, then the largest before size, whose lists fit `room`.
 * Paired rows are as tall as the taller of the two points; unpaired lists only
 * share the label row, and the source sits under the before list.
 */
function fitSizes(before: string[], after: string[], cap: number, lh: number, room: number, src: number, paired: boolean) {
  const sizes = AFTER_SIZES.filter((s) => s <= cap);
  for (const s of sizes) {
    for (const b of BEFORE_SIZES) {
      const fits = paired
        ? sum(after.map((p, i) => Math.max(afterH(p, s, lh), beforeH(before[i], b)))) + src <= room
        : sum(after.map((p) => afterH(p, s, lh))) <= room && sum(before.map((p) => beforeH(p, b))) + src <= room;
      if (fits) return { size: s, bsize: b };
    }
  }
  return { size: sizes[sizes.length - 1], bsize: 22 };
}

const point = line(64, "One short line, ideally with a concrete figure or fact.");

const side = (fallback: string, role: string) =>
  z
    .object({
      label: line(28, `Label above this side, e.g. "${fallback}", "Today", "2024".`).default(fallback),
      points: z
        .array(point)
        .min(1)
        .max(4)
        .describe(
          `One to four short lines that describe ${role}. With as many points as the other side, each one sits across from its counterpart, so keep the order matched.`,
        ),
    })
    .describe(`The ${role}.`);

export default defineTemplate({
  id: "before-after",
  kind: "slide",
  name: "Before and after",
  category: "comparison",
  useWhen: "Two states of the same thing, old and new, where the new state is the point.",
  motion: ["entrance", "stagger", "steps", "draw"],
  notes:
    "The before side (.t-before) is a quiet .rules list in --dm-ink-3; the after side (.t-after) sits on .t-field, an accent tint that bleeds off the bottom-right corner, with .t-pivot (the arrow disc) on its left edge. With the same number of points on both sides the root gets .is-paired and the two lists share grid rows (subgrid, row count in --ba-n), so each old point sits across from the new one; drop the class to let the lists run independently. Column widths come from --ba-before and --ba-gap; the type sizes --ba-size (after), --ba-bsize and --ba-bpad (before) are set inline from how much text there is, so raise or lower them there. Keep the accent on the after side only. The motion leads to the pivot: the headline masks up, the before side settles quietly, then the field sweeps out of the pivot line (clip-reveal), the disc pops, its arrow draws and the after points rise; with reveal \"click\" the field, pivot and after points share data-step=\"1\", so that whole gesture plays on the click.",
  fill: z.object({
    headline: richLine(120, "The claim the comparison proves, as a full sentence; mark the decisive words.").optional(),
    before: side("Before", "old state, the past"),
    after: side("After", "new state, the point of the slide"),
    source: line(120, 'Where the figures come from; shown after "Source:".').optional(),
    reveal: reveal.describe('"click" shows the before side alone and brings in the after side on the next click/→; "auto" shows both with the slide.'),
  }),
  example: {
    headline: "The new bus network trades thin coverage for a bus <em>every ten minutes</em>.",
    before: {
      label: "Today",
      points: [
        "38 lines, most of them every 30 minutes",
        "Routes wind through side streets to reach every stop",
        "Transfers timed to the minute, lost with any delay",
      ],
    },
    after: {
      label: "From August 2027",
      points: [
        "22 lines, every 10 minutes on the core network",
        "Straight routes along the main roads",
        "No timetable needed to change buses",
      ],
    },
    source: "Draft network plan, municipal transit board, March 2026",
    reveal: "auto",
  },
  variants: [
    {
      label: "fewest",
      fill: {
        before: { points: ["Quarterly reports, compiled by hand over three weeks"] },
        after: { points: ["A live dashboard, refreshed every night"] },
      },
    },
    {
      label: "many-to-one",
      fill: {
        headline: "Four tools for one support ticket become <em>one inbox</em>.",
        before: {
          points: [
            "Email for the first reply",
            "A spreadsheet to track who owns which case",
            "Chat to ask engineering",
            "A wiki page for the final answer",
          ],
        },
        after: { label: "Since the switch", points: ["One shared inbox, with the case history next to every reply"] },
        reveal: "click",
      },
    },
    {
      label: "one-to-many",
      fill: {
        headline: "One data platform now answers what used to take <em>four teams</em>.",
        before: { points: ["A request to the analytics team, answered in about two weeks"] },
        after: {
          label: "With the platform",
          points: [
            "Self-service dashboards for every department",
            "Data refreshed every hour instead of every month",
            "One definition of revenue across all reports",
            "Access rules managed in one place, audited quarterly",
          ],
        },
        source: "Internal survey of 240 platform users, May 2026",
      },
    },
    {
      label: "most-and-longest",
      fill: {
        headline:
          "Shipping each pull request on its own cut the median lead time from commit to production from <em>nine days to two</em>.",
        before: {
          label: "Release train, 2024",
          points: [
            "Changes wait for the fortnightly release train to leave",
            "Manual QA sign-off on a shared staging server every time",
            "Rollback means a full redeploy and two hours of downtime",
            "Release notes written by hand the evening before the release",
          ],
        },
        after: {
          label: "Continuous delivery, 2026",
          points: [
            "Every merged pull request ships to production the same day",
            "Automated checks run on each change, in its own preview",
            "Rollback is one click and takes less than a minute",
            "Release notes are generated from the merged pull requests",
          ],
        },
        source: "Deployment log of the platform team, January 2024 to June 2026, 3,412 releases",
        reveal: "click",
      },
    },
  ],
  title: (fill) =>
    fill.headline ? fill.headline.replace(/<[^>]+>/g, "") : `${fill.after.label}: ${fill.after.points[0]}`,
  render: (fill) => {
    const click = fill.reveal === "click";
    const after = fill.after.points;
    // Vertical room under the headline (or the whole safe zone without one), minus the label row.
    const plain = fill.headline?.replace(/<[^>]+>/g, "") ?? "";
    const long = plain.length > 90;
    const head = plain ? lines(plain.length, long ? 50 : 56, 1560) * (long ? 55 : 62) + 120 : 40;
    const room = 780 - head - 50;
    const cap = [80, 64, 56, 48][after.length - 1] - (plain && after.length === 1 ? 8 : 0);
    // Same count on both sides: each old point sits across from the new one that replaces it.
    const paired = fill.before.points.length === after.length;
    const { size, bsize } = fitSizes(fill.before.points, after, cap, after.length === 1 ? 1.06 : 1.12, room, fill.source ? 90 : 0, paired);
    const s1 = step(fill.reveal, 1);
    // The pivot is the moment: the before side settles quietly, then the field sweeps out of the
    // pivot line, the disc pops, the arrow draws and the new points rise. With reveal "click" that
    // whole gesture plays on the click (delays count from it), so it is tighter.
    // Without a headline the before side is all there is to wait for, so the pivot comes sooner.
    const at = plain ? 520 : 400;
    const T = click
      ? { field: 0, fieldDur: 600, pivot: 60, arrow: 170, label: 100, labelDur: 520, pts: 130, gap: 45, ptDur: 520 }
      : { field: at, fieldDur: 760, pivot: at + 80, arrow: at + 180, label: at + 120, labelDur: 600, pts: at + 200, gap: 70, ptDur: 700 };
    const before = fill.before.points.map((p) => `<li>${text(p)}</li>`).join("");
    const afterItems = after
      .map((p, i) => `<li data-anim="rise" data-delay="${T.pts + i * T.gap}ms" data-duration="${T.ptDur}ms"${s1}>${text(p)}</li>`)
      .join("");
    return `${scopedStyle(css)}
<div class="${cls("content", "t-before-after", after.length === 1 && "is-solo", paired && "is-paired", !plain && "no-head", long && "is-long")}" style="--ba-size: ${num(size, 28, 84)}px; --ba-bsize: ${num(bsize, 22, 30)}px; --ba-bpad: ${num(BEFORE_PAD[bsize], 8, 24)}px${paired ? `; --ba-n: ${num(after.length, 1, 4, 0)}` : ""}">
  ${plain ? `<h2 class="h2 t-head" data-anim="mask-up" data-duration="760ms">${rich(fill.headline)}</h2>` : ""}
  <div class="split t-cmp">
    <div class="t-field" aria-hidden="true" data-anim="clip-reveal" data-delay="${T.field}ms" data-duration="${T.fieldDur}ms"${s1}></div>
    <div class="t-before">
      <p class="t-label" data-anim="fade" data-delay="${plain ? 160 : 60}ms">${text(fill.before.label)}</p>
      <ul class="rules" data-stagger="60ms" data-anim-children="fade-up" data-duration="560ms" data-delay="${plain ? 220 : 120}ms">${before}</ul>
    </div>
    <div class="t-after">
      <p class="t-label">
        <span class="t-pivot" aria-hidden="true" data-anim="pop" data-delay="${T.pivot}ms"${s1}>${arrow(T.arrow)}</span>
        <span class="t-lab" data-anim="mask-up" data-delay="${T.label}ms" data-duration="${T.labelDur}ms"${s1}>${text(fill.after.label)}</span>
      </p>
      <ul class="rules">${afterItems}</ul>
    </div>
    ${fill.source ? `<p class="t-source" data-anim="fade" data-delay="${click ? 700 : 1000}ms">Source: ${text(fill.source)}</p>` : ""}
  </div>
</div>`;
  },
});
