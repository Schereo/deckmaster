import { z } from "zod";
import { attr, cls, defineTemplate, image, line, rich, richLine, scopedStyle, text } from "../kit.js";

const css = `
.t-quote { --q-size: 76px; --mark-size: 300px; --photo-w: 500px; --photo-h: 780px; }
.t-quote.is-brief { --q-size: 144px; --mark-size: 400px; }
.t-quote.is-short { --q-size: 104px; --mark-size: 340px; }
.t-quote.is-long { --q-size: 60px; --mark-size: 260px; }
.t-quote.has-portrait { --q-size: 62px; }
.t-quote.has-portrait.is-brief { --q-size: 112px; }
.t-quote.has-portrait.is-short { --q-size: 84px; }
.t-quote.has-portrait.is-long { --q-size: 48px; }
.t-quote .t-fig { margin-inline: 0; display: grid; grid-template-columns: minmax(0, 1fr); }
.t-quote.has-portrait .t-fig { grid-template-columns: minmax(0, 1fr) var(--photo-w); column-gap: 112px; }
.t-quote .t-fig > blockquote { grid-column: 1; grid-row: 1; align-self: end; }
.t-quote .t-fig > figcaption { grid-column: 1; grid-row: 2; align-self: start; }
.t-quote blockquote { margin: 0; position: relative; padding-top: calc(var(--mark-size) * 0.36); max-width: 1480px; }
.t-quote .t-mark {
  position: absolute; left: -0.04em; top: -0.13em; font-family: var(--dm-serif-font);
  font-size: var(--mark-size); line-height: 1; font-weight: 700; color: var(--dm-accent);
}
.t-quote .t-text {
  margin: 0; font-family: var(--dm-display-font); font-weight: 400; color: var(--dm-ink);
  font-size: var(--q-size); line-height: 1.12; letter-spacing: -0.018em; text-wrap: balance;
}
.t-quote .t-text em { font-style: normal; color: var(--dm-accent); }
.t-quote:is(.is-brief, .is-short) .t-text { line-height: 1.05; letter-spacing: -0.03em; }
.t-quote.is-long .t-text { line-height: 1.2; letter-spacing: -0.01em; }
.t-quote figcaption { display: flex; gap: 28px; align-items: flex-start; margin-top: 52px; }
.t-quote .t-rule { flex: none; width: 64px; height: 3px; margin-top: 21px; background: var(--dm-accent); }
.t-quote .t-name { display: block; font-size: 34px; line-height: 1.3; font-weight: 700; color: var(--dm-ink); }
.t-quote .t-meta { display: block; margin-top: 4px; font-size: 24px; line-height: 1.4; color: var(--dm-ink-3); }
.t-quote .t-photo {
  grid-column: 2; grid-row: 1 / span 2; align-self: center; overflow: hidden;
  border-radius: var(--dm-radius); background: var(--dm-card); box-shadow: 0 0 0 1px var(--dm-line);
}
.t-quote .t-photo img { display: block; width: 100%; height: var(--photo-h); object-fit: cover; object-position: 50% 30%; }
`;

/** Words as the presenter counts them: punctuation touching a tag belongs to its word. */
const wordCount = (html: string) => html.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "").split(/\s+/).filter(Boolean).length;

/** The words without markup; a <br> counts as a space. */
const plain = (value: string) => value.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "");
/** Plain length of a rich string, so the size tier follows what the audience reads. */
const plainLength = (value: string) => plain(value).length;

const revealField = z
  .enum(["auto", "click"])
  .default("auto")
  .describe('"click" holds back who said it until the next click, for a "guess who said this" moment; "auto" shows everything with the slide.');

export default defineTemplate({
  id: "quote",
  kind: "slide",
  name: "Quote",
  category: "people",
  useWhen: "A real person's words set large, with their name and, if you have one, a portrait.",
  motion: ["entrance", "steps"],
  notes:
    "The quote is p.t-text in the display font, sized by --q-size in four tiers: .is-brief (up to 48 characters), .is-short (up to 90), the default and .is-long (over 170), each a step smaller with .has-portrait; its lines are balanced (text-wrap: balance), and a <br> in the quote forces a deliberate break. The accent quotation mark .t-mark is decoration (aria-hidden), set in --dm-serif-font so it reads as a curly quote in every theme and scaled by --mark-size. The mark pops in and the quote rises word by word (data-word-stagger set from its length, so even 260 characters land in about half a second). The attribution sits under the quote behind the accent rule .t-rule, which grows in once the words have landed, the name just after; keep it there so the words land before the name. A portrait adds a column of --photo-w (500px) with a crop of --photo-h (780px, the full safe zone): the frame .t-photo carries radius and hairline and clips the image, which settles with a slow zoom-in; move the crop with object-position on .t-photo img. With reveal \"click\" the attribution and portrait carry data-step=\"1\" and play the same moves from the click.",
  fill: z.object({
    quote: richLine(290, "The quote, word for word, without quotation marks; up to 260 characters of text. <br> sets a deliberate line break.")
      .refine((v) => plainLength(v) <= 260, "Keep the quote to 260 characters of text; cut it or paraphrase around it."),
    name: line(48, "Who said it, as they want to be named."),
    role: line(66, "Their role or title.").optional(),
    organization: line(66, "Where they work or what they speak for.").optional(),
    portrait: image("A portrait of the person, ideally head and shoulders.").optional(),
    reveal: revealField,
  }),
  example: {
    quote: "We used to call three offices to find out where a permit was. Now the applicant sees it <em>before we do</em>.",
    name: "Renate Albers",
    role: "Head of Building Control",
    organization: "City of Oldenburg",
    portrait: "assets/sample-portrait.svg",
    reveal: "auto",
  },
  variants: [
    {
      label: "brief-name-only",
      fill: {
        quote: "Show me the queue, <em>not the org chart</em>.",
        name: "Jonas Petersen",
      },
    },
    {
      label: "short-click",
      fill: {
        quote: "The queue was the process. We just never <em>drew it on a wall</em> where everyone could see it.",
        name: "Jonas Petersen",
        role: "Case Officer",
        organization: "Permit Office, City of Oldenburg",
        reveal: "click",
      },
    },
    {
      label: "medium-no-portrait",
      fill: {
        quote: "We used to call three offices to find out where a permit was.<br>Now the applicant sees it <em>before we do</em>.",
        name: "Renate Albers",
        role: "Head of Building Control, City of Oldenburg",
      },
    },
    {
      label: "longest",
      fill: {
        quote:
          "For eleven years I assumed the delay was the review itself. When we finally timed every file, the reviewing took nine days and the waiting took fifty-eight. Nobody had ever <em>measured the gaps between the desks</em>, so nobody owned them, and nobody could fix them.",
        name: "Prof. Dr. Anna-Katharina von Lützow-Wedelstädt",
        role: "Head of Digital Services and Process Design, Permit Modernisation",
        organization: "Lower Saxony Ministry for Building, Housing and Regional Planning",
      },
    },
    {
      label: "longest-portrait",
      fill: {
        quote:
          "For eleven years I assumed the delay was the review itself. When we finally timed every file, the reviewing took nine days and the waiting took fifty-eight. Nobody had ever <em>measured the gaps between the desks</em>, so nobody owned them, and nobody could fix them.",
        name: "Prof. Dr. Anna-Katharina von Lützow-Wedelstädt",
        role: "Head of Digital Services and Process Design, Permit Modernisation",
        organization: "Lower Saxony Ministry for Building, Housing and Regional Planning",
        portrait: "assets/sample-portrait-2.svg",
      },
    },
    {
      label: "brief-portrait-click",
      fill: {
        quote: "Show me the queue, <em>not the org chart</em>.",
        name: "Jonas Petersen",
        organization: "Permit Office",
        portrait: "assets/sample-portrait-2.svg",
        reveal: "click",
      },
    },
  ],
  title: (fill) => `${fill.name}: “${plain(fill.quote)}”`,
  render: (fill) => {
    const length = plainLength(fill.quote);
    const tier = length <= 48 ? "is-brief" : length <= 90 ? "is-short" : length > 170 ? "is-long" : "";
    const meta = [fill.role, fill.organization]
      .filter(Boolean)
      .map((v) => `<span class="t-meta">${text(v)}</span>`)
      .join("");
    const click = fill.reveal === "click";
    // Hero: the mark pops, then the quote rises word by word from 140 ms, the run within about half a second.
    const quote = rich(fill.quote);
    const n = wordCount(quote);
    const pace = Math.min(60, Math.max(12, Math.round(560 / Math.max(1, n - 1))));
    const landed = 140 + (n - 1) * pace + 220;
    // Then who said it: the rule grows and the name follows, timed from the landed quote or from the click.
    const at = (ms: number) => (click ? (ms ? ` data-delay="${ms}ms"` : "") : ` data-delay="${landed + ms}ms"`);
    // The portrait settles slowly inside its frame (the image zooms in, the frame clips it).
    const photo = fill.portrait
      ? `<div class="t-photo" data-anim="fade" data-duration="${click ? 300 : 700}ms"${click ? ` data-step="1"` : ` data-delay="160ms"`}><img src="${attr(fill.portrait)}" alt="${attr(`Portrait of ${fill.name}`)}" data-anim="zoom-in" data-duration="${click ? 900 : 1700}ms"${click ? "" : ` data-delay="160ms"`}></div>`
      : "";
    return `${scopedStyle(css)}
<div class="${cls("content", "t-quote", tier, fill.portrait && "has-portrait")}">
  <figure class="fill t-fig">
    ${photo}
    <blockquote>
      <span class="t-mark" aria-hidden="true" data-anim="pop" data-duration="640ms">&#8220;</span>
      <p class="t-text" data-anim="words" data-word-stagger="${pace}ms" data-delay="140ms" data-duration="760ms">${quote}</p>
    </blockquote>
    <figcaption${click ? ` data-step="1" data-anim="fade" data-duration="200ms"` : ""}>
      <span class="t-rule" aria-hidden="true" data-anim="grow-x" data-duration="520ms" data-ease="snap"${at(0)}></span>
      <span data-anim="fade-up" data-duration="600ms"${at(80)}><span class="t-name">${text(fill.name)}</span>${meta}</span>
    </figcaption>
  </figure>
</div>`;
  },
});
