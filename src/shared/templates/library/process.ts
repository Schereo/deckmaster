import { z } from "zod";
import { cls, defineTemplate, line, num, reveal, scopedStyle, step, text } from "../kit.js";

/*
 * A route drawn left to right. The dashed track and hollow rings are the
 * route; the accent line and filled dots are the part already travelled.
 * Titles stand above the rail like station names, details hang below it.
 */
const css = `
.t-process {
  container-type: inline-size; --node: 20px; --gap: max(28px, calc(88px - var(--s) * 9.6px));
  --title: calc(72px - var(--s) * 6.7px); --detail: calc(33px - var(--s) * 2px);
  --track: color-mix(in srgb, var(--dm-ink-3) 85%, transparent); --fr: var(--n); --gaps: calc(var(--n) - 1); --dm-focus-dim: 0.3;
}
.t-process.is-bare { --bare: 1.15; }
.t-process .t-flow {
  list-style: none; margin: 0; padding: 0; display: grid; --g: calc(var(--gap) * var(--gk, 1)); column-gap: var(--g);
  --fit: calc((100cqi - var(--gaps) * var(--g)) / var(--fr) / var(--w) / 0.6);
  grid-template-columns: repeat(var(--n), minmax(0, 1fr)); grid-template-rows: auto auto auto;
}
.t-process .t-step { display: grid; grid-row: span 3; grid-template: subgrid / minmax(0, 1fr); }
.t-process :is(.t-title, .t-end) {
  margin: 0 0 24px; font-family: var(--dm-display-font); font-weight: 800; line-height: 1.1; letter-spacing: -0.015em;
  font-size: max(20px, min(var(--title) * var(--k, 1) * var(--bare, 1), var(--fit))); color: var(--dm-ink);
  text-wrap: balance; overflow-wrap: break-word; align-self: end;
}
.t-process .t-detail {
  margin: 26px 0 0; max-width: 30ch; font-size: max(20px, calc(var(--detail) * var(--k, 1)));
  line-height: 1.4; color: var(--dm-ink-2); text-wrap: pretty; overflow-wrap: break-word;
}
.t-process .t-rail { position: relative; height: var(--node); }
.t-process .t-rail::before, .t-process .t-seg {
  content: ""; position: absolute; top: 50%; height: 4px; margin-top: -2px;
  left: calc(var(--node) + 12px); width: calc(100% + var(--g) - var(--node) - 24px);
}
.t-process .t-rail::before { background: repeating-linear-gradient(90deg, var(--track) 0 7px, transparent 7px 14px) center / 100% 2px no-repeat; }
.t-process .is-last .t-seg, .t-process .is-last .t-rail::before { width: calc(100% + var(--tail, 0px) - var(--node) - 16px); }
.t-process .t-rail::after, .t-process .t-node {
  content: ""; position: absolute; left: 0; top: 0; width: var(--node); height: var(--node); border-radius: 50%;
}
.t-process .t-rail::after { border: 2px solid var(--track); }
.t-process .t-node { background: var(--dm-accent); }
.t-process .t-seg line { stroke: var(--dm-accent); stroke-width: 3; stroke-linecap: round; }
.t-process .t-tip { position: absolute; right: calc(-1 * var(--tail, 0px)); top: 50%; width: 12px; height: 20px; margin-top: -10px; }
.t-process .t-tip polyline { fill: none; stroke: var(--track); stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.t-process .t-tip .t-on { stroke: var(--dm-accent); stroke-width: 3; }
@container (max-width: 1100px) { .t-process .t-flow { --k: 0.72; --gk: 0.6; } }
`;

// Only when a step is marked current: done, current and later steps.
const currentCss = `
.t-process .is-current .t-node::after { content: ""; position: absolute; inset: -6px; border-radius: 50%; border: 2px solid var(--dm-accent); }
.t-process .is-current .t-title { color: var(--dm-accent); }
.t-process .is-current .t-detail { color: var(--dm-ink); }
.t-process .is-next :is(.t-title, .t-detail) { color: var(--dm-ink-3); }
`;

// Only with an outcome: one more, wider column that the rail and its arrow run into, set larger than the steps.
const endCss = `
.t-process.has-end { --fr: calc(var(--n) + 1.5); --gaps: var(--n); }
.t-process.has-end .t-flow { grid-template-columns: repeat(var(--n), minmax(0, 1fr)) minmax(0, 1.5fr); --tail: var(--g); }
.t-process .t-end {
  grid-area: 2 / -2 / span 2; align-self: start; padding-left: 22px; color: var(--dm-accent);
  font-size: max(22px, var(--title) * var(--k, 1) * var(--bare, 1) * var(--end-k, 1.2)); margin: calc(var(--node) / 2 - 0.55em) 0 0;
}
.t-process.has-current .t-end { color: var(--dm-ink); --end-k: 1; }
`;

// Only for five or six steps: in a narrow container they become a vertical list, whose accent line draws downwards (.t-v).
const manyCss = `
.t-process .t-seg .t-v { display: none; }
@container (max-width: 1100px) {
  .t-process.is-many .t-flow { display: block; --k: 0.8; --fit: 100px; }
  .t-process.is-many .t-step { grid-template: auto auto / var(--node) minmax(0, 1fr); column-gap: 22px; padding-bottom: 22px; }
  .t-process.is-many .t-title { grid-area: 1 / 2; align-self: start; margin: 0; }
  .t-process.is-many .t-detail { grid-area: 2 / 2; margin: 6px 0 0; max-width: none; }
  .t-process.is-many .t-rail { grid-area: 1 / 1 / 3; height: auto; margin-top: calc(var(--title) * 0.44 - var(--node) / 2); }
  .t-process.is-many .t-rail::before {
    left: calc(var(--node) / 2 - 2px); width: 4px; height: auto; margin: 0; top: calc(var(--node) + 12px); bottom: -16px;
    background: repeating-linear-gradient(180deg, var(--track) 0 7px, transparent 7px 14px) center / 2px 100% no-repeat;
  }
  .t-process.is-many .t-seg { left: calc(var(--node) / 2 - 2px); width: 4px; margin: 0; top: calc(var(--node) + 12px); height: calc(100% - var(--node) + 4px); }
  .t-process.is-many .t-seg .t-v { display: inline; }
  .t-process.is-many .t-seg .t-h { display: none; }
  .t-process.is-many .t-tip, .t-process.is-many .t-step:last-child .t-seg, .t-process.is-many .t-step:last-child .t-rail::before { display: none; }
  .t-process.is-many .t-end { margin: 0; padding-left: calc(var(--node) + 22px); }
}
`;

const stepSchema = z.object({
  title: line(30, "The step in two to four words, e.g. \"Parallel review\". No numbers: the rail shows the order. A soft hyphen (U+00AD) lets a long compound word break."),
  detail: line(90, "One short sentence: what happens in this step.").optional(),
});

export const processFill = z.object({
  steps: z.array(stepSchema).min(3).max(6).describe("Three to six steps in the order they happen."),
  current: z
    .number()
    .int()
    .min(0)
    .max(5)
    .optional()
    .describe("Zero-based index of the step happening now (0 = first). Earlier steps read as done, later ones are dimmed. Leave out for a process without a position."),
  reveal: reveal.describe('"click" draws the rail on to the next step with each click/→; "auto" draws it through with the slide.'),
});

export type ProcessFill = z.output<typeof processFill>;

export interface ProcessOptions {
  /** A short result the rail runs into: an extra column after the arrow, set like a title in the accent. */
  outcome?: string;
  /** Milliseconds before the rail starts drawing (to let a headline land first). */
  start?: number;
  /** Leaves out the vertical list for narrow containers, for a slide that always gives the rail full width. */
  wideOnly?: boolean;
}

// One beat per step on the auto-mode clock: the line takes one beat from node to node,
// so the whole route is travelled in about a second, whatever the step count.
const beatFor = (n: number) => Math.round(Math.min(300, Math.max(170, 1000 / n)));
// Click mode: the line reaches the next node in SEG ms, the node lands just before it ends.
const SEG = 200;
const words = (value: string) => value.split(/\s+/).filter(Boolean).length;

/**
 * When the auto-mode entrance of the flow has landed (ms after the slide starts),
 * so a wrapping slide can bring in a footnote after the payoff, not during it.
 */
export function processSettlesAt(steps: number, options: ProcessOptions = {}): number {
  const t0 = options.start ?? 100;
  const beat = beatFor(steps);
  const lastDetail = t0 + (steps - 1) * beat + 100 + 600;
  const outcome = options.outcome?.trim();
  return outcome ? Math.max(lastDetail, t0 + steps * beat - 40 + words(outcome) * 40 + 600) : lastDetail;
}

/** The process block; slides that wrap it pass `outcome` to end the rail in a result. */
export function renderProcess(fill: ProcessFill, options: ProcessOptions = {}): string {
  const n = fill.steps.length;
  const click = fill.reveal === "click";
  const current = fill.current === undefined ? -1 : Math.min(fill.current, n - 1);
  const travelled = (i: number) => current < 0 || i <= current;
  const outcome = options.outcome?.trim();
  const t0 = options.start ?? 100;
  const beat = beatFor(n);
  const tailStep = n + (outcome ? 1 : 0);
  const vertical = n > 4 && !options.wideOnly;

  // Timing of an element: in auto mode a delay on the shared clock, in click mode a step plus a delay within it.
  const at = (stepNo: number, autoMs: number, clickMs: number) =>
    click ? `${step("click", stepNo)} data-delay="${num(clickMs, 0, 5000, 0)}ms"` : ` data-delay="${num(t0 + autoMs, 0, 9000, 0)}ms"`;
  // Click mode: each click spotlights the text it brings; the rail and its dots stay lit.
  const focus = (stepNo: number) => (click ? ` data-focus="${stepNo}"` : "");

  const items = fill.steps
    .map((s, i) => {
      const arrive = i * beat;
      // In click mode a step with an incoming accent line waits for it to arrive.
      const lead = i > 0 && travelled(i) ? SEG - 30 : 0;
      const state = current < 0 ? "" : i < current ? "is-done" : i === current ? "is-current" : "is-next";
      const last = i === n - 1;
      // The accent line leaving this node: towards the next node, or for the last one towards the end.
      const segOn = last ? current < 0 : i < current || current < 0;
      const segStep = last ? tailStep : i + 2;
      const segClick = last && !outcome ? lead + 60 : 0;
      const segMs = click ? (last ? SEG + 40 : SEG) : last ? beat + 80 : beat;
      const draw = ` data-anim="draw" data-ease="linear" data-duration="${segMs}ms"${at(segStep, arrive, segClick)}`;
      const seg = segOn
        ? `<svg class="t-seg"><line class="t-h" y1="2" x2="100%" y2="2"${draw}/>${vertical ? `<line class="t-v" x1="2" x2="2" y2="100%"${draw}/>` : ""}</svg>`
        : "";
      const tip = last
        ? `<svg class="t-tip" viewBox="0 0 12 20"><polyline points="2,2 10,10 2,18"/>${
            segOn ? `<polyline class="t-on" points="2,2 10,10 2,18" data-anim="draw" data-duration="240ms"${at(segStep, arrive + beat + 40, segClick + segMs - 20)}/>` : ""
          }</svg>`
        : "";
      // Each dot lands as the line reaches it; the step you are at settles in like a focus pull.
      const node = travelled(i)
        ? `<i class="t-node"${i === current ? ' data-anim="zoom-in" data-duration="700ms"' : ' data-anim="pop" data-duration="460ms"'}${at(i + 1, arrive, lead)}></i>`
        : "";
      // The station name rises out of the rail, the detail drops from it.
      return `<li class="${cls("t-step", state, segOn && "has-seg", last && "is-last")}"><h3 class="t-title" data-anim="mask-up" data-duration="${click ? 560 : 640}ms"${at(i + 1, arrive + 30, lead + 30)}${focus(i + 1)}>${text(s.title)}</h3><div class="t-rail" aria-hidden="true">${seg}${tip}${node}</div>${
        s.detail ? `<p class="t-detail" data-anim="fade-down" data-duration="${click ? 480 : 600}ms"${at(i + 1, arrive + 100, lead + 90)}${focus(i + 1)}>${text(s.detail)}</p>` : ""
      }</li>`;
    })
    .join("");

  // The payoff: the line runs into the arrow and the outcome rises word by word behind it.
  const end = outcome
    ? `<li class="t-end" data-anim="words" data-word-stagger="40ms" data-duration="${click ? 560 : 600}ms"${at(tailStep, n * beat - 40, current < 0 ? SEG : 0)}${focus(tailStep)}>${text(outcome)}</li>`
    : "";

  // The longest word in a title caps the title size, so compound words fit their column.
  const longestWord = Math.max(8, ...fill.steps.flatMap((s) => s.title.split(/[\s\u00ad-]+/).map((w) => w.length)));
  const style = scopedStyle(css + (current >= 0 ? currentCss : "") + (outcome ? endCss : "") + (vertical ? manyCss : ""));
  return `${style}
<div class="${cls("t-process", n > 4 && "is-many", fill.steps.every((s) => !s.detail) && "is-bare", current >= 0 && "has-current", outcome && "has-end")}" style="--n:${n};--s:${n + (outcome ? 1 : 0)};--w:${longestWord}">
  <ol class="t-flow">${items}${end}</ol>
</div>`;
}

export default defineTemplate({
  id: "process",
  kind: "block",
  name: "Process flow",
  category: "process",
  useWhen: "Three to six steps on a rail that draws in left to right; can mark the step you are at.",
  motion: ["draw", "stagger", "steps", "spotlight"],
  notes:
    "Each li.t-step has its title above the rail (.t-rail) and an optional detail below; the dashed track and hollow rings are the route, the accent line (svg.t-seg) and filled dots (.t-node) the part travelled, and the last step (.is-last) runs into the arrow (.t-tip). With current set, .is-current gets the accent title, the ring and an ink detail, .is-done stays ink and .is-next keeps only the track and dims to ink-3. Sizes derive from --n and --s on .t-process (both the step count): if you add or remove a step by hand, update both and move .is-last; override --title, --detail, --gap, --node or --track there. Motion: the accent line draws through in about a second, one beat per step, each dot pops as the line reaches it (the current one settles in with zoom-in), the title rises out of the rail (mask-up) and the detail drops from it (fade-down); timing sits in each element's data-delay (auto) or data-step (click), so shift those when you reorder, and with reveal \"click\" each click draws on to the next step and spotlights its text (data-focus, others dim to --dm-focus-dim) while the rail stays lit. Under 1100px of container width type shrinks and five or six steps become a vertical list (.is-many) whose line draws downwards (line.t-v instead of line.t-h in svg.t-seg); never add step numbers, the rail and its arrow carry the order.",
  fill: processFill,
  example: {
    steps: [
      { title: "Feature freeze", detail: "From Monday only bug fixes merge into the release branch." },
      { title: "Internal beta", detail: "Staff run the build for five days and report what breaks." },
      { title: "Staged rollout", detail: "One, ten, then fifty percent of users, with crash reports watched daily." },
      { title: "Full release", detail: "Everyone gets the update and the next cycle opens." },
    ],
    current: 2,
    reveal: "auto",
  },
  variants: [
    {
      label: "fewest-no-detail",
      fill: {
        steps: [{ title: "Report" }, { title: "Triage" }, { title: "Fix" }],
      },
    },
    {
      label: "most-and-longest",
      fill: {
        steps: [
          { title: "Application submitted online", detail: "Plans, forms and fees arrive together as one digital case file in the council's portal." },
          { title: "Completeness check", detail: "Missing documents are requested from the applicant by email within three working days." },
          { title: "Parallel specialist review", detail: "Building control, fire safety and heritage read the same file at the same time." },
          { title: "Neighbour consultation", detail: "Adjoining owners get four weeks to comment; every objection goes to the case officer." },
          { title: "Consolidated decision", detail: "One case officer merges every opinion into a single notice with all conditions." },
          { title: "Permit issued", detail: "The signed permit and stamped plans go out by post and to the applicant's portal." },
        ],
        current: 3,
        reveal: "click",
      },
    },
    {
      label: "five-click",
      fill: {
        steps: [
          { title: "Discovery", detail: "Interview twelve customers who cancelled last quarter." },
          { title: "Prototype", detail: "Paper sketches first, then a clickable flow." },
          { title: "Usability test", detail: "Five sessions per round, fixes between rounds." },
          { title: "Build", detail: "Two sprints behind a feature flag." },
          { title: "Launch" },
        ],
        reveal: "click",
      },
    },
  ],
  render: (fill) => renderProcess(fill),
});
