import { z } from "zod";
import { cls, defineTemplate, line, rich, richLine, scopedStyle, text } from "../kit.js";

const css = `
.t-closing-cta .t-main { margin: auto 0; }
.t-closing-cta .t-action { font-size: 120px; line-height: 1; letter-spacing: -0.035em; word-spacing: 0.05em; max-width: 1640px; }
.t-closing-cta.is-s .t-action { font-size: 152px; line-height: 0.99; letter-spacing: -0.04em; }
.t-closing-cta.is-l .t-action { font-size: 96px; line-height: 1.04; }
.t-closing-cta .t-context { margin-top: 36px; max-width: 1100px; font-size: 32px; line-height: 1.4; text-wrap: balance; }
.t-closing-cta .t-run {
  display: inline-flex; align-items: center; gap: 22px; margin: 56px 0 0; max-width: 100%;
  padding: 22px 34px; border: 1px solid var(--dm-line); border-radius: calc(var(--dm-radius) * 0.75);
  background: var(--dm-card); font: 500 32px/1.3 var(--dm-mono); color: var(--dm-ink);
}
.t-closing-cta .t-run b { font-weight: 700; color: var(--dm-accent); }
.t-closing-cta .t-run code { all: unset; overflow-wrap: anywhere; }
.t-closing-cta .t-run i { width: 0.55em; height: 1.1em; margin-left: -10px; background: color-mix(in srgb, var(--dm-accent) 85%, transparent); }
.t-closing-cta .t-rule { position: relative; height: 2px; margin-top: 56px; background: var(--dm-line); }
.t-closing-cta .t-rule span { position: absolute; left: 0; right: 0; top: -1px; height: 4px; background: var(--dm-accent); }
.t-closing-cta .t-contacts {
  display: flex; flex-wrap: wrap; gap: 12px 88px; align-items: flex-end; align-items: last baseline;
  margin: 0; padding: 30px 0 0; list-style: none; font-size: 26px; line-height: 1.35; color: var(--dm-ink-2);
}
.t-closing-cta .t-contacts strong { display: block; font-size: 30px; font-weight: 700; color: var(--dm-ink); }
`;

const plain = (value: string) => value.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
/** Word pace: brisker than the opening title, so the last word starts by about 0.4 s. */
const wordPace = (action: string) => Math.round(Math.min(55, Math.max(28, 400 / Math.max(1, plain(action).split(" ").length - 1))));
const URL_LIKE = /^(https?:\/\/)?[\w-]+(\.[\w-]+)+(\/\S*)?$/i;

/** An email, handle, URL or domain: shown as is, never as a name. */
const ADDRESS_LIKE = /[@/:]|\.[a-z]{2,}\b/i;

/** "Name, role" → bold name and role; a bare name is bold too; addresses stay plain. */
function contact(value: string): string {
  const i = value.indexOf(",");
  if (i < 0) return ADDRESS_LIKE.test(value) ? text(value) : `<strong>${text(value)}</strong>`;
  return `<strong>${text(value.slice(0, i).trim())}</strong>${text(value.slice(i + 1).trim())}`;
}

/** URLs read better without the protocol and trailing slash; nothing on a slide is clickable. */
const displayUrl = (value: string) => value.replace(/^https?:\/\//i, "").replace(/\/$/, "");

export default defineTemplate({
  id: "closing-cta",
  kind: "slide",
  name: "Closing call to action",
  category: "closing",
  useWhen: "The last slide: the one thing the audience should do next, with a command or link and contacts.",
  motion: ["entrance", "stagger", "typing"],
  notes:
    "The action is an .h2.t-action sized by plain-text length (.is-s 152px up to 28 characters, default 120px, .is-l 96px over 52); <em> words take the accent, and it rises word by word at a brisker pace than the opening title. The command sits in .t-run, a monospace line with an accent $ prompt and block cursor, or an arrow for a URL (shown without https://); keep it to one line: the code types itself out once the box has landed (data-anim \"type\", about 22 ms a character, at most 0.82 s) and the cursor arrives when it is done. Contacts sit under the .t-rule hairline, whose 4px accent line (.t-rule span) grows across the full width as the deck's last gesture; it only appears with contacts. A contact splits at the first comma into a bold name and a role; a bare name is bold, an email, handle or URL stays plain.",
  fill: z.object({
    action: richLine(90, "The one action, as an imperative sentence, e.g. \"Try it on your next deck.\""),
    context: line(150, "One sentence of context under the action: what happens when they do it, or what they need.").optional(),
    command: line(64, "One shell command or URL people can copy, e.g. \"npx decktron init\" or \"decktron.dev/start\". A URL gets an arrow instead of the $ prompt.").optional(),
    contacts: z
      .array(line(60, 'A name with role ("Mara Lindqvist, Design Systems"), a bare name, an email, a handle or a URL.'))
      .min(1)
      .max(3)
      .optional()
      .describe("One to three ways to reach the speaker."),
  }),
  example: {
    action: "Run the audit on your own library <em>this sprint</em>.",
    context: "It lists every component used fewer than three times, with the files that still import it.",
    command: "npx component-audit ./src --min-uses 3",
    contacts: ["Mara Lindqvist, Head of Design Systems", "mara.lindqvist@norrvikbank.se", "github.com/norrvik/component-audit"],
  },
  variants: [
    {
      label: "action-only",
      fill: { action: "Try it on your <em>next deck</em>." },
    },
    {
      label: "link-and-one-contact",
      fill: {
        action: "Book a permit slot <em>online</em>.",
        command: "https://halvering.de/permits",
        contacts: ["permits@halvering.de"],
      },
    },
    {
      label: "longest",
      fill: {
        action: "Pick one permit type and send it through all three offices <em>at the same time</em>.",
        context: "Start with garages and carports: they are the most common applications, the quickest to review, and rarely need the heritage office.",
        command: "https://halvering.de/permits/parallel-review-pilot",
        contacts: [
          "Dr. Henrike Albers-Wennemann, Head of Permits",
          "henrike.albers-wennemann@halvering.de",
          "Building Department, Room 214, Town Hall East",
        ],
      },
    },
  ],
  title: (fill) => plain(fill.action),
  render: (fill) => {
    const length = plain(fill.action).length;
    const size = length <= 28 ? "is-s" : length <= 52 ? "" : "is-l";
    const isLink = fill.command ? URL_LIKE.test(fill.command) : false;
    const shown = fill.command ? (isLink ? displayUrl(fill.command) : fill.command) : "";
    // The command types itself out after the box lands; the block cursor arrives when it is done.
    const typeMs = Math.round(Math.min(820, Math.max(360, shown.length * 22)));
    const run = fill.command
      ? `<p class="t-run" data-anim="fade-up" data-delay="480ms" data-duration="560ms"><b aria-hidden="true">${isLink ? "→" : "$"}</b><code data-anim="type" data-delay="620ms" data-duration="${typeMs}ms">${text(shown)}</code>${
          isLink ? "" : `<i aria-hidden="true" data-anim="fade" data-delay="${620 + typeMs}ms" data-duration="160ms"></i>`
        }</p>`
      : "";
    const contacts = fill.contacts?.length
      ? `<div class="t-rule" data-anim="fade" data-delay="560ms" data-duration="400ms"><span aria-hidden="true" data-anim="grow-x" data-delay="660ms" data-duration="940ms"></span></div>
  <ul class="t-contacts" data-stagger="70ms" data-anim-children="fade-up" data-delay="860ms" data-duration="600ms">${fill.contacts
    .map((c) => `<li>${contact(c)}</li>`)
    .join("")}</ul>`
      : "";
    return `${scopedStyle(css)}
<div class="${cls("content", "t-closing-cta", size)}">
  <div class="t-main">
    <h2 class="h2 t-action" data-anim="words" data-word-stagger="${wordPace(fill.action)}ms" data-duration="760ms">${rich(fill.action)}</h2>
    ${fill.context ? `<p class="sub t-context" data-anim="fade-up" data-delay="400ms" data-duration="640ms">${text(fill.context)}</p>` : ""}
    ${run}
  </div>
  ${contacts}
</div>`;
  },
});
