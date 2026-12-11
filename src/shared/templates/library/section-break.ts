import { z } from "zod";
import { cls, defineTemplate, line, num, rich, scopedStyle, text } from "../kit.js";

const css = `
.t-section-break { --t-rail: color-mix(in srgb, var(--dm-ink-3) 42%, transparent); --t-gap: 12px; }
.t-section-break .t-stage {
  flex: 1; min-height: 0;
  display: grid; grid-template-rows: minmax(0, 2fr) auto minmax(0, 1fr);
}
.t-section-break .t-title {
  align-self: end; margin: 0; padding-bottom: 48px; max-width: 1600px;
  font-size: 156px; line-height: 0.97; letter-spacing: -0.035em; overflow-wrap: break-word;
}
.t-section-break .t-title em { color: var(--dm-accent); }
.t-section-break.is-short .t-title { font-size: 188px; }
.t-section-break.is-long .t-title { font-size: 120px; line-height: 1.02; }
.t-section-break .t-rail { display: flex; align-items: center; gap: var(--t-gap); height: 10px; }
.t-section-break .t-rail > i { position: relative; flex: 1; height: 3px; background: var(--t-rail); }
.t-section-break .t-rail b { position: absolute; inset: 0; background: var(--dm-ink-2); }
.t-section-break .t-rail .is-now b { inset: -3.5px 0; background: var(--dm-accent); }
.t-section-break .t-teaser {
  align-self: start; margin: 44px 0 0 calc((100% + var(--t-gap)) * var(--t-at, 0.5));
  max-width: none; font-size: 34px; line-height: 1.4; text-wrap: pretty;
}
`;

const strip = (s: string) => s.replace(/<[^>]+>/g, "");

/** Word pace: the last word of the title starts by about 0.45 s, however many words it has. */
const wordPace = (plain: string) => Math.round(Math.min(70, Math.max(34, 440 / Math.max(1, plain.trim().split(/\s+/).length - 1))));

export default defineTemplate({
  id: "section-break",
  kind: "slide",
  name: "Section break",
  category: "structure",
  useWhen: "Between parts of a talk: a large chapter title, one line on what comes next, where we are.",
  motion: ["entrance", "stagger"],
  notes:
    "The title is an .h1 (.t-title) standing on a full-width rail (.t-rail) whose grid row is fixed (.t-stage rows 2fr / auto / 1fr), so every section break in a deck puts its title on the same line and only the accent moves along. Each part is one <i> (the faint track, --t-rail); past parts hold a <b> fill in --dm-ink-2, the current part a thicker accent <b>. The title rises word by word, then the fills grow in one after another (grow-x) and the accent part lands last; the teaser follows it. The teaser (.t-teaser) hangs from the segment boundary nearest the middle of the rail: --t-at on the root is that boundary as a fraction (0.5 without a rail); set it to 0 to put the teaser under the title. Titles are 156px; short ones (.is-short) 188px, long ones or very long words (.is-long) 120px.",
  fill: z.object({
    title: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine((s) => strip(s).length <= 64, { message: "At most 64 characters, not counting <em> markup" })
      .describe(
        "The chapter title, short: a phrase or a short claim, at most 64 characters (markup not counted). Mark the decisive words with <em>…</em>.",
      ),
    teaser: line(140, "One sentence on what this part shows.").optional(),
    part: z
      .object({
        current: z.number().int().min(1).max(8).describe("This part, counted from 1 like \"part 2 of 4\": the first part is 1 (agenda's current is 0-based)."),
        total: z.number().int().min(2).max(8).describe("How many parts the talk has (2 to 8)."),
      })
      .refine((p) => p.current <= p.total, { message: "part.current must not be larger than part.total" })
      .optional()
      .describe(
        "Where this part sits in the talk, drawn as a segmented line: past parts filled, this one in the accent. Leave out for a plain horizon line.",
      ),
  }),
  example: {
    title: "Where the <em>eleven weeks</em> go",
    teaser: "We followed 412 permits through three offices and timed every hand-off between them.",
    part: { current: 2, total: 5 },
  },
  variants: [
    { label: "title-only", fill: { title: "What we ask of the council" } },
    {
      label: "longest",
      fill: {
        title: "Rolling parallel review out to <em>every one</em> of the eleven districts",
        teaser:
          "Staffing, changes to the shared case system, training for 140 reviewers and a district by district schedule that ends in March 2027.",
        part: { current: 1, total: 8 },
      },
    },
    {
      label: "odd-total-long-word",
      fill: {
        title: "Interoperability",
        teaser: "Why the three case systems still cannot pass a single permit file to each other.",
        part: { current: 3, total: 3 },
      },
    },
    {
      label: "last-of-eight",
      fill: { title: "<em>Decide</em>", teaser: "One routing rule to change, no new budget line.", part: { current: 8, total: 8 } },
    },
  ],
  title: (fill) => strip(fill.title),
  render: (fill) => {
    const plain = strip(fill.title);
    const longestWord = Math.max(...plain.split(/\s+/).map((w) => w.length));
    const short = plain.length <= 20 && longestWord <= 16;
    const long = plain.length > 36 || longestWord > 21;
    const part = fill.part;
    // The teaser hangs from the segment boundary at or left of the middle, the same place on every break of a deck.
    const at = part ? Math.floor(part.total / 2) / part.total : 0.5;
    // The faint track fades in, then the fills grow one after another up to this part, which lands last and slower.
    const run = part ? Math.min(90, 360 / Math.max(1, part.current - 1)) : 0;
    // The teaser follows the accent part, not the other way round.
    const teaserAt = part ? Math.round(480 + (part.current - 1) * run + 100) : 700;
    const segment = (i: number) => {
      if (!part || i >= part.current) return "<i></i>";
      const now = i === part.current - 1;
      return `<i${now ? ` class="is-now"` : ""}><b data-anim="grow-x" data-delay="${Math.round(480 + i * run)}ms" data-duration="${now ? 760 : 420}ms"></b></i>`;
    };
    const rail = part
      ? `<div class="t-rail" role="img" aria-label="Part ${part.current} of ${part.total}" data-anim="fade" data-delay="260ms" data-duration="420ms">${Array.from({ length: part.total }, (_, i) => segment(i)).join("")}</div>`
      : `<div class="t-rail" aria-hidden="true"><i data-anim="grow-x" data-delay="300ms" data-duration="1100ms"></i></div>`;
    return `${scopedStyle(css)}
<div class="${cls("content", "t-section-break", short && !long && "is-short", long && "is-long")}" style="--t-at: ${num(at, 0, 1, 4)}">
  <div class="t-stage">
    <h2 class="h1 t-title" data-anim="words" data-word-stagger="${wordPace(plain)}ms" data-duration="860ms">${rich(fill.title)}</h2>
    ${rail}
    ${fill.teaser ? `<p class="sub t-teaser" data-anim="fade-up" data-delay="${teaserAt}ms" data-duration="680ms">${text(fill.teaser)}</p>` : ""}
  </div>
</div>`;
  },
});
