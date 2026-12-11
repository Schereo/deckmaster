import { z } from "zod";
import { cls, counter, defineTemplate, line, num, reveal, rich, richLine, scopedStyle, text } from "../kit.js";

/*
 * The result of a vote. The headline and the motion's detail top left; the
 * verdict and the tally bottom left; the chamber (a hemicycle of seat dots)
 * on the right. Without groups, the tally and the chamber stand on one floor:
 * the baseline of the figures is the bottom edge of the seats. With groups,
 * the chamber moves up and the groups list under it.
 * The CSS is nested under .t-vote-result and written without optional
 * spaces, because it travels with every slide; extras only come along when
 * the fill needs them.
 */
const BASE = `
--hw:860px;--yes:var(--dm-accent);--no:var(--dm-ink);--abst:color-mix(in srgb,var(--dm-ink-3) 62%,transparent);--lab:40px;
& .t-grid{flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1fr) var(--hw);grid-template-rows:minmax(0,1fr) auto;column-gap:96px}
& .t-l,& .t-r{display:flex;flex-direction:column;min-width:0}
& .t-l{justify-content:space-between;gap:40px}
& .t-r{justify-content:flex-end}
& .t-head{font-size:60px;line-height:1.06;padding-top:.08em;max-width:780px}
&.is-long .t-head{font-size:50px;line-height:1.08}
& .t-detail{margin:26px 0 0;max-width:700px;font-size:26px;line-height:1.42;color:var(--dm-ink-2);text-wrap:pretty}
& .t-out{display:flex;align-items:center;gap:.26em;margin:0 0 24px;font:800 56px/1.2 var(--dm-display-font);letter-spacing:-.02em;color:var(--dm-ink)}
& .t-out.is-on{color:var(--yes)}
& .t-out svg{width:.8em;height:.8em;fill:none;stroke:currentColor;stroke-width:3.8;stroke-linecap:round;stroke-linejoin:round}
& .t-tally{display:grid;grid-template-columns:repeat(3,max-content)}
& .t-num{font:700 var(--fig)/1 var(--dm-display-font);letter-spacing:-.03em;font-variant-numeric:lining-nums tabular-nums;white-space:nowrap;text-box:trim-both cap alphabetic;color:var(--no)}
& .t-num.t-y{color:var(--yes);text-align:right}
& .t-num b{display:inline-block;line-height:.7;font-weight:inherit}
& .t-num b::before{content:attr(data-count-orig);display:block;height:0;overflow:hidden;visibility:hidden}
& .t-sep{font-weight:300;color:var(--dm-ink-3);padding:0 .14em}
& .t-lab,& .t-cap{height:var(--lab);display:flex;align-items:flex-end;gap:10px;font-size:24px;line-height:1;color:var(--dm-ink-2);white-space:nowrap}
& .t-lab+.t-lab{grid-column:3}
& .t-cap{justify-content:center;gap:36px}
& .t-cap span{display:flex;align-items:flex-end;gap:10px}
& .t-dot{width:16px;height:16px;margin-bottom:2px;border-radius:50%;background:var(--k)}
& .t-y{--k:var(--yes)}
& .t-n{--k:var(--no)}
& .t-a{--k:var(--abst)}
& .t-wrap{position:relative}
& svg.t-seats{display:block;width:100%;height:auto;overflow:visible}
& .t-seats path{fill:none;stroke:var(--k);stroke-linecap:round;stroke-width:var(--dot);transform-box:fill-box;transform-origin:center}
& .t-floor{grid-area:2/1/3/3;height:2px;margin-top:24px;background:var(--dm-line)}
& .t-source{position:absolute;left:0;bottom:0;margin:0;font-size:18px;letter-spacing:.02em;color:var(--dm-ink-3)}
`;

/** The majority mark: two ticks on one radius of the chamber and a label at the outer one. */
const MAJ = `
& .t-seats .t-m{stroke:var(--dm-ink-2);stroke-width:3;stroke-linecap:round}
& .t-tick{width:3px;height:22px;border-radius:2px;background:var(--dm-ink-2)}
& .t-maj{position:absolute;translate:calc(-50% + var(--c)*50%) calc(-100% - 10px);font-size:20px;font-weight:700;letter-spacing:.02em;line-height:1;color:var(--dm-ink-2);white-space:nowrap}
`;

/** Absent members: empty rings. */
const ABSENT = `
& .t-x{--k:var(--dm-ink-3)}
& .t-seats .t-x{stroke-width:3}
& .t-dot.t-x{background:none;box-shadow:inset 0 0 0 2.5px var(--k)}
`;

/** Click mode: the empty chamber shows before the seats fill. */
const EMPTY = `
& .t-e{--k:color-mix(in srgb,var(--dm-ink) 9%,transparent)}
`;

const GROUPS = `
&.has-groups{--hw:760px}
&.has-groups .t-r{justify-content:space-between}
& .t-hemi{width:var(--sw);margin:0 auto}
& .t-groups{list-style:none;margin:0;padding:26px 0 0;border-top:2px solid var(--dm-line);display:grid;grid-template-columns:fit-content(330px) minmax(0,1fr) max-content var(--a,);column-gap:24px;row-gap:12px}
& .t-groups li{grid-column:1/-1;display:grid;grid-template-columns:subgrid;align-items:center}
& .t-gn{font-size:22px;line-height:1.2;color:var(--dm-ink)}
& .t-gc{font:700 24px/1 var(--dm-display-font);font-variant-numeric:tabular-nums;text-align:right;color:var(--no);white-space:nowrap}
& .t-gc b{color:var(--yes)}
& .is-a{--a:max-content}
& .t-ga{font-size:24px;line-height:1;font-variant-numeric:tabular-nums;color:var(--dm-ink-3)}
& .t-ga::before,& .has-color .t-gn::before{content:"";display:inline-block;width:.5em;height:.5em;margin-right:.3em;border-radius:50%;background:var(--abst)}
& .t-bar{display:flex;gap:3px;height:16px;width:calc(var(--w)*100%)}
& .t-bar i{min-width:3px;border-radius:2px;background:var(--k)}
& .has-color .t-gn::before{background:var(--group)}
`;

/** Drops the optional spaces after `{ ; : ,` and before braces. */
function tight(source: string): string {
  return source.trim().replace(/([{;:,])[ ]+/g, "$1").replace(/[ ]+([{}])/g, "$1");
}

const W = 900;

type Kind = "y" | "a" | "x" | "n";
interface Seat {
  x: number;
  y: number;
  t: number;
  r: number;
}

/**
 * Seat positions in a hemicycle W units wide, on an even lattice: the number
 * of rows and the inner radius follow from the seat count so that the spacing
 * along every row equals the spacing between rows (row i holds about
 * pi * r_i / spacing + 1 seats). Up to 11 seats sit on a single arc. Sorted
 * from left to right by angle, so consecutive seats form wedges.
 */
function chamber(total: number, top: number) {
  let rows = 1;
  let inner = 1;
  if (total > 11) {
    // For k rows, the inner radius that makes the lattice even; keep the one closest to a classic 0.45 hollow.
    for (let k = 2, best = Infinity; k <= 9; k++) {
      const q = (2 * (total - k)) / (Math.PI * k * (k - 1));
      const r0 = (q - 1) / (q + 1);
      if (r0 >= 0.28 && Math.abs(r0 - 0.45) < best) [best, rows, inner] = [Math.abs(r0 - 0.45), k, r0];
    }
  }
  const radial = rows > 1 ? (1 - inner) / (rows - 1) : 1;
  const radii = Array.from({ length: rows }, (_, i) => inner + radial * i);
  const ideal = radii.map((r) => (rows > 1 ? (Math.PI * r) / radial + 1 : total));
  const sum = ideal.reduce((a, b) => a + b, 0);
  const exact = ideal.map((v) => (v * total) / sum);
  const counts = exact.map(Math.floor);
  const byRest = exact.map((v, i) => ({ i, rest: v - Math.floor(v) })).sort((a, b) => b.rest - a.rest);
  for (let k = 0, left = total - counts.reduce((a, b) => a + b, 0); left > 0; k++, left--) counts[byRest[k % rows].i]++;
  const arc = Math.min(...radii.map((r, i) => (counts[i] > 1 ? (Math.PI * r) / (counts[i] - 1) : 1)));
  // Dots fill about three quarters of the lattice step; small chambers get big seats, capped so they keep air.
  const dot = Math.min(rows === 1 ? 0.36 : 0.32, 0.74 * Math.min(radial, arc));
  const R = (W - 4) / (2 + dot);
  const d = dot * R;
  const cx = W / 2;
  const cy = top + d / 2 + R;
  const seats: Seat[] = [];
  // One dotted arc per row: a dash pattern of round dots, one seat apart, lands on the seats.
  // pathLength makes one seat step one unit, so the last dot lands on the arc's end however the browser measures arcs.
  const arcs = radii.map((r, i) => {
    if (counts[i] < 2) return "";
    const rr = Math.round(r * R);
    return `<path d="M${Math.round(cx) - rr} ${Math.round(cy)}a${rr} ${rr} 0 0 1 ${2 * rr} 0" pathLength="${counts[i] - 1}" stroke-dasharray="0 .998"/>`;
  });
  radii.forEach((r, i) => {
    for (let k = 0; k < counts[i]; k++) {
      const t = counts[i] > 1 ? Math.PI * (1 - k / (counts[i] - 1)) : Math.PI / 2;
      seats.push({ x: cx + r * R * Math.cos(t), y: cy - r * R * Math.sin(t), t, r });
    }
  });
  seats.sort((a, b) => b.t - a.t || a.r - b.r);
  return { seats, arcs, d, R, cx, cy, inner, H: Math.ceil(cy + d / 2 + 2) };
}

const plain = (s: string) => s.replace(/<[^>]+>/g, "");
const ri = (v: number) => String(Math.round(v));

const group = z.object({
  name: line(28, "Name of the group: a party, a faction, a department."),
  yes: z.number().int().min(0).max(150).describe("Yes votes from this group."),
  no: z.number().int().min(0).max(150).describe("No votes from this group."),
  abstain: z.number().int().min(0).max(150).optional().describe("Abstentions from this group."),
});

const fill = z
  .object({
    headline: richLine(130, "What was voted on: the motion's title or a short claim; mark the decisive words. Up to 90 characters of text.").refine(
      (v) => plain(v).length <= 90,
      "Keep the headline to 90 characters of text.",
    ),
    outcome: line(24, 'The verdict in one to three words: "Passed", "Rejected", "Adopted as amended". Leave out for Passed or Rejected from the numbers.').optional(),
    carried: z
      .boolean()
      .optional()
      .describe("Whether the motion carried (check mark, accent) or failed (cross). Leave out to derive it: yes reaches the majority or, without one, yes exceeds no."),
    yes: z.number().int().min(0).max(150).describe("Yes votes."),
    no: z.number().int().min(0).max(150).describe("No votes."),
    abstain: z.number().int().min(0).max(150).optional().describe("Abstentions."),
    absent: z.number().int().min(0).max(150).optional().describe("Members absent or not voting; drawn as empty seats."),
    majority: z.number().int().min(1).max(150).optional().describe("Votes needed to pass, marked on the hemicycle, e.g. 26 of 51 seats."),
    detail: line(150, "One sentence on what the motion does, with the figure that matters.").optional(),
    groups: z
      .array(group)
      .min(1)
      .max(8)
      .optional()
      .describe("How each group voted, largest first. Their yes, no and abstain votes must not add up to more than the totals."),
    date: line(48, 'The body and the date, e.g. "City council, 12 March 2026".').optional(),
    source: line(90, "Where the result is recorded, e.g. the minutes.").optional(),
    reveal: reveal.describe('"click": the headline and the empty chamber first, then one click each for the tally, the seats and the groups.'),
  })
  .superRefine((f, ctx) => {
    const seats = f.yes + f.no + (f.abstain ?? 0) + (f.absent ?? 0);
    if (seats < 5 || seats > 150) {
      ctx.addIssue({ code: "custom", path: ["yes"], message: `yes + no + abstain + absent are the seats (now ${seats}); they must add up to 5 to 150.` });
    }
    if (f.majority !== undefined && f.majority > seats) {
      ctx.addIssue({ code: "custom", path: ["majority"], message: `The majority (${f.majority}) is more than the ${seats} seats.` });
    }
    if (!f.groups) return;
    for (const key of ["yes", "no", "abstain"] as const) {
      const sum = f.groups.reduce((a, g) => a + (g[key] ?? 0), 0);
      const total = f[key] ?? 0;
      if (sum > total) {
        ctx.addIssue({ code: "custom", path: ["groups"], message: `The groups add up to ${sum} ${key} votes, more than the ${total} in ${key}.` });
      }
    }
    f.groups.forEach((g, i) => {
      if (g.yes + g.no + (g.abstain ?? 0) === 0) ctx.addIssue({ code: "custom", path: ["groups", i], message: "A group needs at least one vote." });
    });
  });

type Fill = z.output<typeof fill>;

function verdict(f: Fill) {
  const carried = f.carried ?? (f.majority !== undefined ? f.yes >= f.majority : f.yes > f.no);
  return { carried, word: f.outcome ?? (carried ? "Passed" : "Rejected") };
}

const CHECK = "M4 12.6l5.2 5.2L20.4 6.4";
const CROSS = "M6 6l12 12M18 6L6 18";

export default defineTemplate({
  id: "vote-result",
  kind: "slide",
  name: "Vote result",
  category: "numbers",
  useWhen: "The result of a vote in a council, parliament or board: verdict, tally, seats and how each group voted.",
  motion: ["counter", "entrance", "stagger", "draw", "steps"],
  notes:
    'Re-render to change any number: rows, seat size and the majority mark are computed from the counts, and each wedge of seats is one path in svg.t-seats (class t-y, t-a, t-x for absent rings, t-n) with its own data-delay for the left-to-right sweep. Colors are variables on .t-vote-result: --yes (accent), --no (ink), --abst (muted ink); the figures are .t-num (size inline as --fig), the verdict .t-out turns accent with class is-on when the motion carried. Without groups the tally and the chamber (column width --hw) stand on one floor rule; with groups the chamber shrinks to --sw and the .t-groups table sits under it, each bar scaled to the largest group. Group colors stay neutral on purpose: for a party swatch add class has-color and style="--group: …" to an li, using accent tints or grays (the design lint flags more than two hue families). With reveal "click" the empty chamber and the majority show first, then one click each for tally and verdict, seats, groups; keep that order.',
  fill,
  example: {
    headline: "<em>Year-round</em> ferry service to Nordholm from April 2027",
    yes: 31,
    no: 18,
    abstain: 2,
    majority: 26,
    detail: "Two crossings a day from November to March, funded with €2.1M a year from the transport budget.",
    date: "City council, 12 March 2026",
    source: "Minutes, item 7.2",
    reveal: "auto",
  },
  variants: [
    {
      label: "fewest",
      fill: { headline: "Library opens on Sundays", yes: 6, no: 3 },
    },
    {
      label: "groups-click",
      fill: {
        headline: "<em>Year-round</em> ferry service to Nordholm from April 2027",
        yes: 31,
        no: 18,
        abstain: 2,
        majority: 26,
        detail: "Two crossings a day from November to March, funded with €2.1M a year from the transport budget.",
        groups: [
          { name: "Civic Alliance", yes: 14, no: 0 },
          { name: "Harbour List", yes: 11, no: 0, abstain: 1 },
          { name: "Town and Country", yes: 2, no: 9 },
          { name: "Free Voters", yes: 1, no: 7 },
          { name: "Independents", yes: 3, no: 2, abstain: 1 },
        ],
        date: "City council, 12 March 2026",
        source: "Minutes, item 7.2",
        reveal: "click",
      },
    },
    {
      label: "most-and-longest",
      fill: {
        headline: "Regional housing plan: <em>4,800 permits</em> by 2030 and a social rent quota in every new district",
        outcome: "Adopted as amended",
        yes: 84,
        no: 41,
        abstain: 13,
        absent: 12,
        majority: 76,
        detail: "The amendment lowers the social rent quota from 30 to 25 percent and adds a review of the quota after three years.",
        groups: [
          { name: "Regional Democratic Alliance", yes: 31, no: 2, abstain: 3 },
          { name: "Citizens for the Valley", yes: 22, no: 4, abstain: 2 },
          { name: "Labour and Social Union", yes: 18, no: 6 },
          { name: "Independent Farmers League", yes: 2, no: 15, abstain: 4 },
          { name: "Green Coast Party", yes: 6, no: 3, abstain: 1 },
          { name: "Free Market Coalition", yes: 1, no: 9, abstain: 2 },
          { name: "Independents", yes: 3, no: 1, abstain: 1 },
          { name: "Non-attached members", yes: 1, no: 1 },
        ],
        date: "Regional assembly, plenary of 27 November 2026",
        source: "Official record of votes, roll call 2026/318, published 28 November",
        reveal: "click",
      },
    },
    {
      label: "rejected",
      fill: {
        headline: "Close the Elm Street primary school and merge it into Riverside",
        yes: 19,
        no: 22,
        abstain: 1,
        absent: 3,
        majority: 23,
        date: "School board, 4 June 2026",
        source: "Board minutes, decision 2026/41",
      },
    },
  ],
  title: (f) => {
    const v = verdict(f);
    return `${v.word} ${f.yes} to ${f.no}: ${plain(f.headline)}`;
  },
  render: (f) => {
    const click = f.reveal === "click";
    const v = verdict(f);
    const abstain = f.abstain ?? 0;
    const absent = f.absent ?? 0;
    const total = f.yes + f.no + abstain + absent;
    const groups = f.groups ?? [];
    const hasMaj = f.majority !== undefined;
    // Timing: a delay in the entrance, or a click step plus a short delay after it.
    const at = (ms: number, stepNo: number) => `${click ? ` data-step="${stepNo}"` : ""}${ms > 0 ? ` data-delay="${ms}ms"` : ""}`;
    const T = click ? { tally: 0, out: 620, seats: 0, groups: 0 } : { tally: 150, out: 960, seats: 350, groups: 850 };

    // The chamber. Seats left to right: yes, abstain, absent, no; they pop in wedges, sweeping left to right.
    // The majority mark: the radius between the last seat yes needs and the next one. Near the top two
    // ticks and a label at its tip mark the chamber (headroom above it: more with groups, where the chamber is drawn smaller); close to
    // the floor they would run along the seats and off the slide, so the label joins the caption.
    const flat = chamber(total, 4);
    const m = Math.min(f.majority ?? 0, total);
    const angle = !m ? 0 : m >= total ? 0 : (flat.seats[m - 1].t + flat.seats[m].t) / 2;
    const majTip = hasMaj && Math.abs(Math.cos(angle)) <= 0.6;
    const ch = majTip ? chamber(total, groups.length ? 110 : 86) : flat;
    const kindAt = (i: number): Kind => (i < f.yes ? "y" : i < f.yes + abstain ? "a" : i < f.yes + abstain + absent ? "x" : "n");
    const ringR = ch.d / 2 - 2;
    const dot = (s: Seat) => `M${ri(s.x)} ${ri(s.y)}h0`;
    const rr = ri(ringR);
    // A ring: one arc from the top of the seat almost all the way round; the round cap closes the hair of a gap.
    const ring = (s: Seat) => `M${ri(s.x)} ${ri(s.y - ringR)}a${rr} ${rr} 0 1 0 .1 0`;
    const size = Math.max(1, Math.ceil(total / 15));
    const sweep = 600;
    let chunks = "";
    for (let i = 0; i < total; ) {
      // A run of one kind, cut into wedges of about `size` seats.
      const k = kindAt(i);
      let end = i;
      while (end < total && kindAt(end) === k) end++;
      const n = Math.ceil((end - i) / size);
      for (let c = 0; c < n; c++) {
        const from = i + Math.round(((end - i) * c) / n);
        const to = i + Math.round(((end - i) * (c + 1)) / n);
        const d = ch.seats.slice(from, to).map(k === "x" ? ring : dot).join("");
        chunks += `<path class="t-${k}" d="${d}" data-anim="pop"${at(T.seats + Math.round((sweep * from) / total), 2)}/>`;
      }
      i = end;
    }
    const empty = click ? `<g class="t-e">${ch.arcs.join("")}</g>` : "";

    let majLine = "";
    let majLabel = hasMaj ? `<span><i class="t-tick"></i>Majority ${f.majority}</span>` : "";
    if (majTip) {
      const p = (r: number) => [ch.cx + r * Math.cos(angle), ch.cy - r * Math.sin(angle)];
      // Two ticks on that radius, inside the hollow and outside the outer row, so no seat is crossed.
      const rIn = ch.inner * ch.R - ch.d / 2 - 10;
      const rOut = ch.R + ch.d / 2 + 10;
      const pt = (r: number) => p(r).map(ri).join(" ");
      const [x2, y2] = p(rOut + 34);
      majLine = `<path class="t-m" d="M${pt(rIn)}L${pt(rIn - 34)}M${pt(rOut)}L${pt(rOut + 34)}" data-anim="draw" data-delay="${click ? 150 : 250}ms"/>`;
      majLabel = `<span class="t-maj" style="left:${num((x2 / W) * 100, 0, 100, 1)}%;top:${num((y2 / ch.H) * 100, 0, 100, 1)}%;--c:${num(Math.cos(angle), -1, 1, 2)}" data-anim="fade" data-delay="${click ? 400 : 450}ms">Majority ${f.majority}</span>`;
    }
    const aria = `${f.yes} yes, ${f.no} no${abstain ? `, ${abstain} abstained` : ""}${absent ? `, ${absent} absent` : ""}, ${total} seats`;
    const svg = `<svg class="t-seats" viewBox="0 0 ${W} ${ch.H}" style="--dot:${num(ch.d, 4, 200, 1)}px" role="img" aria-label="${aria}">${empty}${majLine}${chunks}</svg>`;
    // With groups the chamber takes the height the list leaves (rows of about 26 px, 12 px apart).
    const foot = [f.date ? text(f.date) : "", f.source ? `Source: ${text(f.source)}` : ""].filter(Boolean).join(" · ");
    const listH = 26 + groups.length * 38;
    const sw = Math.round(Math.min(760, (((foot ? 716 : 780) - 40 - listH - 40) * W) / ch.H));

    // The tally: the figures fit the left column (widest digits of the three theme fonts).
    const digits = String(f.yes).length + String(f.no).length;
    const leftW = 1680 - (groups.length ? 760 : 860) - 96;
    const fig = Math.min(groups.length ? 210 : 280, Math.floor(leftW / (digits * 0.62 + 0.62)));
    const cy = counter(f.yes);
    // Auto: each figure counts while its own seats fill. Click: both count with the tally's click.
    // Auto: each counter starts with its own seats. The runtime eases counts out steeply (90 % at a third of the
    // duration), so three times the seats' run keeps the figure level with the sweep instead of racing ahead.
    const count = (from: number, n: number) =>
      ` data-delay="${click ? 0 : T.seats + Math.round((sweep * from) / total)}ms" data-duration="${click ? 900 : Math.round(Math.min(1150, Math.max(600, (3 * sweep * n) / total)))}ms"`;
    const cn = counter(f.no);
    const tally = `<div class="t-res">
<p class="${cls("t-out", v.carried && "is-on")}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${v.carried ? CHECK : CROSS}" data-anim="draw"${at(T.out + 100, 1)} data-duration="480ms"/></svg><span data-anim="mask-up"${at(T.out, 1)} data-duration="700ms">${text(v.word)}</span></p>
<div class="t-tally" style="--fig:${num(fig, 100, 280, 0)}px" data-anim="zoom-in"${at(T.tally, 1)} data-duration="900ms"><span class="t-num t-y"><b${cy.attrs}${count(0, f.yes)}>${cy.text}</b></span><span class="t-num t-sep">:</span><span class="t-num"><b${cn.attrs}${count(f.yes + abstain + absent, f.no)}>${cn.text}</b></span>
<span class="t-lab"><i class="t-dot t-y"></i>Yes</span><span class="t-lab"><i class="t-dot t-n"></i>No</span></div>
</div>`;

    const cap = `<div class="t-cap" data-anim="fade"${at(T.seats + 450, 2)}>${abstain ? `<span><i class="t-dot t-a"></i>${abstain} abstained</span>` : ""}${absent ? `<span><i class="t-dot t-x"></i>${absent} absent</span>` : ""}${majTip ? "" : majLabel}</div>`;

    let list = "";
    if (groups.length) {
      const max = Math.max(...groups.map((g) => g.yes + g.no + (g.abstain ?? 0)));
      const seg = (n: number, k: string) => (n ? `<i class="t-${k}" style="flex:${n}"></i>` : "");
      const items = groups
        .map((g) => {
          const gt = g.yes + g.no + (g.abstain ?? 0);
          return `<li${click ? ` data-step="3"` : ""}><span class="t-gn">${text(g.name)}</span><span class="t-bar" style="--w:${num(gt / max, 0, 1, 2)}">${seg(g.yes, "y")}${seg(g.abstain ?? 0, "a")}${seg(g.no, "n")}</span><span class="t-gc"><b>${g.yes}</b> : ${g.no}</span>${g.abstain ? `<span class="t-ga">${g.abstain}</span>` : ""}</li>`;
        })
        .join("");
      list = `<ol class="${cls("t-groups", groups.some((g) => g.abstain) && "is-a")}" data-stagger="45ms" data-anim-children="clip-reveal" data-duration="560ms" data-delay="${T.groups}ms">${items}</ol>`;
    }

    const css = tight(`.t-vote-result{${BASE}${hasMaj ? MAJ : ""}${absent ? ABSENT : ""}${click ? EMPTY : ""}${groups.length ? GROUPS : ""}}`);
    return `${scopedStyle(css)}
<div class="${cls("content", "t-vote-result", groups.length > 0 && "has-groups", plain(f.headline).length > 56 && "is-long")}">
<div class="t-grid"${foot ? ` style="margin-bottom:64px"` : ""}>
<div class="t-l">
<div><h2 class="h2 t-head" data-anim="fade-up">${rich(f.headline)}</h2>${f.detail ? `<p class="t-detail" data-anim="fade-up" data-delay="120ms">${text(f.detail)}</p>` : ""}</div>
${tally}
</div>
<div class="t-r"><div class="t-hemi"${groups.length ? ` style="--sw:${sw}px"` : ""}><div class="t-wrap">${svg}${majTip ? majLabel : ""}</div>${cap}</div>${list}</div>
${groups.length ? "" : `<i class="t-floor" aria-hidden="true" data-anim="grow-x" data-duration="1100ms"></i>`}
</div>
${foot ? `<p class="t-source" data-anim="fade" data-delay="${click ? 300 : 900}ms">${foot}</p>` : ""}
</div>`;
  },
});
