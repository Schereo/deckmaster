import { z } from "zod";
import { attr, cls, defineTemplate, image, line, rich, richLine, scopedStyle, step, text } from "../kit.js";

/** Shared by every layout: faces, monograms and the three caption levels. */
const BASE = `
.t-team .t-head { max-width: 1320px; }
.t-team .t-ph { border-radius: var(--dm-radius); overflow: hidden; }
.t-team .t-ph img { display: block; width: 100%; height: 100%; object-fit: cover; object-position: 50% 30%; }
.t-team .t-mono {
  display: flex; align-items: center; justify-content: center; line-height: 1;
  background: color-mix(in srgb, var(--dm-accent) 10%, var(--dm-bg));
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--dm-accent) 20%, transparent);
  font-family: var(--dm-display-font); font-weight: 400; letter-spacing: -0.02em; color: var(--dm-accent);
}
.t-team .t-name { display: block; font-size: 28px; line-height: 1.2; font-weight: 700; color: var(--dm-ink); text-wrap: balance; }
.t-team .t-role {
  display: block; font-size: 18px; line-height: 1.35; font-weight: 700;
  letter-spacing: 0.08em; text-transform: uppercase; color: var(--dm-ink-3); text-wrap: balance;
}
.t-team .t-focus { margin: 0; font-size: 22px; line-height: 1.4; color: var(--dm-ink-2); text-wrap: pretty; }
`;

/** The lead, large on the left. */
const LEAD = `
.t-team .t-grid { height: 100%; display: grid; grid-template-columns: 460px minmax(0, 1fr); column-gap: 96px; }
.t-team .t-lead { display: flex; flex-direction: column; min-height: 0; }
.t-team .t-lead .t-ph { flex: 1; min-height: 0; }
.t-team .t-lead .t-mono { font-size: 150px; }
.t-team .t-lead .t-cap { position: relative; margin-top: 28px; padding-top: 24px; border-top: 1px solid var(--dm-line); }
.t-team .t-lead .t-cap::before { content: ""; position: absolute; left: 0; top: -2px; width: 64px; height: 3px; background: var(--dm-accent); }
.t-team .t-lead .t-name { font-size: 38px; }
.t-team .t-lead .t-role { margin-top: 8px; }
.t-team .t-lead .t-focus { margin-top: 12px; }
.t-team .t-side { display: flex; flex-direction: column; min-width: 0; }
.t-team .t-side .t-head { font-size: 56px; margin-bottom: 28px; }
.t-team:is(.is-n4, .is-n5, .is-n6) .t-side .t-head { font-size: 48px; }
`;

/** Hairline rows with a square face; the thumbnail shrinks as rows are added. */
const ROSTER = `
.t-team .t-roster { --thumb: 240px; --pad: 20px; margin-top: auto; }
.t-team.no-head .t-roster { margin-block: auto; }
.t-team .t-roster.r2 { --thumb: 200px; }
.t-team .t-roster.r3 { --thumb: 140px; }
.t-team .t-roster.r4 { --thumb: 104px; --pad: 16px; }
.t-team .t-roster.r5 { --thumb: 92px; --pad: 12px; }
.t-team .t-roster.r6 { --thumb: 88px; --pad: 12px; }
.t-team.no-head .t-roster.r1 { --thumb: 280px; }
.t-team.no-head .t-roster.r2 { --thumb: 240px; }
.t-team.no-head .t-roster.r3 { --thumb: 200px; }
.t-team:is(.no-head, .is-split) .t-roster.r4 { --thumb: 136px; --pad: 20px; }
.t-team:is(.no-head, .is-split) .t-roster.r5 { --thumb: 104px; --pad: 16px; }
.t-team .t-roster > li { display: flex; align-items: center; gap: 36px; padding: var(--pad) 0; }
.t-team .t-roster .t-ph { flex: none; width: var(--thumb); height: var(--thumb); }
.t-team .t-roster .t-mono { font-size: calc(var(--thumb) * 0.36); }
.t-team .t-roster .t-line { margin: 0; display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 20px; row-gap: 2px; }
.t-team .t-roster .t-name { font-size: 30px; }
.t-team .t-roster .t-focus { margin-top: 6px; }
.t-team :is(.r1, .r2, .r3) .t-name { font-size: 34px; }
.t-team :is(.r1, .r2, .r3) .t-focus { margin-top: 8px; font-size: 24px; }
`;

/** A team of equals with a headline: headline left, roster right. */
const SPLIT = `
.t-team .t-split { height: 100%; display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); column-gap: 112px; align-items: center; }
.t-team .t-split .t-head { font-size: 60px; }
.t-team .t-split .t-roster { margin: 0; }
`;

/** A team of equals without a headline: the roster in two columns. */
const DIRECTORY = `
.t-team .t-roster.is-cols { display: grid; grid-template-columns: 1fr 1fr; grid-auto-flow: column; grid-template-rows: repeat(3, auto); column-gap: 112px; }
.t-team.is-n4 .t-roster.is-cols { grid-template-rows: repeat(2, auto); }
.t-team .t-roster.is-cols > li { border-top: 0; border-bottom: 1px solid var(--dm-line); }
.t-team .t-roster.is-cols > li:first-child, .t-team.is-n4 .t-roster.is-cols > li:nth-child(3),
.t-team:is(.is-n5, .is-n6) .t-roster.is-cols > li:nth-child(4) { border-top: 1px solid var(--dm-line); }
`;

/** Two or three equals in a row; the headline stands on the same hairline as the people. */
const BAND = `
.t-team .t-band { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-rows: auto auto; column-gap: 112px; }
.t-team .t-band > .t-head { grid-area: 1 / 1; align-self: end; font-size: 60px; }
.t-team .t-floor { grid-area: 2 / 1; margin: 24px -112px 0 0; border-top: 1px solid var(--dm-line); }
.t-team.no-head .t-band { grid-template-columns: auto; justify-content: center; }
.t-team .t-people {
  --w: 330px; --gap: 48px; list-style: none; margin: 0; padding: 0; grid-column: -2; grid-row: 1 / 3;
  display: grid; grid-template-rows: subgrid; grid-template-columns: repeat(2, var(--w)); column-gap: var(--gap);
}
.t-team.is-n3 .t-people { --w: 290px; --gap: 40px; grid-template-columns: repeat(3, var(--w)); }
.t-team.is-n3 .t-band > .t-head { font-size: 52px; }
.t-team.is-n3:not(.no-head) .t-band { column-gap: 96px; }
.t-team.is-n3:not(.no-head) .t-floor { margin-right: -96px; }
.t-team.is-n3:not(.no-head) .t-people { --w: 280px; --gap: 36px; }
.t-team.no-head .t-people { --w: 400px; --gap: 56px; }
.t-team.no-head.is-n3 .t-people { --w: 360px; --gap: 48px; }
.t-team .t-people > li { grid-row: 1 / 3; display: grid; grid-template-rows: subgrid; }
.t-team .t-people .t-ph { align-self: end; aspect-ratio: 4 / 5; }
.t-team .t-people .t-mono { font-size: calc(var(--w) * 0.3); }
.t-team .t-people .t-cap {
  margin: 24px calc(-1 * var(--gap)) 0 0; padding: 20px var(--gap) 0 0; border-top: 1px solid var(--dm-line);
}
.t-team .t-people > li:last-child .t-cap { margin-right: 0; padding-right: 0; }
.t-team .t-people .t-role { margin-top: 8px; }
.t-team .t-people .t-focus { margin-top: 10px; }
`;

const NUMBER_WORDS = ["", "one", "two", "three", "four", "five", "six"];

/** The words of a rich string without markup; a <br> counts as a space. */
const plain = (value: string) => value.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "");

/** First letters of the first and last name, skipping titles such as "Dr.". */
function initials(name: string): string {
  const words = name.split(/\s+/).filter((w) => w && !w.endsWith(".") && /\p{L}/u.test(w));
  if (!words.length) return Array.from(name.trim())[0] ?? "";
  const first = Array.from(words[0])[0];
  const last = words.length > 1 ? Array.from(words[words.length - 1])[0] : "";
  return (first + last).toUpperCase();
}

const person = z.object({
  name: line(36, "Full name, as the person wants to be named."),
  role: line(44, "Role or title in a few words."),
  portrait: image("A head-and-shoulders photo; without one the slide shows the initials.").optional(),
  focus: line(64, "One line on what this person owns or brings.").optional(),
  lead: z.boolean().optional().describe("true for the one person who leads: shown large, beside the others."),
});
type Person = z.output<typeof person>;

/** A face: the portrait, or initials on an accent tint. `imgAttrs` go on the photo inside the frame. */
function face(p: Person, attrs = "", imgAttrs = ""): string {
  return p.portrait
    ? `<div class="t-ph"${attrs}><img src="${attr(p.portrait)}" alt="${attr(p.name)}"${imgAttrs}></div>`
    : `<div class="t-ph t-mono" aria-hidden="true"${attrs}>${text(initials(p.name))}</div>`;
}

/** A large face's entrance: the frame opens upward while the photo settles inside it (faster on a click). */
function portrait(p: Person, ms: number, click: boolean): string {
  return face(
    p,
    ` data-anim="clip-up" data-delay="${ms}ms" data-duration="${click ? 600 : 1000}ms"`,
    ` data-anim="zoom-in" data-delay="${ms}ms" data-duration="${click ? 650 : 1400}ms"`,
  );
}

function focus(p: Person): string {
  return p.focus ? `<p class="t-focus">${text(p.focus)}</p>` : "";
}

export default defineTemplate({
  id: "team",
  kind: "slide",
  name: "Team",
  category: "people",
  useWhen: "The two to six people behind a project: faces, names, roles, and who leads.",
  motion: ["entrance", "stagger", "steps"],
  notes:
    "The fill picks one of three compositions: with a lead, .has-lead sets the lead large on the left (the 460px column of .t-grid) and everyone else in a hairline roster beside the headline; without a lead, two or three people stand in a row (.t-people) on the hairline the headline also stands on (.t-floor), and four to six form a roster beside the headline (.t-split) or a two-column directory without one. Roster thumbnails are sized by --thumb per row count (.r1 to .r6), band portraits by --w and --gap on .t-people; change those rather than the grids. A person without a portrait gets .t-mono initials on an accent tint; otherwise the one accent marks only the lead's caption tick and <em> in the headline. Large portraits (the lead, a row of two or three) open upward (clip-up on .t-ph) while the photo settles inside (zoom-in on the img), and roster rows rise in one quick stagger. The lead is always shown and introduced first; with reveal \"click\" each person carries data-step in that order while the headline stays visible.",
  fill: z.object({
    headline: richLine(120, "What this team stands for or delivers, as a full sentence of up to 100 characters.")
      .refine((v) => plain(v).length <= 100, "Keep the headline to 100 characters of text.")
      .optional(),
    people: z
      .array(person)
      .min(2)
      .max(6)
      .refine((list) => list.filter((p) => p.lead).length <= 1, "Mark at most one person as lead.")
      .describe("Two to six people, in the order they should be introduced."),
    reveal: z
      .enum(["auto", "click"])
      .default("auto")
      .describe('"click" introduces one person per click while presenting; "auto" shows the team with the slide.'),
  }),
  example: {
    headline: "One person from each office runs the pilot, so <em>no file waits</em> for a hand-off.",
    people: [
      {
        name: "Renate Albers",
        role: "Head of Building Control",
        portrait: "assets/sample-portrait.svg",
        focus: "Owns the routing rule and the pilot budget.",
        lead: true,
      },
      {
        name: "Jonas Petersen",
        role: "Case Officer",
        portrait: "assets/sample-portrait-2.svg",
        focus: "Runs the shared review queue day to day.",
      },
      {
        name: "Lena Brandt",
        role: "Fire Safety Reviewer",
        focus: "Reviews alongside building control, not after it.",
      },
    ],
    reveal: "auto",
  },
  variants: [
    {
      label: "two-no-lead",
      fill: {
        headline: "Two founders, one rule: every permit file has <em>one owner</em>.",
        people: [
          { name: "Jonas Petersen", role: "Co-founder, Product", portrait: "assets/sample-portrait-2.svg" },
          { name: "Lena Brandt", role: "Co-founder, Operations" },
        ],
      },
    },
    {
      label: "three-no-lead-longest",
      fill: {
        headline: "Three reviewers who used to work in sequence now open every file <em>on the same morning</em>.",
        people: [
          { name: "Konstantin Wolff-Brenner", role: "Case Officer, Building Control and Planning", portrait: "assets/sample-portrait.svg", focus: "Runs the shared review queue and answers applicants directly." },
          { name: "Lena Brandt", role: "Fire Safety Reviewer", focus: "Reviews alongside building control, not after it." },
          { name: "Jonas Petersen", role: "Heritage Office", portrait: "assets/sample-portrait-2.svg", focus: "Flags listed buildings on the first day." },
        ],
        reveal: "click",
      },
    },
    {
      label: "three-plain",
      fill: {
        people: [
          { name: "Renate Albers", role: "Building Control", portrait: "assets/sample-portrait.svg" },
          { name: "Jonas Petersen", role: "Case Officer", portrait: "assets/sample-portrait-2.svg" },
          { name: "Lena Brandt", role: "Fire Safety" },
        ],
      },
    },
    {
      label: "four-lead-longest",
      fill: {
        headline: "Four people from three offices share one queue, and each of them can <em>approve a file on their own</em>.",
        people: [
          { name: "Prof. Dr. Miriam Okonkwo-Hartmann", role: "Programme Lead, Permit Modernisation Office", portrait: "assets/sample-portrait.svg", focus: "Sets the routing rules and reports to the council every month.", lead: true },
          { name: "Jonas Petersen", role: "Case Officer, Building Control and Planning", portrait: "assets/sample-portrait-2.svg", focus: "Runs the shared review queue and answers applicants directly." },
          { name: "Lena Brandt", role: "Fire Safety Reviewer", focus: "Reviews alongside building control, not after it." },
          { name: "Konstantin Wolff-Brenner", role: "Applicant Desk", focus: "Turns incomplete files around within two days and calls back." },
        ],
      },
    },
    {
      label: "five-lead",
      fill: {
        headline: "Five people from four offices now share one queue, and each of them can <em>approve a file on their own</em>.",
        people: [
          { name: "Renate Albers", role: "Head of Building Control", portrait: "assets/sample-portrait.svg", focus: "Owns the routing rule and the pilot budget.", lead: true },
          { name: "Jonas Petersen", role: "Case Officer, Building Control and Planning", portrait: "assets/sample-portrait-2.svg", focus: "Runs the shared review queue and answers applicants directly." },
          { name: "Lena Brandt", role: "Fire Safety Reviewer", focus: "Reviews alongside building control, not after it." },
          { name: "Tobias Krüger", role: "Heritage Office", focus: "Flags listed buildings on the first day." },
          { name: "Konstantin Wolff-Brenner", role: "Applicant Desk", focus: "Turns incomplete files around within two days and calls back." },
        ],
      },
    },
    {
      label: "six-lead-longest",
      fill: {
        headline:
          "Six people from four offices now share one queue, and each of them can <em>approve a file on their own</em>.",
        people: [
          { name: "Jonas Petersen", role: "Case Officer, Building Control and Planning", portrait: "assets/sample-portrait-2.svg", focus: "Runs the shared review queue and answers applicants directly." },
          {
            name: "Prof. Dr. Miriam Okonkwo-Hartmann",
            role: "Programme Lead, Permit Modernisation Office",
            portrait: "assets/sample-portrait.svg",
            focus: "Sets the routing rules and reports to the council every month.",
            lead: true,
          },
          { name: "Lena Brandt", role: "Fire Safety Reviewer", focus: "Reviews alongside building control, not after it." },
          { name: "Tobias Krüger", role: "Heritage Office", focus: "Flags listed buildings on the first day." },
          { name: "Aylin Demir", role: "Data and Reporting", focus: "Times every file from submission to decision." },
          { name: "Konstantin Wolff-Brenner", role: "Applicant Desk", focus: "Turns incomplete files around within two days." },
        ],
        reveal: "click",
      },
    },
    {
      label: "six-no-lead",
      fill: {
        headline: "The review desk is six people, and any two of them can <em>sign off a file</em> without a meeting.",
        people: [
          { name: "Konstantin Wolff-Brenner", role: "Applicant Desk", portrait: "assets/sample-portrait.svg", focus: "Turns incomplete files around within two days." },
          { name: "Jonas Petersen", role: "Case Officer, Building Control and Planning", portrait: "assets/sample-portrait-2.svg", focus: "Runs the shared review queue and answers applicants directly." },
          { name: "Lena Brandt", role: "Fire Safety", focus: "Reviews alongside building control, not after it." },
          { name: "Tobias Krüger", role: "Heritage Office" },
          { name: "Aylin Demir", role: "Data and Reporting", focus: "Times every file from submission to decision." },
          { name: "Sven Ohlsen", role: "Structural Engineering" },
        ],
      },
    },
    {
      label: "four-lead-no-headline",
      fill: {
        people: [
          { name: "Jonas Petersen", role: "Case Officer", portrait: "assets/sample-portrait-2.svg" },
          { name: "Renate Albers", role: "Head of Building Control", focus: "Owns the routing rule and the pilot budget.", lead: true },
          { name: "Lena Brandt", role: "Fire Safety", portrait: "assets/sample-portrait.svg" },
          { name: "Tobias Krüger", role: "Heritage Office" },
        ],
      },
    },
    {
      label: "two-lead-no-headline",
      fill: {
        people: [
          { name: "Jonas Petersen", role: "Case Officer", focus: "Runs the shared review queue day to day." },
          { name: "Renate Albers", role: "Head of Building Control", portrait: "assets/sample-portrait.svg", focus: "Owns the routing rule and the pilot budget.", lead: true },
        ],
      },
    },
    {
      label: "six-plain",
      fill: {
        people: [
          { name: "Renate Albers", role: "Building Control", focus: "Routing rule and budget." },
          { name: "Jonas Petersen", role: "Case Officer", portrait: "assets/sample-portrait-2.svg", focus: "Runs the shared queue." },
          { name: "Lena Brandt", role: "Fire Safety" },
          { name: "Tobias Krüger", role: "Heritage Office" },
          { name: "Aylin Demir", role: "Data and Reporting" },
          { name: "Konstantin Wolff-Brenner", role: "Applicant Desk", focus: "Turns incomplete files around within two days." },
        ],
      },
    },
  ],
  title: (fill) => {
    if (fill.headline) return plain(fill.headline);
    const lead = fill.people.find((p) => p.lead);
    const count = NUMBER_WORDS[fill.people.length];
    if (lead) return `${lead.name} leads a team of ${count}.`;
    const names = fill.people.map((p) => p.name);
    return `A team of ${count}: ${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}.`;
  },
  render: (fill) => {
    const click = fill.reveal === "click";
    const n = fill.people.length;
    const lead = fill.people.find((p) => p.lead);
    // Always without delay: a waiting mask-up would show the tips of tall glyphs under its box.
    const head = fill.headline ? `<h2 class="h2 t-head" data-anim="mask-up" data-duration="820ms">${rich(fill.headline)}</h2>` : "";
    // Roster rows rise in one quick stagger, or one per click.
    const stagger = (delay: number) =>
      click ? "" : ` data-stagger="80ms" data-anim-children="rise" data-duration="760ms" data-delay="${delay}ms"`;
    const one = (i: number) => (click ? ` data-anim="rise" data-duration="560ms"${step(fill.reveal, i)}` : "");
    // A large face on a click: the step itself only fades, its portrait and caption bring the motion.
    const held = (i: number) => (click ? ` data-anim="fade" data-duration="240ms"${step(fill.reveal, i)}` : "");
    const caption = (ms: number) => ` data-anim="fade-up" data-delay="${click ? 140 : ms}ms"${click ? ' data-duration="460ms"' : ""}`;
    const root = (...extra: Array<string | false>) => cls("content", "t-team", `is-n${n}`, !fill.headline && "no-head", ...extra);
    const roster = (list: Person[], first: number, delay: number, cols = false) =>
      `<ul class="${cls("rules", "t-roster", `r${cols ? Math.ceil(list.length / 2) : list.length}`, cols && "is-cols")}"${stagger(delay)}>${list
        .map(
          (p, i) =>
            `<li${one(first + i)}>${face(p)}<div class="t-cap"><p class="t-line"><strong class="t-name">${text(p.name)}</strong><span class="t-role">${text(p.role)}</span></p>${focus(p)}</div></li>`,
        )
        .join("")}</ul>`;

    if (lead) {
      // The lead stands large on the left; everyone else forms a roster beside the headline.
      // The lead's portrait opens with the headline, its caption follows, then the roster.
      const cap = `<div class="t-cap"${caption(480)}><strong class="t-name">${text(lead.name)}</strong><span class="t-role">${text(lead.role)}</span>${focus(lead)}</div>`;
      return `${scopedStyle(BASE + LEAD + ROSTER)}
<div class="${root("has-lead")}">
  <div class="t-grid">
    <div class="t-lead"${held(1)}>${portrait(lead, 0, click)}${cap}</div>
    <div class="t-side">
      ${head}
      ${roster(fill.people.filter((p) => p !== lead), 2, 560)}
    </div>
  </div>
</div>`;
    }

    if (n >= 4) {
      // A larger team of equals: the headline carries the left, the roster the right;
      // without a headline the roster runs in two columns.
      return fill.headline
        ? `${scopedStyle(BASE + ROSTER + SPLIT)}
<div class="${root("is-split")}">
  <div class="t-split">
    ${head}
    ${roster(fill.people, 1, 280)}
  </div>
</div>`
        : `${scopedStyle(BASE + ROSTER + DIRECTORY)}
<div class="${root("is-directory")}">
  ${roster(fill.people, 1, 80, true)}
</div>`;
    }

    // Two or three equals stand in one row on a shared hairline: the portraits open one after
    // another while the hairline grows under the headline, then the captions follow.
    const t0 = fill.headline ? 120 : 0;
    const items = fill.people
      .map(
        (p, i) =>
          `<li${held(i + 1)}>${portrait(p, click ? 0 : t0 + i * 120, click)}<div class="t-cap"${caption(t0 + 440 + i * 90)}><strong class="t-name">${text(p.name)}</strong><span class="t-role">${text(p.role)}</span>${focus(p)}</div></li>`,
      )
      .join("");
    return `${scopedStyle(BASE + BAND)}
<div class="${root("is-band")}">
  <div class="fill t-band">
    ${head}${fill.headline ? `<div class="t-floor" aria-hidden="true" data-anim="grow-x" data-delay="200ms" data-duration="1000ms"></div>` : ""}
    <ul class="t-people">${items}</ul>
  </div>
</div>`;
  },
});
