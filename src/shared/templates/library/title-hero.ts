import { z } from "zod";
import { cls, defineTemplate, line, rich, richLine, scopedStyle, text } from "../kit.js";

const css = `
.t-title-hero { justify-content: flex-end; }
.t-title-hero .t-title {
  font-size: 144px; line-height: 0.99; letter-spacing: -0.035em; word-spacing: 0.05em;
  max-width: 1600px; padding: 0.04em 0 0.14em;
}
.t-title-hero.is-xs .t-title { font-size: 208px; line-height: 0.98; letter-spacing: -0.045em; }
.t-title-hero.is-s .t-title { font-size: 168px; line-height: 0.98; letter-spacing: -0.04em; }
.t-title-hero.is-l .t-title { font-size: 120px; line-height: 1; }
.t-title-hero.is-xl .t-title { font-size: 104px; line-height: 1.02; }
.t-title-hero .t-sub { margin-top: 24px; max-width: 1240px; font-size: 34px; line-height: 1.38; text-wrap: balance; }
.t-title-hero .t-rule { position: relative; height: 2px; margin-top: 60px; }
.t-title-hero .t-line { position: absolute; inset: 0; background: var(--dm-line); }
.t-title-hero .t-mark {
  position: absolute; left: 0; top: -4px; width: 280px; height: 10px;
  background: var(--dm-accent);
}
.t-title-hero .t-foot {
  display: flex; justify-content: space-between; align-items: flex-end; gap: 64px;
  padding-top: 30px; font-size: 24px; line-height: 1.35; color: var(--dm-ink-2);
}
.t-title-hero .t-foot p { margin: 0; }
.t-title-hero .t-who strong { display: block; font-size: 30px; font-weight: 700; color: var(--dm-ink); }
.t-title-hero .t-meta { text-align: right; color: var(--dm-ink-3); }
`;

const plain = (value: string) => value.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

/** Word pace: a short title rises slowly and grandly, a long one faster, so the last word always starts by about 0.5 s. */
const wordPace = (title: string) => Math.round(Math.min(70, Math.max(30, 500 / Math.max(1, plain(title).split(" ").length - 1))));

/** "Name, role" → name and role; without a comma it is all name. */
function splitPresenter(value: string): { name: string; role: string } {
  const i = value.indexOf(",");
  return i < 0 ? { name: value, role: "" } : { name: value.slice(0, i).trim(), role: value.slice(i + 1).trim() };
}

export default defineTemplate({
  id: "title-hero",
  kind: "slide",
  name: "Title poster",
  category: "opening",
  useWhen: "The opening slide: the talk's claim set very large, with presenter and event below.",
  motion: ["entrance"],
  notes:
    "The title is an .h1.t-title anchored to the bottom of .content (justify-content: flex-end; set center to float it mid-slide); <em> words take the accent, and a <br> in the title sets a deliberate line break. Its size steps with the plain-text length: .is-xs (208px, up to 18 characters), .is-s (168px, up to 30), default (144px, up to 52), .is-l (120px, up to 68), .is-xl (104px). It rises word by word (data-anim \"words\", the pace set from the word count so the last word starts by about 0.5 s); its padding keeps descenders inside the word boxes, keep it if you change the size. The accent gesture is .t-mark, a 280px bar on the .t-rule: the hairline (.t-line) grows across from the left, then the mark snaps out from its start; change the mark's width freely but keep it the only accent shape. The presenter splits at the first comma into a bold name and a role; the meta sits right-aligned on the same baseline.",
  fill: z.object({
    title: richLine(100, "The talk's claim or name, ideally a full sentence; under about 50 characters sets largest. <br> forces a line break."),
    subtitle: line(150, "One sentence under the title: what the audience will believe or get by the end.").optional(),
    presenter: line(90, 'Name and role, e.g. "Mara Lindqvist, Head of Design Systems". The part before the first comma is set bold.').optional(),
    meta: line(70, "Event and date, e.g. \"Design Systems Summit, Amsterdam, 14 May 2026\".").optional(),
  }),
  example: {
    title: "We deleted half our components and <em>shipped faster</em>.",
    subtitle: "Eighteen months of pruning a design system, and what it taught a 40-person product team.",
    presenter: "Mara Lindqvist, Head of Design Systems at Norrvik Bank",
    meta: "Design Systems Summit, Amsterdam, 14 May 2026",
  },
  variants: [
    {
      label: "shortest",
      fill: { title: "Decks that <em>argue</em>." },
    },
    {
      label: "meta-only",
      fill: { title: "Ship the <em>boring</em> version first", meta: "Platform Engineering Day, Berlin, 9 October 2026" },
    },
    {
      label: "presenter-only",
      fill: {
        title: "Our permit process, rebuilt in public",
        presenter: "Jonas Okafor, Building Department",
      },
    },
    {
      label: "longest",
      fill: {
        title: "Why the city answers building permits in five weeks now, and what it took to <em>get there</em>",
        subtitle: "Three offices stopped reviewing one after another, used one shared case file, and cut the median wait from eleven weeks to five.",
        presenter: "Dr. Henrike Albers-Wennemann, Head of Permits and Building Control, City of Halvering",
        meta: "Municipal Digital Forum 2026, Hannover, 3 March",
      },
    },
  ],
  title: (fill) => plain(fill.title),
  render: (fill) => {
    const length = plain(fill.title).length;
    const size = length <= 18 ? "is-xs" : length <= 30 ? "is-s" : length <= 52 ? "" : length <= 68 ? "is-l" : "is-xl";
    const who = fill.presenter ? splitPresenter(fill.presenter) : null;
    const foot =
      who || fill.meta
        ? `<div class="t-foot" data-anim="fade-up" data-delay="820ms" data-duration="640ms">${
            who ? `<p class="t-who"><strong>${text(who.name)}</strong>${text(who.role)}</p>` : ""
          }${fill.meta ? `<p class="t-meta">${text(fill.meta)}</p>` : ""}</div>`
        : "";
    return `${scopedStyle(css)}
<div class="${cls("content", "t-title-hero", size)}">
  <h1 class="h1 t-title" data-anim="words" data-word-stagger="${wordPace(fill.title)}ms" data-duration="900ms">${rich(fill.title)}</h1>
  ${fill.subtitle ? `<p class="sub t-sub" data-anim="fade-up" data-delay="480ms" data-duration="700ms">${text(fill.subtitle)}</p>` : ""}
  <div class="t-rule" aria-hidden="true"><i class="t-line" data-anim="grow-x" data-delay="560ms" data-duration="1000ms"></i><span class="t-mark" data-anim="grow-x" data-delay="700ms" data-duration="620ms" data-ease="snap"></span></div>
  ${foot}
</div>`;
  },
});
