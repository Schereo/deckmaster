import { z } from "zod";
import { attr, cls, defineTemplate, line, reveal, rich, richLine, scopedStyle, step, text } from "../kit.js";

const STATUSES = ["open", "in progress", "done"] as const;
type Status = (typeof STATUSES)[number];
const CLASS: Record<Status, string> = { open: "is-open", "in progress": "is-doing", done: "is-done" };

/** The slide's own words; the fill's `labels` replaces them for a deck in another language. */
const WORDS = {
  heading: "Next steps",
  owner: "Owner",
  due: "Due",
  open: "Open",
  inProgress: "In progress",
  done: "Done",
  statusOn: "Status on",
};
const WORD_OF: Record<Status, keyof typeof WORDS> = { open: "open", "in progress": "inProgress", done: "done" };

/** Size steps from roomy to compact; render() takes the first whose estimated height fits the safe zone. */
const STEPS = [
  { c: "s-xl", act: 46, meta: 26, pad: 36, head: 72, gap: 64 },
  { c: "s-l", act: 38, meta: 24, pad: 28, head: 72, gap: 64 },
  { c: "s-m", act: 34, meta: 22, pad: 22, head: 62, gap: 52 },
  { c: "s-s", act: 31, meta: 22, pad: 17, head: 56, gap: 44 },
  { c: "s-xs", act: 28, meta: 22, pad: 12, head: 50, gap: 36 },
];

/** Lines a text needs at a font size in a width, at a cautious half an em per character. */
function lines(value: string, width: number, size: number): number {
  return Math.max(1, Math.ceil(value.length / Math.max(8, width / (size * 0.5) - 2)));
}

/** Width of a header label at 19px (the widest theme font sets about 0.55 em per character). */
const labelW = (value: string) => value.length * 19 * 0.55;

const css = `
${STEPS.map((s) => `.t-next-steps.${s.c} { --act: ${s.act}px; --meta: ${s.meta}px; --pad: ${s.pad}px; --head: ${s.head}px; --gap: ${s.gap}px; }`).join("\n")}
.t-next-steps .t-head { padding-top: 6px; font-size: var(--head); line-height: 1.06; max-width: 1560px; margin: 0 0 var(--gap); }
.t-next-steps.is-long .t-head { font-size: calc(var(--head) * 0.84); }
.t-next-steps .t-table { display: grid; grid-template-columns: auto minmax(0, 1fr) fit-content(380px) auto; }
.t-next-steps .t-row { grid-column: 1 / -1; display: grid; grid-template-columns: subgrid; align-items: baseline; }
.t-next-steps .t-row > * { margin: 0; }
.t-next-steps .t-rule { grid-column: 1 / -1; display: block; height: 2px; background: var(--dm-ink); }
.t-next-steps .t-items { grid-column: 1 / -1; display: grid; grid-template-columns: subgrid; }
.t-next-steps .t-items > li { padding: var(--pad) 0 calc(var(--pad) + 2px); }
.t-next-steps .t-items > li:first-child { border-top: 0; }
.t-next-steps .t-st { grid-column: 1; padding-right: calc(var(--act) * 0.9); font-size: var(--act); line-height: 1; }
.t-next-steps .t-act {
  grid-column: 2; padding-right: 64px; font-family: var(--dm-display-font); font-size: var(--act); line-height: 1.2;
  font-weight: 600; letter-spacing: -0.01em; color: var(--dm-ink); text-wrap: pretty;
}
.t-next-steps .t-own, .t-next-steps .t-due { font-size: var(--meta); line-height: 1.3; color: var(--dm-ink-2); }
.t-next-steps .t-own { grid-column: 3; padding-right: 56px; }
.t-next-steps .t-due { grid-column: 4; text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.t-next-steps .t-cols { padding-bottom: 16px; }
.t-next-steps .t-cols > * { font-size: 19px; line-height: 1.3; font-weight: 600; letter-spacing: 0.02em; color: var(--dm-ink-3); }
.t-next-steps .t-key { grid-column: 1 / 3; display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px 36px; }
.t-next-steps .t-key span { font-weight: 400; white-space: nowrap; }
.t-next-steps .t-key span + .t-asof { padding-left: 36px; border-left: 1px solid var(--dm-line); }
.t-next-steps .t-g {
  display: inline-block; position: relative; width: max(24px, 0.7em); height: max(24px, 0.7em);
  border-radius: 50%; border: max(2px, 0.055em) solid var(--dm-ink-3);
}
.t-next-steps .t-g.is-doing { border-color: var(--dm-accent); background: linear-gradient(90deg, var(--dm-accent) 50%, transparent 50%); }
.t-next-steps .t-g.is-done { background: var(--dm-ink-3); }
.t-next-steps .t-g.is-done::after {
  content: ""; position: absolute; left: 34%; top: 14%; width: 22%; height: 42%;
  border: solid var(--dm-bg); border-width: 0 max(2.5px, 0.07em) max(2.5px, 0.07em) 0; transform: rotate(45deg);
}
.t-next-steps .t-key .t-g { width: 18px; height: 18px; border-width: 2px; font-size: 27px; margin-right: 12px; vertical-align: -3px; }
.t-next-steps li.is-done :is(.t-act, .t-own, .t-due) { color: var(--dm-ink-3); }
.t-next-steps .t-items[data-focus-group] { --dm-focus-dim: 0.38; }
`;

const word = (max: number, english: string) => line(max, `Default '${english}'.`).optional();

export default defineTemplate({
  id: "next-steps",
  kind: "slide",
  name: "Next steps",
  category: "closing",
  useWhen: "Concrete actions after the talk, with owner, due date and status, set like a table.",
  motion: ["entrance", "stagger", "steps", "spotlight"],
  notes:
    "A table set with hairlines: ol.rules.t-items holds one li.t-row per action on a shared subgrid (status glyph .t-st, action .t-act, owner .t-own, due .t-due); owner or due columns without any value disappear, and to drop the status column remove every .t-st cell. Status is a CSS glyph sized in em of the action (.t-g.is-open ring, .is-doing half-filled in the accent, .is-done filled with a check); done rows fall back to --dm-ink-3, and the key in the header row (.t-key) appears once statuses differ. The accent belongs to the headline's em and the in-progress glyph only; keep the heavy rule (.t-rule, drawn in with grow-x) between the header row (.t-cols) and the rows. Type comes in size steps (.s-xl to .s-xs set --act, --meta, --pad, --head) chosen from item count and text length so nothing overflows; step up by hand only when every action stays on one line. The headline masks up as one piece and the rows rise in a quick stagger under the growing rule. With reveal \"click\" each row is a data-step that rises on its click and takes the spotlight (data-focus in the data-focus-group ol), so earlier rows step back to --dm-focus-dim (0.38); the header and rule stay in place.",
  fill: z.object({
    headline: richLine(90, "The outcome the actions lead to, as a full sentence; mark the date or the result. Without it the slide is headed 'Next steps'.").optional(),
    items: z
      .array(
        z.object({
          action: line(70, "What happens, as a verb phrase, e.g. 'Sign the contract with Nordbank'."),
          owner: line(28, "Who is responsible: a person, a team or both.").optional(),
          due: line(14, "When it is due, e.g. '16 Jan', 'Week 7' or 'Q2'.").optional(),
          status: z
            .enum(STATUSES)
            .default("open")
            .describe("Where it stands, shown as a small glyph: a ring (open, the default), half filled in the accent (in progress) or a check (done, the row recedes)."),
        }),
      )
      .min(2)
      .max(6)
      .describe("Two to six actions, in the order they happen."),
    asOf: line(32, "When the statuses were last checked, e.g. '11 December 2026'; shown quietly in the header row.").optional(),
    labels: z
      .object({
        heading: word(40, WORDS.heading),
        owner: word(16, WORDS.owner),
        due: word(16, WORDS.due),
        open: word(18, WORDS.open),
        inProgress: word(18, WORDS.inProgress),
        done: word(18, WORDS.done),
        statusOn: word(18, WORDS.statusOn),
      })
      .optional()
      .describe("The slide's own words (column heads, status key, heading without headline), for a deck in another language."),
    reveal: reveal.describe('"click" reveals one action row per click/→; "auto" shows them with the slide.'),
  }),
  example: {
    headline: "Four steps left before <em>contactless fares go live</em> on 2 March.",
    items: [
      { action: "Run the four-week pilot on routes 12 and 31", owner: "Amira Haddad, Product", due: "12 Dec", status: "done" },
      { action: "Sign the card-acquiring contract with Nordbank", owner: "Lena Okafor, Finance", due: "16 Jan", status: "in progress" },
      { action: "Fit validators on the last 38 buses at Ost depot", owner: "Mark Brandt, Fleet", due: "6 Feb", status: "open" },
      { action: "Train all 410 drivers in 90-minute sessions", owner: "Selin Yilmaz, Operations", due: "20 Feb", status: "open" },
      { action: "Publish the fare caps and the refund policy", owner: "Jonas Lindqvist, Comms", due: "23 Feb", status: "open" },
    ],
    asOf: "11 December 2026",
    reveal: "auto",
  },
  variants: [
    {
      label: "fewest",
      fill: {
        headline: "Two decisions, and the pilot can start <em>in April</em>.",
        items: [
          { action: "Approve the routing change for the north district", owner: "Planning committee", due: "4 March" },
          { action: "Name one reviewer per office for the pilot", owner: "Department heads", due: "18 March" },
        ],
      },
    },
    {
      label: "actions-only",
      fill: {
        items: [
          { action: "Share the audit data with all three offices" },
          { action: "Agree on one checklist for fire safety and heritage" },
          { action: "Set a date for the first parallel review" },
        ],
      },
    },
    {
      label: "own-words",
      fill: {
        headline: "Bis Ostern steht <em>die neue Haltestelle</em>.",
        items: [
          { action: "Bauantrag beim Bezirksamt einreichen", owner: "Planung, Frau Kaya", due: "15. Jan.", status: "done" },
          { action: "Ausschreibung für den Wartehallenbau", owner: "Einkauf", due: "28. Feb.", status: "in progress" },
          { action: "Anwohner über die Bauzeit informieren", owner: "Pressestelle", due: "März" },
          { action: "Fahrplan und Haltestellenaushang anpassen", owner: "Betrieb", due: "KW 14" },
        ],
        asOf: "8. Januar 2027",
        labels: { owner: "Zuständig", due: "Fällig", open: "Offen", inProgress: "In Arbeit", done: "Erledigt", statusOn: "Stand:" },
      },
    },
    {
      label: "most-and-longest",
      fill: {
        headline: "Six things must happen before online booking replaces the phone line <em>in June</em>.",
        items: [
          { action: "Migrate all 14 clinic calendars, including recurring physiotherapy", owner: "Dr. Katarina Wojciechowska", due: "End of January", status: "done" },
          { action: "Connect booking to the regional patient record, read access only", owner: "Integration team, IT", due: "28 February", status: "done" },
          { action: "Test the booking flow with 40 patients over 70, with and without help", owner: "Patient experience team", due: "15 March", status: "in progress" },
          { action: "Train reception staff at every clinic in two half-day sessions", owner: "Nursing directors", due: "Week 14", status: "in progress" },
          { action: "Send letters with the booking link to all 61,000 registered patients", owner: "Communications office", due: "Week 18", status: "open" },
          { action: "Switch the phone line to a message that points to the booking site", owner: "Operations, Tomasz Nowak", due: "Before 1 June", status: "open" },
        ],
        asOf: "14 February 2027",
        reveal: "click",
      },
    },
  ],
  title: (fill) =>
    fill.headline
      ? fill.headline.replace(/<[^>]+>/g, "")
      : `${fill.labels?.heading ?? WORDS.heading}: ${fill.items.map((i) => i.action).join("; ")}`,
  render: (fill) => {
    const click = fill.reveal === "click";
    const words = { ...WORDS, ...Object.fromEntries(Object.entries(fill.labels ?? {}).filter(([, v]) => v)) };
    const used = STATUSES.filter((s) => fill.items.some((i) => i.status === s));
    const hasOwner = fill.items.some((i) => i.owner);
    const hasDue = fill.items.some((i) => i.due);
    const glyph = (s: Status) => `<i class="t-g ${CLASS[s]}"></i>`;
    const headText = fill.headline?.replace(/<[^>]+>/g, "") ?? words.heading;
    const long = headText.length > 64;
    const ownerLen = Math.max(0, ...fill.items.map((i) => i.owner?.length ?? 0));
    const dueLen = Math.max(0, ...fill.items.map((i) => i.due?.length ?? 0));
    const keyItems = [
      ...(used.length > 1 ? used.map((s) => `<span>${glyph(s)}${text(words[WORD_OF[s]])}</span>`) : []),
      ...(fill.asOf ? [`<span class="t-asof">${text(words.statusOn)} ${text(fill.asOf)}</span>`] : []),
    ];
    const keyW =
      (used.length > 1 ? used.reduce((w, s) => w + labelW(words[WORD_OF[s]]) + 30 + 36, 0) : 0) +
      (fill.asOf ? labelW(`${words.statusOn} ${fill.asOf}`) + 72 : 0);
    const hasHeader = hasOwner || hasDue || keyItems.length > 0;
    const fits = (s: (typeof STEPS)[number]) => {
      const ownerW = hasOwner ? Math.min(380, Math.max(ownerLen * s.meta * 0.5, labelW(words.owner)) + 56) : 0;
      const dueW = hasDue ? Math.max(dueLen * s.meta * 0.5, labelW(words.due)) : 0;
      const actW = 1680 - s.act * 1.6 - ownerW - dueW - 64;
      const headSize = long ? s.head * 0.84 : s.head;
      let h = lines(headText, 1560, headSize) * headSize * 1.06 + s.gap;
      h += hasHeader ? Math.max(1, Math.ceil(keyW / (actW + s.act * 1.6))) * 26 + 18 : 2;
      for (const it of fill.items) {
        const act = lines(it.action, actW, s.act) * s.act * 1.2;
        const own = it.owner ? lines(it.owner, ownerW - 56, s.meta) * s.meta * 1.3 : 0;
        h += Math.max(act, own) + 2 * s.pad + 3;
      }
      return h <= 760;
    };
    const size = STEPS.find(fits) ?? STEPS[STEPS.length - 1];
    const rows = fill.items
      .map(
        (item, i) =>
          `<li class="t-row ${CLASS[item.status]}"${click ? ` data-anim="rise" data-duration="600ms"${step(fill.reveal, i + 1)} data-focus="${i + 1}"` : ""}><span class="t-st" role="img" aria-label="${attr(words[WORD_OF[item.status]])}">${glyph(item.status)}</span><p class="t-act">${text(item.action)}</p>${item.owner ? `<p class="t-own">${text(item.owner)}</p>` : ""}${item.due ? `<p class="t-due">${text(item.due)}</p>` : ""}</li>`,
      )
      .join("");
    const cols = hasHeader
      ? `<div class="t-row t-cols" data-anim="fade" data-delay="380ms" data-duration="500ms"><div class="t-key">${keyItems.join("")}</div>${hasOwner ? `<span class="t-own">${text(words.owner)}</span>` : ""}${hasDue ? `<span class="t-due">${text(words.due)}</span>` : ""}</div>`
      : "";
    return `${scopedStyle(css)}
<div class="${cls("content", "t-next-steps", size.c, long && "is-long")}">
  <h2 class="h2 t-head" data-anim="mask-up" data-duration="820ms">${fill.headline ? rich(fill.headline) : text(words.heading)}</h2>
  <div class="fill t-table">
    ${cols}
    <i class="t-rule" aria-hidden="true" data-anim="grow-x" data-duration="1000ms" data-delay="220ms"></i>
    <ol class="rules t-items"${click ? " data-focus-group" : ` data-stagger="${Math.round(Math.min(90, 360 / Math.max(1, fill.items.length - 1)))}ms" data-anim-children="rise" data-duration="700ms" data-delay="500ms"`}>${rows}</ol>
  </div>
</div>`;
  },
});
