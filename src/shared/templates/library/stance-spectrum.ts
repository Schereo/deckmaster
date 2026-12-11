import { z } from "zod";
import { cls, defineTemplate, line, num, rich, richLine, scopedStyle, text } from "../kit.js";

/*
 * Who stands where on a contested question. A horizontal axis between two
 * poles; every actor is a marker at its position (0 to 100) with a label
 * (name and note) above or below the axis, joined by a leader line. Labels
 * alternate sides in position order and are packed per side so they never
 * overlap: neighbours that would collide move apart as a group, centered on
 * their markers. Each leader lands on its label's text, straight above or
 * below the marker where it can and slanting only as far as it must. All
 * geometry is computed here in px of the 1680px safe zone, so nothing needs measuring.
 */
const W = 1680;
/** Gap between a pole label and the axis. */
const POLE_GAP = 32;
/** Height of the axis row; gap between labels on one side. */
const ROW = 56;
const GAP = 36;
/** Safe zone height (780px), less a little air. */
const BUDGET = 770;
/** Marker radius: plain, highlighted; larger when no actor has a note (the CSS uses the same values). */
const R = 15;
const R_KEY = 20;
const R_BARE = 18;
const R_BARE_KEY = 23;
/** How much the spotlit label grows; it stays inside the gap to its neighbours. */
const FOCUS_SCALE = 1.08;

const css = `
.t-stance-spectrum {
--nm: 26px; --nt: 22px; --tick: color-mix(in srgb, var(--dm-ink-3) 80%, transparent);
&.is-roomy { --nm: 30px; --nt: 24px; }
&.is-bare { --nm: 38px; }
&.is-bare:not(.is-roomy) { --nm: 32px; }
&.is-bare .t-pole { font-size: 30px; }
&.is-bare .t-m { --r: ${R_BARE}px; }
&.is-bare .t-m:is(.is-key, .dm-focus) { --r: ${R_BARE_KEY}px; }
& .t-head { padding-top: 4px; max-width: 1440px; }
& .t-head.is-long { font-size: 48px; }
& .t-q { margin: 18px 0 0; max-width: 1320px; font-size: 28px; line-height: 1.4; color: var(--dm-ink-2); text-wrap: balance; }
& .t-spec { margin: auto 0; padding-top: 28px; }
&.has-source .t-spec { padding-bottom: 60px; }
& .t-row { display: grid; }
& .t-l { grid-area: 1/1; width: var(--w); text-align: center; transform-origin: var(--ox, 50%) 100%; transition: scale 0.6s cubic-bezier(0.16, 1, 0.3, 1); }
& .is-up > .t-l { align-self: end; }
& .is-down > .t-l { align-self: start; transform-origin: var(--ox, 50%) 0; }
& .t-l.dm-focus { scale: ${FOCUS_SCALE}; }
& .t-l :is(b, span) { display: block; text-wrap: balance; transition: color 0.45s; }
& .t-l b { font-size: var(--nm); line-height: 1.2; font-weight: 800; color: var(--dm-ink); }
& .t-l span { margin-top: 6px; font-size: var(--nt); line-height: 1.36; color: var(--dm-ink-2); }
& .t-l:is(.is-key, .dm-focus) b { color: var(--dm-accent); }
& .t-l.dm-focus span { color: var(--dm-ink); }
& .t-stems { display: block; width: 100%; height: var(--stem); overflow: visible; }
& .t-stems line { --dm-anim-duration: 420ms; stroke: var(--tick); stroke-width: 2; }
& .t-stems :is(.is-key, .dm-focus) { stroke: var(--dm-accent); stroke-width: 3; }
& .t-axis { display: flex; align-items: center; height: ${ROW}px; }
& .t-pole { flex: none; width: var(--pole); margin: 0; font-size: 28px; line-height: 1.18; font-weight: 700; color: var(--dm-ink-2); text-wrap: balance; }
& .t-pole:first-child { text-align: right; }
&.is-one .t-pole { white-space: nowrap; }
& .t-track { position: relative; flex: 1; align-self: stretch; margin: 0 ${POLE_GAP}px; }
& .t-track::before, & .t-line::before, & .t-line::after { content: ""; position: absolute; width: 4px; background: var(--tick); }
& .t-track::before { left: 50%; top: ${ROW / 2 - 12}px; height: 24px; margin-left: -2px; }
& .t-line { position: absolute; left: 0; right: 0; top: ${ROW / 2 - 3}px; height: 6px; background: color-mix(in srgb, var(--dm-ink-3) 50%, transparent); }
& .t-line::before, & .t-line::after { top: -14px; height: 34px; }
& .t-line::before { left: 0; }
& .t-line::after { right: 0; }
& .t-line[data-anim] { --dm-anim-duration: 900ms; transform-origin: 50% 50%; }
& .t-m {
--r: ${R}px; --dm-anim-duration: 640ms; position: absolute; top: calc(${ROW / 2}px - var(--r)); width: calc(2*var(--r)); height: calc(2*var(--r)); margin-left: calc(-1*var(--r));
border-radius: 50%; background: var(--dm-ink-2); box-shadow: 0 0 0 5px var(--dm-bg);
transition: 0.5s;
}
& .t-m:is(.is-key, .dm-focus) { background: var(--dm-accent); box-shadow: 0 0 0 5px var(--dm-bg), 0 0 0 13px color-mix(in srgb, var(--dm-accent) 28%, transparent); }
& .t-m.is-key, & .t-m.dm-focus { --r: ${R_KEY}px; }
& .t-m.is-key.dm-focus { --r: ${R_KEY + 3}px; }
& .t-source { position: absolute; left: 0; bottom: 0; margin: 0; font-size: 18px; letter-spacing: 0.02em; color: var(--dm-ink-3); }
}
`;

const actor = z.object({
  name: line(32, "Who: a party, council group, stakeholder, option or vendor. A few words."),
  position: z.number().finite().min(0).max(100).describe("Where they stand: 0 is the left pole, 100 the right pole, 50 undecided or in between."),
  note: line(110, "Their position in one short sentence, ideally with a fact (a vote, a figure, a condition).").optional(),
  highlight: z.boolean().optional().describe("Mark this one actor in the accent (the one the story is about). At most one."),
});

type Actor = z.output<typeof actor>;
type Placed = { a: Actor; i: number; x: number; up: boolean; left: number };

/** Lines a text needs at a generous glyph width of `em` × size in a column of `width` px. */
const lines = (chars: number, size: number, width: number, em: number) =>
  Math.max(1, Math.ceil((chars * em * size) / (width * 0.92)));

/**
 * Lays out the labels of one side: each wants to sit centered over its
 * marker; neighbours that would overlap merge into a block centered on the
 * mean of their markers, clamped to the safe zone, until nothing overlaps.
 */
function pack(xs: number[], w: number): number[] {
  type Block = { n: number; sum: number };
  const span = (b: Block) => b.n * w + (b.n - 1) * GAP;
  const left = (b: Block) => Math.min(W - span(b), Math.max(0, b.sum / b.n - span(b) / 2));
  const blocks: Block[] = [];
  for (const x of xs) {
    blocks.push({ n: 1, sum: x });
    while (blocks.length > 1) {
      const b = blocks[blocks.length - 1];
      const a = blocks[blocks.length - 2];
      if (left(a) + span(a) + GAP <= left(b) + 0.5) break;
      blocks.splice(-2, 2, { n: a.n + b.n, sum: a.sum + b.sum });
    }
  }
  return blocks.flatMap((b) => Array.from({ length: b.n }, (_, k) => left(b) + k * (w + GAP)));
}

/** Label width for a side with `n` labels: room for a note when there is one, never wider than the side allows. */
const labelWidth = (n: number, notes: boolean) => Math.min(notes ? 400 : 300, Math.floor((W - (n - 1) * GAP) / Math.max(1, n)));

/** Sides alternate in position order; of the two ways to start, take the one that moves labels least. */
function place(actors: Actor[], ax0: number): { placed: Placed[]; wUp: number; wDown: number } {
  const sorted = actors
    .map((a, i) => ({ a, i, x: ax0 + (a.position / 100) * (W - 2 * ax0) }))
    .sort((p, q) => p.x - q.x || p.i - q.i);
  const notes = actors.some((a) => a.note);
  let best: { placed: Placed[]; wUp: number; wDown: number; cost: number } | undefined;
  for (const start of [0, 1]) {
    const up = sorted.filter((_, k) => k % 2 === start);
    const down = sorted.filter((_, k) => k % 2 !== start);
    const wUp = labelWidth(up.length, notes);
    const wDown = labelWidth(down.length, notes);
    const lu = pack(up.map((p) => p.x), wUp);
    const ld = pack(down.map((p) => p.x), wDown);
    const placed = [...up.map((p, k) => ({ ...p, up: true, left: lu[k] })), ...down.map((p, k) => ({ ...p, up: false, left: ld[k] }))];
    // Least total shift of labels from their markers; on a tie the highlighted actor goes above the axis.
    const cost =
      placed.reduce((s, p) => s + Math.abs(p.left + (p.up ? wUp : wDown) / 2 - p.x), 0) + (placed.some((p) => p.a.highlight && !p.up) ? 0.1 : 0);
    if (!best || cost < best.cost) best = { placed, wUp, wDown, cost };
  }
  return best!;
}

const plain = (s: string) => s.replace(/<[^>]+>/g, "");

export default defineTemplate({
  id: "stance-spectrum",
  kind: "slide",
  name: "Stance spectrum",
  category: "comparison",
  useWhen: "Who stands where on a contested question: parties, stakeholders or options placed between two poles.",
  motion: ["entrance", "draw", "spotlight"],
  notes:
    "The axis (.t-track, .t-line with end caps, a center tick) runs between the pole labels (.t-pole, both --pole wide: one line when short, else 220px); markers (.t-m, radius --r) sit at left: <position>% on it. Labels (.t-l: name in b, note in span) live in two rows (.t-row.is-up, .is-down) stacked in one grid cell, shifted by margin-left (--w is the label width, --ox the point where its leader lands); labels and leader lines (svg.t-stems, height --stem) are computed in px of the 1680px safe zone, so after moving a marker by hand move its label and the line's x1/x2 with it. One actor can be .is-key (accent marker with a halo, accent name); up to three labels per side use the larger .is-roomy type, and with no notes at all the bolder .is-bare sizes apply. With reveal \"click\" each actor with a note gets data-focus in the order given: its marker grows, its leader and name turn accent, its label grows 8 percent from --ox and everything else dims; static views show every note.",
  fill: z.object({
    headline: richLine(120, "What the spectrum shows, as a full sentence; up to 100 characters of text. Mark the decisive words.").refine(
      (v) => plain(v).length <= 100,
      "Keep the headline to 100 characters of text.",
    ),
    question: line(110, "The contested question itself, e.g. 'Close Hafenstraße to through traffic?'").optional(),
    left: line(36, "The left pole: one end of the question, e.g. 'Close the street to cars'."),
    right: line(36, "The right pole: the other end, e.g. 'Keep two lanes'."),
    actors: z
      .array(actor)
      .min(2)
      .max(8)
      .refine((list) => list.filter((a) => a.highlight).length <= 1, "Highlight at most one actor.")
      .describe('Two to eight actors. With reveal "click" the spotlight walks through those with a note in this order.'),
    source: line(120, "Where the positions come from: votes, statements, a survey.").optional(),
    reveal: z
      .enum(["auto", "click"])
      .default("auto")
      .describe('"click": everything stays on screen and each click puts one actor (with a note) in the spotlight; "auto": no steps.'),
  }),
  example: {
    headline: "The planning department's <em>trial closure</em> sits between residents and retailers.",
    question: "Should Hafenstraße close to through traffic between the station and the harbour?",
    left: "Close the street to cars",
    right: "Keep two lanes",
    actors: [
      { name: "Residents' initiative", position: 6, note: "Car-free by 2028, deliveries before 10 am." },
      { name: "Cycling club", position: 19, note: "Close it, with a protected two-way bike lane." },
      { name: "Planning department", position: 38, note: "A 12-month trial closure, then a council vote.", highlight: true },
      { name: "Transit authority", position: 57, note: "Open to buses only, to keep line 3 on time." },
      { name: "Retailers' association", position: 77, note: "Fears 20 percent less footfall in its shops." },
      { name: "Taxi association", position: 92, note: "Keep both lanes and add a rank at the station." },
    ],
    source: "Statements to the transport committee, 14 May 2026; retailers' survey of 212 shops",
    reveal: "click",
  },
  variants: [
    {
      label: "fewest",
      fill: {
        headline: "The team is split on building the auth service <em>ourselves</em>.",
        left: "Build in-house",
        right: "Buy a product",
        actors: [
          { name: "Platform team", position: 22 },
          { name: "Security", position: 71 },
        ],
      },
    },
    {
      label: "most-and-longest",
      fill: {
        headline: "Everyone in the finance committee wants the second school building; they split on <em>how to pay</em> for it.",
        question: "Should the city fund the second school building from its reserves, or with a new loan over 25 years?",
        left: "Pay from the reserves, no new debt",
        right: "Borrow over 25 years, keep reserves",
        actors: [
          { name: "Taxpayers' association", position: 4, note: "Use the reserves and avoid 9 million euros of interest over the life of the loan." },
          { name: "Youth council", position: 14, note: "Reserves now, so the loan does not weigh on the next generation for 25 years." },
          { name: "School board, majority", position: 35, note: "Reserves for the building, a small loan only for the sports hall and the playground." },
          { name: "Parents' council", position: 48, note: "No view on the money; wants building to start in 2027, as the old school fails fire code." },
          { name: "Finance department", position: 55, note: "Either works; the loan keeps the city able to act if tax income drops again.", highlight: true },
          { name: "School board, minority", position: 64, note: "Keep the reserves for the pool renovation and borrow while interest is below 3 percent." },
          { name: "Regional chamber of commerce", position: 82, note: "Borrow the full amount; the reserves are needed for the flood defences in 2027." },
          { name: "Construction trade guild", position: 94, note: "A loan, with the work split into four lots so that local firms can bid." },
        ],
        source: "Statements in the finance committee, 3 June 2026, and the finance department's report on both options",
        reveal: "click",
      },
    },
    {
      label: "cluster",
      fill: {
        headline: "Three of four vendors sit <em>close together</em>; only one ships its own runtime.",
        left: "Fully managed",
        right: "Self-hosted",
        actors: [
          { name: "Vendor A", position: 40, note: "Managed control plane, runs in our cloud account." },
          { name: "Vendor B", position: 46, note: "Managed, with an on-premises add-on for 40,000 euros a year." },
          { name: "Vendor C", position: 51, note: "Open core; support contract required for production." },
          { name: "Vendor D", position: 95, note: "Ships its own runtime; we patch and operate it." },
        ],
        source: "Vendor evaluation, platform team, March 2026",
      },
    },
  ],
  title: (fill) => plain(fill.headline),
  render: (fill) => {
    const click = fill.reveal === "click";
    const bare = !fill.actors.some((a) => a.note);
    // Pole labels share one width, so the axis stays centered: short poles sit on one line, long ones wrap in 220px.
    const poleSize = bare ? 30 : 28;
    const oneLine = Math.ceil(Math.max(fill.left.length, fill.right.length) * 0.62 * poleSize);
    const pole = oneLine <= 250 ? Math.max(110, oneLine) : 220;
    const { placed, wUp, wDown } = place(fill.actors, pole + POLE_GAP);
    const up = placed.filter((p) => p.up);
    const down = placed.filter((p) => !p.up);
    const roomy = Math.max(up.length, down.length) <= 3;
    const [nm, nt] = bare ? [roomy ? 38 : 32, 0] : roomy ? [30, 24] : [26, 22];
    const longHead = plain(fill.headline).length > 84;

    // Leader length: what the safe zone leaves after the text, between 40 and 96px.
    const labelH = (side: Placed[], w: number) =>
      Math.max(0, ...side.map((p) => lines(p.a.name.length, nm, w, 0.56) * nm * 1.2 + (p.a.note ? 6 + lines(p.a.note.length, nt, w, 0.5) * nt * 1.36 : 0)));
    const head = longHead ? 48 : 56;
    const fixed =
      4 + lines(plain(fill.headline).length, head, 1440, 0.52) * head * 1.1 + (fill.question ? 18 + lines(fill.question.length, 28, 1320, 0.5) * 39 : 0) + 28 + ROW + (fill.source ? 60 : 0);
    const stem = Math.round(Math.min(96, Math.max(40, (BUDGET - fixed - labelH(up, wUp) - labelH(down, wDown)) / 2)));

    // Spotlight order: the actors with a note, in the order given (all of them when none has a note).
    const walk = fill.actors.some((a) => a.note) ? fill.actors.filter((a) => a.note) : fill.actors;
    const focus = (a: Actor) => (click ? ` data-focus="${walk.indexOf(a) + 1}"` : "");
    // Entrance: the axis grows from the center, markers land from the center outwards, each label follows its marker.
    const t = (p: Placed) => 320 + Math.round(Math.abs(p.a.position - 50) * 8);

    // Where a leader meets its label: straight above or below the marker when that point lies on
    // the label's text, else the nearest point that does. Labels are centered, so the text line the
    // leader lands on (the note's last line above the axis, the name below it) is centered too.
    const anchor = (p: Placed) => {
      const w = p.up ? wUp : wDown;
      const cx = p.left + w / 2;
      const span = (chars: number, size: number, narrow: number) => {
        const n = lines(chars, size, w, narrow + 0.08);
        return Math.min(w, (chars * narrow * size) / n);
      };
      const line = p.up && p.a.note ? 0.8 * span(p.a.note.length, nt, 0.42) : span(p.a.name.length, nm, 0.46);
      const half = Math.max(0, line / 2 - 10);
      return Math.min(cx + half, Math.max(cx - half, p.x));
    };
    const label = (p: Placed) => {
      const w = p.up ? wUp : wDown;
      // The spotlit label grows from where its leader lands, but never past the safe zone.
      const k = FOCUS_SCALE - 1;
      const ox = Math.min(p.left / k, Math.max(w - (W - p.left - w) / k, anchor(p) - p.left));
      return `<div class="${cls("t-l", p.a.highlight && "is-key")}" style="margin-left:${num(p.left, 0, W, 0)}px;--ox:${num(ox, 0, w, 0)}px" data-anim="${p.up ? "fade-up" : "fade-down"}" data-delay="${t(p) + 280}ms"${focus(p.a)}><b>${text(p.a.name)}</b>${p.a.note ? `<span>${text(p.a.note)}</span>` : ""}</div>`;
    };
    const leader = (p: Placed) => {
      // From the marker's edge out to the label, so the line draws away from the axis.
      const near = ROW / 2 - (bare ? (p.a.highlight ? R_BARE_KEY : R_BARE) : p.a.highlight ? R_KEY : R) - 7;
      const [y1, y2] = p.up ? [stem + near, 6] : [-near, stem - 6];
      return `<line${p.a.highlight ? ' class="is-key"' : ""} x1="${num(p.x, 0, W, 0)}" y1="${y1}" x2="${num(anchor(p), 0, W, 0)}" y2="${y2}" data-anim="draw" data-delay="${t(p) + 160}ms"${focus(p.a)}/>`;
    };
    const row = (side: Placed[], w: number, isUp: boolean) =>
      side.length ? `<div class="t-row ${isUp ? "is-up" : "is-down"}" style="--w:${w}px">${side.map(label).join("")}</div>` : "";
    const stems = (side: Placed[]) =>
      side.length ? `<svg class="t-stems" viewBox="0 0 ${W} ${stem}" aria-hidden="true">${side.map(leader).join("")}</svg>` : "";
    const markers = placed
      .map(
        (p) =>
          `<i class="${cls("t-m", p.a.highlight && "is-key")}" style="left:${num(p.a.position, 0, 100, 2)}%" data-anim="zoom-in" data-delay="${t(p)}ms"${focus(p.a)}></i>`,
      )
      .join("");

    return `${scopedStyle(css)}
<div class="${cls("content", "t-stance-spectrum", roomy && "is-roomy", bare && "is-bare", oneLine <= 250 && "is-one", fill.source && "has-source")}" style="--stem:${stem}px;--pole:${pole}px">
  <h2 class="${cls("h2", "t-head", longHead && "is-long")}" data-anim="fade-up">${rich(fill.headline)}</h2>
  ${fill.question ? `<p class="t-q" data-anim="fade-up" data-delay="120ms">${text(fill.question)}</p>` : ""}
  <div class="t-spec">
    ${row(up, wUp, true)}
    ${stems(up)}
    <div class="t-axis">
      <p class="t-pole" data-anim="fade-left" data-delay="560ms">${text(fill.left)}</p>
      <div class="t-track"><span class="t-line" data-anim="grow-x" data-delay="180ms"></span>${markers}</div>
      <p class="t-pole" data-anim="fade-right" data-delay="560ms">${text(fill.right)}</p>
    </div>
    ${stems(down)}
    ${row(down, wDown, false)}
  </div>
  ${fill.source ? `<p class="t-source" data-anim="fade" data-delay="1200ms">Source: ${text(fill.source)}</p>` : ""}
</div>`;
  },
});
