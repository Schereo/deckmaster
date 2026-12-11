import { z } from "zod";
import { cls, defineTemplate, line, reveal, rich, richLine, scopedStyle, text } from "../kit.js";
import { renderTimeline, timelineClock, timelineFill } from "./timeline.js";

const css = `
.t-milestones .t-claim { padding-top: 6px; font-size: 64px; line-height: 1.06; max-width: 1480px; }
.t-milestones .t-claim em { white-space: nowrap; }
.t-milestones.is-short .t-claim { font-size: 80px; line-height: 1.04; }
.t-milestones.is-long .t-claim { font-size: 54px; line-height: 1.08; }
.t-milestones .t-stage { flex: 1; min-height: 0; display: flex; flex-direction: column; justify-content: center; padding: 48px 0; }
.t-milestones .t-note { margin: 0; max-width: 1500px; font-size: 22px; line-height: 1.4; color: var(--dm-ink-3); }
`;

const plain = (value: string) => value.replace(/<[^>]+>/g, "");

export default defineTemplate({
  id: "milestones",
  kind: "slide",
  name: "Milestones",
  category: "process",
  useWhen: "A claim about timing, proven by three to eight dated milestones with a marker for today.",
  motion: ["entrance", "draw", "stagger", "steps", "spotlight"],
  notes:
    "The headline is an .h2 (.t-claim: 64px; 80px up to 48 characters via .is-short, 54px past 80 via .is-long); the timeline block fills .t-stage, centered in the height that is left, and the footnote sits at the foot as a source line (.t-note). Mark the date or gap the claim is about with <em> and set highlight to the same milestone, so the accent connects headline and axis; put the figure that proves the claim (the original date, the gap) in the footnote. The timeline's own classes and variables (--k for now, --c per milestone, --dl, .is-alt, .is-key) are explained in the timeline block; this slide leaves out its vertical layout because the axis always gets the full width. The headline masks up as one piece and its first <em> gets a marker sweep (data-anim=\"highlight\") the moment the highlighted milestone (or the last one) lands on the axis; with reveal \"click\" the headline, axis and dots arrive with the slide and each click adds one milestone's text and spotlights it.",
  fill: z.object({
    headline: richLine(120, "The claim about timing as a full sentence; mark the date or gap that matters."),
    ...timelineFill.shape,
    reveal: reveal.describe('"click" keeps the headline, axis and dots in place and adds one milestone\'s text per click/→; "auto" shows them with the slide.'),
    footnote: line(140, "One line under the timeline: the source of the dates, or what the plan depends on.").optional(),
  }),
  example: {
    headline: "Line 4 opens five months earlier than planned, in <em>October 2027</em>.",
    items: [
      { date: "Sep 2023", title: "Planning approved", detail: "No appeal filed within the six-week deadline" },
      { date: "Oct 2024", title: "Track laying starts", detail: "Two crews working in from both ends" },
      { date: "Jun 2025", title: "Canal bridge in place", detail: "The 62-meter span was set in one night" },
      { date: "Dec 2026", title: "Night test runs", detail: "Empty trams at line speed until February" },
      { date: "Apr 2027", title: "Drivers certified", detail: "38 drivers trained on the new route" },
      { date: "Oct 2027", title: "Line 4 opens", detail: "Every 7.5 minutes, replacing bus routes 14 and 41" },
    ],
    now: 3,
    highlight: 5,
    footnote: "The approved plan set the opening for March 2028. Source: construction progress report, city transport authority, December 2026",
    reveal: "auto",
  },
  variants: [
    {
      label: "fewest",
      fill: {
        headline: "The archive went digital in <em>three steps</em>.",
        items: [
          { date: "2021", title: "1.2 million files scanned" },
          { date: "2023", title: "Search across all records" },
          { date: "2025", title: "Paper archive closed" },
        ],
      },
    },
    {
      label: "four-single-row",
      fill: {
        headline: "Pupils move into the new building for the <em>2027 school year</em>, as planned.",
        items: [
          { date: "May 2025", title: "Demolition finished", detail: "Old gym and annex cleared in nine weeks" },
          { date: "Feb 2026", title: "Topping-out ceremony", detail: "Shell of all three floors complete" },
          { date: "Mar 2027", title: "Handover to the school", detail: "Furniture and IT installed over Easter" },
          { date: "Aug 2027", title: "First day of school", detail: "640 pupils in 26 classrooms" },
        ],
        now: 1,
        highlight: 3,
        footnote: "Dates after February 2026 are planned. Source: school building office, December 2026",
      },
    },
    {
      label: "most-and-longest",
      fill: {
        headline:
          "The tram line is on schedule for <em>October 2027</em> because every step since the planning approval finished early.",
        items: [
          { date: "September 2023", title: "Planning approval by the state authority", detail: "Two objections were settled and no appeal was filed within the six-week deadline" },
          { date: "February 2024", title: "Utility lines moved out of the street", detail: "Water, gas and fiber were relocated along 3.4 km before any track work began" },
          { date: "October 2024", title: "Track laying starts at the depot end", detail: "Two crews working toward each other from the depot and from the main station" },
          { date: "June 2025", title: "Bridge over the canal lifted into place", detail: "The 62-meter steel span was set in one night while the canal was closed to boats" },
          { date: "March 2026", title: "Overhead lines and substations done", detail: "Both substations were energized and tested by the grid operator in March" },
          { date: "December 2026", title: "Test runs at night with empty trams", detail: "Driving at line speed between 11 pm and 4 am, six nights a week, all winter" },
          { date: "April 2027", title: "Driver training on the finished line", detail: "38 drivers certified on the new route before the timetable change in spring" },
          { date: "October 2027", title: "Opening with the winter timetable", detail: "Line 4 runs every 7.5 minutes from 5 am and replaces bus routes 14 and 41" },
        ],
        now: 5,
        nowLabel: "We are here",
        highlight: 7,
        footnote: "Dates after December 2026 are planned, assuming night tests end in February. Source: progress report, city transport authority, Dec 2026",
        reveal: "click",
      },
    },
  ],
  title: (fill) => plain(fill.headline),
  render: (fill) => {
    const n = fill.items.length;
    const click = fill.reveal === "click";
    // The headline masks up as one piece; the axis sets off while it lands.
    const clock = timelineClock(n, { delay: 250, click });
    // The marked date or gap gets a marker sweep the moment its milestone lands on the axis,
    // so the accent visibly connects claim and axis (without highlight: as the sweep ends).
    const key = fill.highlight === undefined ? n - 1 : Math.min(fill.highlight, n - 1);
    const headline = rich(fill.headline).replace("<em>", `<em data-anim="highlight" data-duration="620ms" data-delay="${clock.reach(key) + 80}ms">`);
    return `${scopedStyle(css)}
<div class="${cls("content", "t-milestones", plain(fill.headline).length <= 48 && "is-short", plain(fill.headline).length > 80 && "is-long")}">
  <h2 class="h2 t-claim" data-anim="mask-up" data-duration="800ms">${headline}</h2>
  <div class="t-stage">${renderTimeline(fill, { delay: 250, wideOnly: true })}</div>
  ${fill.footnote ? `<p class="t-note" data-anim="fade" data-delay="${clock.settled - 150}ms">${text(fill.footnote)}</p>` : ""}
</div>`;
  },
});
