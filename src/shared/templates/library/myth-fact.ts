import { z } from "zod";
import { cls, defineTemplate, line, num, rich, richLine, scopedStyle, text } from "../kit.js";

/*
 * A claim that circulates, set against the record. The claim is a quote in
 * the display font at regular weight; an exact copy lies on top of it (same
 * grid cell, same type) with its glyphs tinted toward the background and a
 * line-through in the accent, so the strike follows every line break of the
 * claim. The copy wipes in (clip-reveal): the strike draws and the claim dims
 * in its wake, in one gesture, in every mode. Then the fact rises in heavy
 * type: below the claim for one pair, beside it for two or three.
 */
const css = `
.t-myth-fact { --mf-strike: max(3px, 0.075em); --mf-fade: 58%; }
.t-myth-fact .t-lab {
  margin: 0; font-size: 20px; line-height: 1; font-weight: 700; letter-spacing: 0.16em; text-transform: uppercase; color: var(--dm-ink-3);
}
.t-myth-fact .t-lab.is-fact { color: var(--dm-accent); }
.t-myth-fact .t-claim { position: relative; display: grid; margin: 0; }
.t-myth-fact .t-said {
  grid-area: 1 / 1; margin: 0; font-family: var(--dm-display-font); font-weight: 400; color: var(--dm-ink-2);
  font-size: var(--mf-claim); line-height: 1.14; letter-spacing: -0.02em; text-wrap: balance;
}
.t-myth-fact .t-x {
  color: color-mix(in srgb, var(--dm-bg) var(--mf-fade), transparent); text-decoration: line-through;
  text-decoration-color: var(--dm-accent); text-decoration-thickness: var(--mf-strike);
}
.t-myth-fact .t-mark {
  position: absolute; left: -0.52em; top: -0.14em; font-family: var(--dm-serif-font); font-weight: 700;
  font-size: calc(var(--mf-claim) * 1.6); line-height: 1; color: color-mix(in srgb, var(--dm-ink-3) 60%, transparent);
}
.t-myth-fact .t-by { margin: 22px 0 0; font-size: 24px; line-height: 1.4; color: var(--dm-ink-3); text-wrap: balance; }
.t-myth-fact .t-fact {
  margin: 0; font-family: var(--dm-display-font); font-weight: 800; color: var(--dm-ink);
  font-size: var(--mf-fact); line-height: 1.08; letter-spacing: -0.025em; text-wrap: balance;
}
.t-myth-fact .t-fact em { font-style: normal; color: var(--dm-accent); }
.t-myth-fact .t-fact .t-k { white-space: nowrap; }
.t-myth-fact .t-ev { margin: 24px 0 0; font-size: var(--mf-ev, 28px); line-height: 1.45; color: var(--dm-ink-2); text-wrap: pretty; }
.t-myth-fact .t-source { position: absolute; left: 0; bottom: 0; margin: 0; font-size: 18px; letter-spacing: 0.02em; color: var(--dm-ink-3); }

.t-myth-fact.is-hero .t-stage { display: flex; flex-direction: column; gap: 72px; }
.t-myth-fact.is-hero.has-source .t-stage { padding-bottom: 40px; }
.t-myth-fact.is-hero .t-c { transform-origin: 0 0; transition: transform 0.9s cubic-bezier(0.16, 1, 0.3, 1) 0.32s; }
.t-myth-fact.is-hero .t-c .t-lab { margin-bottom: 26px; }
.t-myth-fact.is-hero .t-claim { max-width: 1440px; }
.t-myth-fact.is-hero .t-f { position: relative; margin-left: 280px; max-width: 1400px; padding-top: 34px; }
.t-myth-fact.is-hero .t-f .t-lab { margin-bottom: 22px; }
.t-myth-fact.is-hero .t-rule { position: absolute; left: 0; top: 0; width: 120px; height: var(--mf-strike); font-size: var(--mf-claim); background: var(--dm-accent); }
.t-myth-fact.is-hero .t-ev { max-width: 1060px; }
.t-myth-fact.is-hero .t-source { left: 280px; }
.t-myth-fact.is-hero .t-mark { transition: color 0.6s ease 0.32s; }
.t-myth-fact.is-hero:has(.t-f.dm-focus) .t-c { transform: scale(0.94); }
.t-myth-fact.is-hero:has(.t-f.dm-focus) .t-mark { color: color-mix(in srgb, var(--dm-ink-3) 32%, transparent); }

.t-myth-fact.is-rows { --mf-fade: 50%; }
.t-myth-fact.is-rows .t-stage { display: grid; grid-template-columns: 5fr 7fr; column-gap: 96px; }
.t-myth-fact.is-rows .t-head { padding-bottom: 20px; }
.t-myth-fact.is-rows .t-row { --dm-focus-dim: 0.3; grid-column: 1 / -1; display: grid; grid-template-columns: subgrid; padding: var(--mf-pad) 0; border-top: 1px solid var(--dm-line); }
.t-myth-fact.is-rows .t-said { line-height: 1.22; letter-spacing: -0.01em; }
.t-myth-fact.is-rows .t-mark { left: -0.62em; top: -0.18em; font-size: calc(var(--mf-claim) * 1.7); }
.t-myth-fact.is-rows .t-by { margin-top: 10px; font-size: 20px; }
.t-myth-fact.is-rows .t-fact { line-height: 1.12; letter-spacing: -0.015em; }
.t-myth-fact.is-rows .t-ev { margin-top: 14px; line-height: 1.4; }
`;

/**
 * The fact as HTML; a short accent phrase ("61 passengers") never breaks across lines, also
 * when the presenter splits the fact into word boxes (nowrap holds where a no-break space does not).
 */
const factHtml = (fact: string) =>
  rich(fact).replace(/<em>([^<]{1,24})<\/em>/g, (_, words: string) => `<em class="t-k">${words.replace(/ /g, "\u00a0")}</em>`);

/** Visible text: tags dropped, a <br> counted as a space. */
const plain = (s: string) => s.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "");

/**
 * Lines a text of `chars` characters needs at `size` px in a column of `width`
 * px; `em` is a generous average glyph width (Inter, the widest theme font).
 */
const lines = (chars: number, size: number, width: number, em: number) =>
  Math.max(1, Math.ceil((chars * em * size) / (width * 0.94)));

/** Height the safe zone leaves for the stage (780px, less a little air). */
const BUDGET = 770;

type Pair = { claim: string; claimBy?: string; fact: string; evidence?: string };

/**
 * One pair: the claim as large as it can go (two lines for a short claim,
 * three for a long one), the fact likewise, then both step down in turn
 * until the stack fits the safe zone. The claim gives way first: it may stay
 * at most a little larger than the fact, since the fact has to win after the click.
 */
function heroSizes(p: Pair, hasSource: boolean): { claim: number; fact: number } {
  const C = [104, 92, 80, 70, 62, 56];
  const F = [84, 74, 66, 58, 52, 48];
  const c = plain(p.claim).length;
  const f = plain(p.fact).length;
  const cl = (s: number) => lines(c, s, 1440, 0.47);
  const fl = (s: number) => lines(f, s, 1400, 0.5);
  let ci = C.findIndex((s) => cl(s) <= (c <= 70 ? 2 : 3));
  let fi = F.findIndex((s) => fl(s) <= (f <= 80 ? 2 : 3));
  if (ci < 0) ci = C.length - 1;
  if (fi < 0) fi = F.length - 1;
  const fixed =
    46 +
    (p.claimBy ? 22 + 34 * lines(p.claimBy.length, 24, 1440, 0.5) : 0) +
    72 +
    76 +
    (p.evidence ? 24 + 41 * lines(p.evidence.length, 28, 1060, 0.5) : 0) +
    (hasSource ? 40 : 0);
  const total = () => fixed + cl(C[ci]) * C[ci] * 1.14 + fl(F[fi]) * F[fi] * 1.08;
  while (total() > BUDGET && (ci < C.length - 1 || fi < F.length - 1)) {
    if (fi === F.length - 1 || (ci < C.length - 1 && C[ci] > F[fi] * 1.12)) ci++;
    else fi++;
  }
  return { claim: C[ci], fact: F[fi] };
}

/** Two or three pairs: the largest of a few size sets whose rows fit the safe zone. */
function rowSizes(pairs: Pair[], hasSource: boolean) {
  const sets = [
    { claim: 48, fact: 58, ev: 28, pad: 40 },
    { claim: 44, fact: 52, ev: 28, pad: 36 },
    { claim: 40, fact: 48, ev: 26, pad: 32 },
    { claim: 36, fact: 44, ev: 26, pad: 30 },
    { claim: 34, fact: 40, ev: 24, pad: 26 },
    { claim: 32, fact: 38, ev: 24, pad: 24 },
    { claim: 30, fact: 36, ev: 22, pad: 22 },
    { claim: 28, fact: 32, ev: 22, pad: 18 },
  ];
  const height = (s: (typeof sets)[number]) =>
    40 +
    (hasSource ? 50 : 0) +
    pairs.reduce((sum, p) => {
      const left = lines(p.claim.length, s.claim, 660, 0.47) * s.claim * 1.22 + (p.claimBy ? 10 + 28 * lines(p.claimBy.length, 20, 660, 0.5) : 0);
      const right =
        lines(plain(p.fact).length, s.fact, 924, 0.49) * s.fact * 1.12 + (p.evidence ? 14 + lines(p.evidence.length, s.ev, 924, 0.5) * s.ev * 1.4 : 0);
      return sum + Math.max(left, right) + 2 * s.pad;
    }, 0);
  return sets.find((s) => height(s) <= BUDGET) ?? sets[sets.length - 1];
}

const pair = z.object({
  claim: line(120, "The claim as people say it, without quotation marks. One sentence."),
  claimBy: line(70, "Who says it or where it circulates, e.g. 'Heard at the public hearing, March 2026'.").optional(),
  fact: richLine(150, "What the record shows, as a full sentence with the figure; up to 140 characters of text. Mark the decisive words.").refine(
    (v) => plain(v).length <= 140,
    "Keep the fact to 140 characters of text.",
  ),
  evidence: line(150, "One sentence of evidence: how it was measured, or what else the figures show.").optional(),
});

export default defineTemplate({
  id: "myth-fact",
  kind: "slide",
  name: "Claim and fact",
  category: "statement",
  useWhen: "A claim that circulates, struck through on the click and answered by the fact; one to three pairs.",
  motion: ["entrance", "steps", "spotlight"],
  notes:
    "The claim is p.t-said in the display font at regular weight; p.t-said.t-x is an exact copy in the same grid cell whose glyphs are tinted toward the background (--mf-fade) and carry an accent line-through (--mf-strike). It wipes in with clip-reveal, so the strike follows every line of the claim and the claim dims in its wake; keep both copies identical when editing the text. One pair is the hero layout (.is-hero): claim above, fact indented 280px below with a short accent rule (.t-rule) as thick as the strike; with reveal \"click\" the fact block (.t-f, data-focus=\"1\") arrives on the click, the fact word by word, while the claim block (.t-c) eases back to 94 percent. Two or three pairs switch to rows (.is-rows, columns 5fr 7fr): each click strikes one claim, brings its fact and spotlights that row. Type sizes come inline from the fill's length (--mf-claim, --mf-fact, --mf-ev); labels default to Claim and Fact (claimLabel, factLabel for other languages).",
  fill: z.object({
    pairs: z
      .array(pair)
      .min(1)
      .max(3)
      .describe("One pair for the big version; two or three switch to a compact row per pair, in the order they are revealed."),
    source: line(120, "Where the facts come from.").optional(),
    claimLabel: line(20, "Label over the claims.").default("Claim"),
    factLabel: line(20, "Label over the facts.").default("Fact"),
    reveal: z
      .enum(["auto", "click"])
      .default("click")
      .describe('"click" (default): the claim stands alone until the click strikes it and brings the fact, one pair per click. "auto": everything plays with the slide.'),
  }),
  example: {
    pairs: [
      {
        claim: "The new ferry line runs empty most of the day.",
        claimBy: "Comment at the public hearing on the 2027 timetable",
        fact: "Off-peak crossings carry <em>61 passengers</em> on average, half of what the boat seats.",
        evidence: "Rush-hour crossings run at 94 percent of capacity; the quietest hour, 10 to 11, still averages 38 passengers.",
      },
    ],
    source: "Ticket scans of all 4,812 crossings, Harbour Transit, January to June 2026",
    reveal: "click",
  },
  variants: [
    {
      label: "fewest",
      fill: {
        pairs: [{ claim: "Rust is too slow to compile for CI.", fact: "A cached CI build takes <em>under four minutes</em>." }],
        reveal: "auto",
      },
    },
    {
      label: "longest-hero",
      fill: {
        pairs: [
          {
            claim: "Since the speed limit dropped to 30, buses on the ring road are so late that people have stopped taking them altogether.",
            claimBy: "Letter to the editor, repeated in two council statements in May 2026",
            fact: "Buses on the ring road lost <em>40 seconds per trip</em> on average, and ridership on the three lines rose by 6 percent in the same year.",
            evidence: "Punctuality fell from 91 to 88 percent; the transit authority has since moved two stops to win back half of the lost time.",
          },
        ],
        source: "Transit authority, GPS data of 212,000 trips and passenger counts, 2025 compared with 2024",
        claimLabel: "Behauptung",
        factLabel: "Fakt",
      },
    },
    {
      label: "two-rows-auto",
      fill: {
        pairs: [
          {
            claim: "Rust is too slow to compile for CI.",
            claimBy: "Platform team retro, April",
            fact: "A cached CI build finishes in <em>3.7 minutes</em>, faster than our Java service.",
            evidence: "Median of 240 pipeline runs with sccache on the shared runners.",
          },
          {
            claim: "Nobody reads the API docs anyway.",
            fact: "The reference pages had <em>18,400 visits</em> last month.",
          },
        ],
        source: "CI analytics and docs site statistics, May 2026",
        reveal: "auto",
      },
    },
    {
      label: "three-rows-longest",
      fill: {
        pairs: [
          {
            claim: "The school budget goes mostly to administration, while classrooms get whatever is left over at the end of the year.",
            claimBy: "Parents' council newsletter and comments at the budget hearing, 2026",
            fact: "Administration takes <em>7 percent</em> of the school budget; teaching staff alone take 71 percent, more than in any of the last ten years.",
            evidence: "Buildings and energy take 14 percent, transport 5 percent, and teaching materials and digital equipment the remaining 3 percent.",
          },
          {
            claim: "Housing permits have stalled since the new zoning plan came into force, so almost nothing is being built in the city.",
            claimBy: "Statement by a regional developers' association, April 2026",
            fact: "The city approved <em>1,140 new homes</em> in 2025, the second-highest number since 2010 and 9 percent more than in 2024.",
            evidence: "The median time from application to permit rose from 9 to 11 weeks; 380 applications were still under review at the end of the year.",
          },
          {
            claim: "The new cycle lanes on Hafenstraße have made the street more dangerous for everyone who uses it, on foot or on a bike.",
            claimBy: "Online petition with 2,300 signatures, March 2026",
            fact: "Police recorded <em>14 collisions</em> in the first year with the lanes, down from 23 in the year before they were built.",
            evidence: "Collisions involving cyclists fell from 11 to 6; there were no serious injuries in either year on this part of the street.",
          },
        ],
        source: "City budget 2026, building department annual report 2025, police accident statistics 2024 and 2025",
      },
    },
  ],
  title: (fill) => plain(fill.pairs[0].fact),
  render: (fill) => {
    const click = fill.reveal === "click";
    const pairs = fill.pairs;
    const hasSource = Boolean(fill.source);

    // The claim and its struck copy: identical text, so the strike follows every line. The copy's
    // glyphs are tinted toward the background, so the claim dims in the wake of the strike.
    const claim = (p: Pair, strike: string, delay: number) =>
      `<blockquote class="t-claim"><span class="t-mark" aria-hidden="true" data-anim="fade-down" data-delay="${delay}ms">&#8220;</span><p class="t-said" data-anim="mask-up" data-duration="780ms" data-delay="${delay + 60}ms">${text(p.claim)}</p><p class="t-said t-x" aria-hidden="true" data-anim="clip-reveal" data-ease="cubic-bezier(0.65, 0, 0.35, 1)"${strike}>${text(p.claim)}</p></blockquote>`;

    if (pairs.length === 1) {
      const p = pairs[0];
      const size = heroSizes(p, hasSource);
      // Click: the strike and the fact are step 1, timed from the click. Auto: they follow the claim
      // closely, so the whole entrance is done in about 1.6 s.
      const at = (onClick: number, auto: number) =>
        click ? ` data-step="1"${onClick ? ` data-delay="${onClick}ms"` : ""}` : ` data-delay="${auto}ms"`;
      const strike = `${at(0, 480)} data-duration="${click ? 600 : 520}ms"`;
      // On the click the fact answers word by word (about 0.6 s of stagger whatever its length);
      // in auto mode it rises as one piece, so claim, strike and fact fit in about 1.6 s.
      const wordCount = plain(p.fact).trim().split(/\s+/).length;
      const factIn = click
        ? `data-anim="words" data-word-stagger="${num(620 / wordCount, 22, 40, 0)}ms" data-duration="760ms"`
        : 'data-anim="rise" data-duration="800ms"';
      return `${scopedStyle(css)}
<div class="${cls("content", "t-myth-fact", "is-hero", hasSource && "has-source")}" style="--mf-claim:${num(size.claim, 40, 120, 0)}px;--mf-fact:${num(size.fact, 40, 100, 0)}px">
  <div class="fill t-stage">
    <div class="t-c">
      <p class="t-lab" data-anim="fade">${text(fill.claimLabel)}</p>
      ${claim(p, strike, 0)}
      ${p.claimBy ? `<p class="t-by" data-anim="fade-up" data-delay="320ms">${text(p.claimBy)}</p>` : ""}
    </div>
    <div class="t-f"${click ? ' data-focus="1"' : ""}>
      <span class="t-rule" aria-hidden="true" data-anim="grow-x" data-duration="640ms"${at(340, 700)}></span>
      <p class="t-lab is-fact" data-anim="fade"${at(380, 740)}>${text(fill.factLabel)}</p>
      <p class="t-fact" ${factIn}${at(400, 740)}>${factHtml(p.fact)}</p>
      ${p.evidence ? `<p class="t-ev" data-anim="fade-up" data-duration="600ms"${at(820, 980)}>${text(p.evidence)}</p>` : ""}
    </div>
  </div>
  ${fill.source ? `<p class="t-source" data-anim="fade" data-duration="500ms"${at(960, 1100)}>Source: ${text(fill.source)}</p>` : ""}
</div>`;
    }

    // Rows: every claim is on screen from the start; each click strikes one and brings its fact.
    const size = rowSizes(pairs, hasSource);
    const rows = pairs
      .map((p, i) => {
        const at = (ms: number) =>
          click ? ` data-step="${i + 1}"${ms ? ` data-delay="${ms}ms"` : ""}` : ` data-delay="${ms + 500 + i * 120}ms"`;
        const strike = `${at(0)} data-duration="${click ? 540 : 480}ms"`;
        return `<div class="t-row"${click ? ` data-focus="${i + 1}"` : ""}>
      <div>${claim(p, strike, 80 + i * 90)}${p.claimBy ? `<p class="t-by" data-anim="fade" data-delay="${300 + i * 90}ms">${text(p.claimBy)}</p>` : ""}</div>
      <div><p class="t-fact" data-anim="fade-left" data-duration="700ms"${at(200)}>${factHtml(p.fact)}</p>${p.evidence ? `<p class="t-ev" data-anim="fade" data-duration="560ms"${at(380)}>${text(p.evidence)}</p>` : ""}</div>
    </div>`;
      })
      .join("\n    ");
    return `${scopedStyle(css)}
<div class="content t-myth-fact is-rows" style="--mf-claim:${num(size.claim, 20, 60, 0)}px;--mf-fact:${num(size.fact, 20, 60, 0)}px;--mf-ev:${num(size.ev, 20, 40, 0)}px;--mf-pad:${num(size.pad, 0, 60, 0)}px">
  <div class="fill t-stage">
    <p class="t-lab t-head" data-anim="fade">${text(fill.claimLabel)}</p>
    <p class="t-lab t-head is-fact" data-anim="fade" data-delay="80ms">${text(fill.factLabel)}</p>
    ${rows}
  </div>
  ${fill.source ? `<p class="t-source" data-anim="fade" data-duration="500ms"${click ? ' data-step="1" data-delay="600ms"' : ' data-delay="1120ms"'}>Source: ${text(fill.source)}</p>` : ""}
</div>`;
  },
});
