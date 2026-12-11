import { z } from "zod";
import { cls, defineTemplate, line, reveal, rich, richLine, scopedStyle, text } from "../kit.js";
import { processFill, processSettlesAt, renderProcess } from "./process.js";

const css = `
.t-process-steps .t-headline { padding-top: 6px; font-size: 64px; line-height: 1.06; max-width: 1460px; }
.t-process-steps.is-long .t-headline { font-size: 54px; line-height: 1.08; }
.t-process-steps .t-stage { flex: 1; min-height: 0; display: flex; flex-direction: column; justify-content: center; padding: 48px 0 56px; }
.t-process-steps .t-source {
  position: absolute; left: 0; bottom: 0; margin: 0;
  font-size: 18px; letter-spacing: 0.02em; color: var(--dm-ink-3);
}
`;

const fill = z.object({
  headline: richLine(110, "The claim as a full sentence: why this process works or what it changes. Mark the decisive words."),
  ...processFill.shape,
  reveal: reveal.describe('"click" draws the rail on to the next step with each click/→ and gives the outcome a last click of its own; "auto" draws it through with the slide.'),
  outcome: line(48, "What the process produces, in a few words; the rail ends in it, e.g. \"Permit issued in week five\".").optional(),
  source: line(110, 'Where a stated figure comes from; shown after "Source:".').optional(),
});

export default defineTemplate({
  id: "process-steps",
  kind: "slide",
  name: "Process steps",
  category: "process",
  useWhen: "A claim about how something gets done: three to six steps on a rail that runs into the outcome.",
  motion: ["entrance", "draw", "stagger", "steps", "spotlight"],
  notes:
    "Wraps the process block: the headline is an .h2 (.t-headline, 64px; 54px with .is-long above 80 characters) and the block sits vertically centered in .t-stage below it. The outcome is the rail's last column (.t-end, 1.5fr wide): its first line sits on the rail after the arrow, in the accent and 1.2 times the step-title size (--end-k), or in ink at title size while current is set, since it is not reached yet. Without an outcome the arrow simply points onward and the steps get the room. The headline masks up as one piece and the rail sets off while it lands (start 260 ms); the line runs into the arrow and the outcome rises word by word (words), the source fades in as it lands. With reveal \"click\" the headline, source and dashed route stay, each click draws the line to the next step and spotlights its text, and the outcome gets the last click of its own. Restyle the rail through the block's variables on .t-process (--title, --detail, --gap, --node, --track) and keep --n (steps) and --s (steps, plus one with an outcome) in step when you add or remove one.",
  fill,
  example: {
    headline: "The new permit process is fast because the three reviews run <em>side by side</em>.",
    steps: [
      { title: "Online application", detail: "Plans, forms and fees arrive as one digital case file." },
      { title: "Completeness check", detail: "Missing documents are requested within three working days." },
      { title: "Parallel review", detail: "Building control, fire safety and heritage read the file at the same time." },
      { title: "One decision", detail: "A single case officer merges the opinions into one notice." },
    ],
    outcome: "Permit issued in week five, not eleven",
    source: "Pilot district, 214 permits, March to August 2025",
    reveal: "auto",
  },
  variants: [
    {
      label: "fewest",
      fill: {
        headline: "Every bug report gets an owner <em>the same day</em>.",
        steps: [{ title: "Report" }, { title: "Triage" }, { title: "Fix" }],
      },
    },
    {
      label: "most-and-longest",
      fill: {
        headline:
          "Patients leave the ward <em>before noon</em> when discharge planning starts on admission, not on the last day.",
        steps: [
          { title: "Leaving date set at admission", detail: "The ward round agrees an expected date on day one and writes it on the board by the bed." },
          { title: "Medication review", detail: "A pharmacist checks every prescription two days ahead instead of on the final morning." },
          { title: "Transport booked early", detail: "Transport is booked the day before, so nobody waits in a chair until the afternoon." },
          { title: "Discharge letter drafted", detail: "The junior doctor drafts it the evening before; the consultant signs it on the round." },
          { title: "Bed released by 11 am", detail: "Housekeeping is called as the patient leaves; the next patient comes up from emergency." },
          { title: "Follow-up phone call", detail: "A nurse calls each patient within 48 hours about medication, wound care and appointments." },
        ],
        outcome: "Bed free for the next patient before noon, daily",
        source: "Ward audit of 1,180 discharges, medical wards, January to June 2025",
        reveal: "click",
      },
    },
    {
      label: "five-no-outcome",
      fill: {
        headline: "We test with customers <em>before</em> we write production code.",
        steps: [
          { title: "Interviews", detail: "Twelve customers who cancelled last quarter." },
          { title: "Paper prototype", detail: "Sketches first, then a clickable flow." },
          { title: "Usability test", detail: "Five sessions per round, fixes in between." },
          { title: "Build", detail: "Two sprints behind a feature flag." },
          { title: "Launch", detail: "Ten percent of accounts first, then everyone." },
        ],
        current: 3,
      },
    },
  ],
  title: (f) => f.headline.replace(/<[^>]+>/g, ""),
  render: (f) => {
    // The headline masks up as one piece; the rail sets off while it lands and carries the wow.
    const options = { outcome: f.outcome, start: 260, wideOnly: true };
    const flow = renderProcess(f, options);
    // The source is a footnote: as the payoff lands in auto mode, with the headline when the flow waits for clicks.
    const sourceAt = f.reveal === "click" ? 600 : processSettlesAt(f.steps.length, options) - 300;
    return `${scopedStyle(css)}
<div class="${cls("content", "t-process-steps", f.headline.replace(/<[^>]+>/g, "").length > 80 && "is-long")}">
  <h2 class="h2 t-headline" data-anim="mask-up" data-duration="800ms">${rich(f.headline)}</h2>
  <div class="t-stage">${flow}</div>
  ${f.source ? `<p class="t-source" data-anim="fade" data-delay="${sourceAt}ms">Source: ${text(f.source)}</p>` : ""}
</div>`;
  },
});
