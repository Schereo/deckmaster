import { z } from "zod";
import { cls, defineTemplate, line, reveal, rich, richLine, scopedStyle, step, text } from "../kit.js";

/**
 * Size steps from roomy to compact: label sizes for now, next and later without a headline (lbl) and
 * with one (lblH, a step below it so the headline reads first), then title and detail sizes and spacing.
 * render() starts by item count and takes the first step whose estimated height fits.
 */
const STEPS = [
  { c: "s-xl", lbl: [72, 56, 44], lblH: [56, 44, 36], ttl: [44, 34, 29], det: [26, 26, 23], gap: 32, top: 34, below: 36, head: 72, hgap: 80, sep: 26, dmt: 8, lh: 1.38 },
  { c: "s-l", lbl: [60, 46, 38], lblH: [50, 40, 34], ttl: [36, 30, 27], det: [24, 24, 22], gap: 32, top: 28, below: 36, head: 64, hgap: 72, sep: 26, dmt: 8, lh: 1.38 },
  { c: "s-m", lbl: [50, 44, 38], lblH: [42, 34, 30], ttl: [28, 26, 24], det: [22, 22, 22], gap: 22, top: 20, below: 26, head: 52, hgap: 52, sep: 14, dmt: 5, lh: 1.32 },
  { c: "s-s", lbl: [44, 38, 34], lblH: [38, 32, 28], ttl: [27, 25, 23], det: [22, 22, 22], gap: 16, top: 16, below: 20, head: 46, hgap: 44, sep: 11, dmt: 3, lh: 1.28 },
];
type Step = (typeof STEPS)[number];
/** Text width of the now, next and later columns (grid 4.6fr 4fr 3.4fr of 1680px, 64px gutters). */
const COL_W = [580, 496, 476];

/** Lines a text needs at a font size in a width, at about half an em per character. */
function lines(value: string, width: number, size: number, em = 0.5): number {
  return Math.max(1, Math.ceil(value.length / Math.max(8, width / (size * em) - 2)));
}

const css = `
${STEPS.map((s) => `.t-roadmap.${s.c} { --l1: ${s.lbl[0]}px; --l2: ${s.lbl[1]}px; --l3: ${s.lbl[2]}px; --t1: ${s.ttl[0]}px; --t2: ${s.ttl[1]}px; --t3: ${s.ttl[2]}px; --d1: ${s.det[0]}px; --d3: ${s.det[2]}px; --gap: ${s.gap}px; --top: ${s.top}px; --below: ${s.below}px; --head: ${s.head}px; --hgap: ${s.hgap}px; --sep: ${s.sep}px; --dmt: ${s.dmt}px; --lh: ${s.lh}; }
.t-roadmap.has-head.${s.c} { --l1: ${s.lblH[0]}px; --l2: ${s.lblH[1]}px; --l3: ${s.lblH[2]}px; }`).join("\n")}
.t-roadmap { --node: 22px; --gut: 64px; }
.t-roadmap .t-head { padding-top: 6px; font-size: var(--head); line-height: 1.07; max-width: 1500px; margin: 0 0 var(--hgap); }
.t-roadmap .t-road { display: grid; grid-template-columns: 4.6fr 4fr 3.4fr; grid-template-rows: auto auto auto; }
.t-roadmap .t-hz { grid-row: 1 / -1; display: grid; grid-template-rows: subgrid; padding-right: var(--gut); }
.t-roadmap .t-hz.is-later { padding-right: 0; }
.t-roadmap .t-lbl { align-self: last baseline; margin: 0; padding-top: 0.16em; font-family: var(--dm-display-font); font-weight: 800; letter-spacing: -0.02em; line-height: 1; }
.t-roadmap .is-now .t-lbl { font-size: var(--l1); color: var(--dm-accent); }
.t-roadmap .is-next .t-lbl { font-size: var(--l2); color: var(--dm-ink); }
.t-roadmap .is-later .t-lbl { font-size: var(--l3); color: var(--dm-ink-3); font-weight: 700; }
.t-roadmap .t-axis { position: relative; height: var(--node); margin: var(--top) 0 var(--below); }
.t-roadmap .t-axis b {
  position: absolute; left: 0; right: calc(-1 * var(--gut)); top: 50%; height: 2px; margin-top: -1px;
  background: color-mix(in srgb, var(--dm-ink) 50%, transparent);
}
.t-roadmap .is-now .t-axis b { height: 6px; margin-top: -3px; background: var(--dm-accent); }
.t-roadmap .is-later .t-axis b {
  right: 0; height: 0; margin-top: -1.5px; background: none; border-top: 3px dashed color-mix(in srgb, var(--dm-ink) 50%, transparent);
  -webkit-mask-image: linear-gradient(90deg, #000 70%, transparent); mask-image: linear-gradient(90deg, #000 70%, transparent);
}
.t-roadmap .t-axis i {
  position: absolute; left: 0; top: 0; width: var(--node); height: var(--node); border-radius: 50%;
  background: var(--dm-bg); border: 3px solid color-mix(in srgb, var(--dm-ink) 70%, transparent);
}
.t-roadmap .is-now .t-axis i { background: var(--dm-accent); border-color: var(--dm-accent); }
.t-roadmap .is-later .t-axis i { border: 3px dashed var(--dm-ink-3); }
.t-roadmap .t-list { align-self: first baseline; list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--gap); }
.t-roadmap .t-list strong { display: block; font-weight: 700; line-height: 1.18; color: var(--dm-ink); text-wrap: pretty; }
.t-roadmap .t-list p { margin: var(--dmt) 0 0; font-size: var(--d1); line-height: var(--lh); color: var(--dm-ink-2); text-wrap: pretty; }
.t-roadmap .is-now strong { font-size: var(--t1); }
.t-roadmap .is-next strong { font-size: var(--t2); }
.t-roadmap .is-later strong { font-size: var(--t3); font-weight: 600; color: var(--dm-ink-2); }
.t-roadmap .is-later p { font-size: var(--d3); color: var(--dm-ink-3); }
.t-roadmap .is-later li + li {
  padding-top: var(--sep); margin-top: calc(var(--sep) - var(--gap));
  border-top: 2px dashed color-mix(in srgb, var(--dm-ink) 22%, transparent);
}
`;

const item = z.object({
  title: line(40, "The initiative in a few words."),
  detail: line(72, "One line on what it means or what it depends on.").optional(),
});

function horizon(label: string, what: string) {
  return z
    .object({
      label: line(14, `Column label, e.g. a quarter. Default '${label}'.`).default(label),
      items: z.array(item).min(1).max(4).describe(`One to four items ${what}.`),
    })
    .describe(`The '${label}' horizon.`);
}

type Horizon = { label: string; items: Array<{ title: string; detail?: string }> };

export default defineTemplate({
  id: "roadmap",
  kind: "slide",
  name: "Roadmap",
  category: "process",
  useWhen: "Now, next, later: what is being built, what follows, and what is still uncertain.",
  motion: ["entrance", "draw", "stagger", "steps"],
  notes:
    "One axis across three unequal columns (.t-road, grid 4.6fr 4fr 3.4fr), so certainty visibly falls from left to right; no cards. Now (.is-now) carries the only accent: label, 6px axis segment and filled node; Next is a solid hairline with a ring node; Later is dashed (axis, node and the separators between its items), fades out at the right edge and sets its text in --dm-ink-2/--dm-ink-3. Each horizon (.t-hz) is a subgrid column of label (.t-lbl), axis (.t-axis, decoration) and list (.t-list), so the labels share a baseline and so do the first titles, whatever their size. Sizes come in steps (.s-xl to .s-s set --l1..3, --t1..3, --d1, --gap and --head) chosen from item count and text length so nothing overflows; with a headline, .has-head sets the labels a size smaller so the headline reads first. Motion: the axis line of each horizon (.t-axis b) grows left to right (grow-x, its duration the column's share) so one line runs through all three, each node pops as the line reaches it, the label rises out of the axis (mask-up; keep its padding-top for accents such as Ä) and the items follow in a quick stagger (data-stagger on .t-list). With reveal \"click\" Now plays with the slide and Next and Later (data-step 1 and 2 on their .t-hz) replay that move on their click; to click in Now as well, give it data-step=\"1\" and the others 2 and 3.",
  fill: z.object({
    headline: richLine(90, "What the roadmap says, as a full sentence; mark the decisive words.").optional(),
    now: horizon("Now", "being built now, most important first"),
    next: horizon("Next", "planned to follow"),
    later: horizon("Later", "on the horizon, still uncertain"),
    reveal: reveal.describe('"click" shows Now first, then brings in Next and Later one per click/→; "auto" wipes all three in with the slide.'),
  }),
  example: {
    headline: "Booking and lab results come first, because <em>that is what patients call about</em>.",
    now: {
      items: [
        { title: "Online booking for all 14 clinics", detail: "Live in cardiology since October; the rest follow by March." },
        { title: "Lab results within 24 hours", detail: "Published once the physician signs, not at the next visit." },
      ],
    },
    next: {
      items: [
        { title: "Repeat prescriptions", detail: "Request a renewal without calling the practice." },
        { title: "Messages to the care team", detail: "Answered within two working days." },
      ],
    },
    later: {
      items: [
        { title: "Video consultations", detail: "Waits on the regional telehealth contract." },
        { title: "Access for family and carers" },
      ],
    },
    reveal: "auto",
  },
  variants: [
    {
      label: "fewest",
      fill: {
        now: { label: "Q1", items: [{ title: "Parallel review in the north district" }] },
        next: { label: "Q2", items: [{ title: "All districts on one routing rule" }] },
        later: { items: [{ title: "Permits filed and tracked online" }] },
      },
    },
    {
      label: "uneven",
      fill: {
        headline: "One release is certain, <em>four ideas are not</em> yet.",
        now: { label: "June", items: [{ title: "Self-service refunds", detail: "Customers refund within 30 days without calling support." }] },
        next: { label: "Autumn", items: [{ title: "Partial refunds" }, { title: "Refunds to a different card" }] },
        later: {
          label: "Maybe",
          items: [
            { title: "Store credit instead of a refund" },
            { title: "Refunds inside the mobile app" },
            { title: "Instant payout for loyal customers" },
            { title: "Refund reasons for the product team" },
          ],
        },
      },
    },
    {
      label: "most-and-longest",
      fill: {
        headline: "We close the offline gaps before building anything new, <em>because crews lose work</em>.",
        now: {
          label: "This quarter",
          items: [
            { title: "Offline sync that survives a dead phone", detail: "Every form saves locally after each field, not only when it is sent." },
            { title: "Photo uploads that resume after a drop", detail: "Today a dropped connection means taking every single photo again." },
            { title: "A warning when two crews edit one job", detail: "The second save shows both versions instead of overwriting the first." },
            { title: "Battery use under four percent an hour", detail: "Measured on the three phone models the crews carry most often today." },
          ],
        },
        next: {
          label: "Next quarter",
          items: [
            { title: "Checklists generated per turbine model", detail: "One checklist for each turbine type instead of one generic paper form." },
            { title: "Spare parts found by scanning the plate", detail: "Reads the serial number and opens the matching parts list right away." },
            { title: "Shift handover notes in the job record", detail: "The next crew sees what was done and what is still open on the site." },
            { title: "Site lead sign-off on the same device", detail: "Replaces the paper form that is scanned in at the depot every evening." },
          ],
        },
        later: {
          label: "Exploring",
          items: [
            { title: "Voice notes transcribed into reports", detail: "Depends on whether transcription copes with wind noise at the nacelle." },
            { title: "Fault prediction from vibration data", detail: "Needs two years of sensor history before any model is worth trusting." },
            { title: "Drone footage linked to blade checks", detail: "Only if the drone vendor opens its API to third parties next spring." },
            { title: "Crew scheduling across both regions", detail: "Waits for the merger of the two dispatch teams planned for next year." },
          ],
        },
        reveal: "click",
      },
    },
  ],
  title: (fill) =>
    fill.headline
      ? fill.headline.replace(/<[^>]+>/g, "")
      : [fill.now, fill.next, fill.later].map((h) => `${h.label}: ${h.items.map((i) => i.title).join(", ")}`).join(". "),
  render: (fill) => {
    const click = fill.reveal === "click";
    const cols = [fill.now, fill.next, fill.later];
    const total = cols.reduce((sum, h) => sum + h.items.length, 0);
    const headText = fill.headline?.replace(/<[^>]+>/g, "") ?? "";
    const fits = (s: Step) => {
      const lbl = headText ? s.lblH : s.lbl;
      const head = headText ? lines(headText, 1500, s.head) * s.head * 1.07 + s.hgap : 0;
      const heights = cols.map((h, i) => {
        // First baselines line up, so columns with smaller titles start a little lower.
        let sum = (s.ttl[0] - s.ttl[i]) * 1.2 + (h.items.length - 1) * (i === 2 ? 2 * s.sep + 2 : s.gap);
        for (const it of h.items) {
          sum += lines(it.title, COL_W[i], s.ttl[i], 0.5) * s.ttl[i] * 1.18;
          if (it.detail) sum += s.dmt + lines(it.detail, COL_W[i], s.det[i]) * s.det[i] * s.lh;
        }
        return sum;
      });
      return head + lbl[0] * 1.16 + s.top + 22 + s.below + Math.max(...heights) <= 770;
    };
    const first = total <= 4 ? 0 : 1;
    const size = STEPS.slice(first).find(fits) ?? STEPS[STEPS.length - 1];
    // The axis grows left to right through the three horizons at one speed (each segment's time follows
    // its column's share, 4.6 : 4 : 3.4); each node pops as the line reaches it, the label rises out of
    // the axis and the items follow in a quick stagger. With a headline the line sets off as it lands.
    const seg = [276, 240, 204];
    const t0 = headText ? 300 : 100;
    const reach = (i: number) => t0 + seg.slice(0, i).reduce((a, b) => a + b, 0);
    const column = (h: Horizon, key: "now" | "next" | "later", i: number) => {
      const items = h.items
        .map((it) => `<li><strong>${text(it.title)}</strong>${it.detail ? `<p>${text(it.detail)}</p>` : ""}</li>`)
        .join("");
      // With reveal "click" Next and Later are click steps: their pieces play from the click.
      const onClick = click && i > 0;
      const at = (ms: number, clickMs: number) => ` data-delay="${onClick ? clickMs : reach(i) + ms}ms"`;
      const motion = onClick ? ` data-anim="fade" data-duration="160ms"${step(fill.reveal, i)}` : "";
      return `<section class="t-hz is-${key}"${motion}><h3 class="t-lbl" data-anim="mask-up" data-duration="${onClick ? 560 : 640}ms"${at(30, 30)}>${text(
        h.label,
      )}</h3><div class="t-axis" aria-hidden="true"><b data-anim="grow-x" data-ease="linear" data-duration="${seg[i]}ms"${at(0, 0)}></b><i data-anim="pop" data-duration="460ms"${at(-20, 0)}></i></div><ul class="t-list" data-stagger="${onClick ? 45 : 60}ms" data-anim-children="fade-up" data-duration="${onClick ? 460 : 600}ms"${at(140, 110)}>${items}</ul></section>`;
    };
    return `${scopedStyle(css)}
<div class="${cls("content", "t-roadmap", size.c, headText && "has-head")}">
  ${fill.headline ? `<h2 class="h2 t-head" data-anim="mask-up" data-duration="800ms">${rich(fill.headline)}</h2>` : ""}
  <div class="fill t-road">
    ${column(fill.now, "now", 0)}
    ${column(fill.next, "next", 1)}
    ${column(fill.later, "later", 2)}
  </div>
</div>`;
  },
});
