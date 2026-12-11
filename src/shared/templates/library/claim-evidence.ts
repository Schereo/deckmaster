import { z } from "zod";
import { cls, defineTemplate, line, reveal, rich, richLine, scopedStyle, step, text } from "../kit.js";

/** Words as the presenter counts them: punctuation touching a tag belongs to its word. */
const wordCount = (html: string) => html.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "").split(/\s+/).filter(Boolean).length;

const css = `
.t-claim-evidence .split { grid-template-columns: 6fr 5fr; gap: 128px; align-items: center; }
.t-claim-evidence .t-claim { font-size: 76px; line-height: 1.06; max-width: none; }
.t-claim-evidence .rules { --dm-focus-dim: 0.38; }
.t-claim-evidence .t-context { margin-top: 36px; max-width: 760px; font-size: 28px; }
.t-claim-evidence .rules > li { position: relative; padding: 30px 0 30px 0; }
.t-claim-evidence .rules > li::before {
  content: ""; position: absolute; left: 0; top: -1px; width: 64px; height: 3px;
  background: var(--dm-accent);
}
.t-claim-evidence .rules strong { font-size: 32px; margin-bottom: 10px; }
.t-claim-evidence .rules p { font-size: 24px; }
.t-claim-evidence.is-long .t-claim { font-size: 60px; line-height: 1.08; }
.t-claim-evidence.is-dense .rules > li { padding: 22px 0; }
.t-claim-evidence.is-dense .rules strong { font-size: 28px; margin-bottom: 6px; }
.t-claim-evidence.is-dense .rules p { font-size: 22px; }
.t-claim-evidence .t-source {
  position: absolute; left: 0; bottom: 0; margin: 0;
  font-size: 18px; letter-spacing: 0.02em; color: var(--dm-ink-3);
}
`;

export default defineTemplate({
  id: "claim-evidence",
  kind: "slide",
  name: "Claim and evidence",
  category: "statement",
  useWhen: "A claim on the left, proven by two to four points on the right.",
  motion: ["entrance", "stagger", "steps", "spotlight"],
  notes:
    "The claim is an .statement h2 (size via .t-claim), the points a .rules list whose accent tick is li::before. Swap the column ratio on .split (6fr 5fr) to give the claim more or less room. Four points switch to the compact .is-dense spacing, a claim over 100 characters to the smaller .is-long size. The claim rises word by word (data-word-stagger set from its length) and is visible from the start; context and points follow in one rise stagger from about 520 ms. With reveal \"click\" the list is a data-focus-group and each point carries data-step and data-focus: it rises on its click and takes the spotlight while earlier points dim to --dm-focus-dim (0.38, on .rules).",
  fill: z.object({
    claim: richLine(150, "The claim as a full sentence; mark the decisive words."),
    context: line(170, "One sentence of context under the claim.").optional(),
    points: z
      .array(
        z.object({
          head: line(52, "The point in a few words."),
          body: line(150, "One sentence that backs it up, with a figure where there is one."),
        }),
      )
      .min(2)
      .max(4)
      .describe("Two to four points that prove the claim, strongest first."),
    source: line(120, 'Where the figures come from; shown after "Source:".').optional(),
    reveal: reveal.describe('"click" reveals one point per click/→ while the claim stays; "auto" shows them with the slide.'),
  }),
  example: {
    claim: "Building permits take 11 weeks because three offices review <em>one after another</em>.",
    context: "Each office waits for the previous sign-off, even when the files do not depend on each other.",
    points: [
      { head: "Six of eleven weeks are waiting", body: "Files sit in a queue between offices for more time than anyone spends reviewing them." },
      { head: "Two thirds need no hand-off", body: "Fire safety and heritage checks rarely change what building control approves." },
      { head: "The tools already allow it", body: "All three offices work in the same case system; only the routing rule is sequential." },
    ],
    source: "Process audit of 412 permits, building department, 2025",
    reveal: "auto",
  },
  variants: [
    {
      label: "fewest",
      fill: {
        claim: "Parallel review cuts the wait <em>in half</em>.",
        points: [
          { head: "Pilot district", body: "Median permit time fell from 11 to 5 weeks over six months." },
          { head: "No extra staff", body: "The same reviewers, working on shared files at the same time." },
        ],
      },
    },
    {
      label: "most-and-longest",
      fill: {
        claim: "Customers who finish onboarding in the first week stay <em>three times as long</em>, and most of them never open the help center at all.",
        context: "Retention by cohort for every account opened between January and June, split by how many setup steps were done in the first seven days.",
        points: [
          { head: "Week-one setup predicts retention", body: "Accounts that connect a data source in their first week are still active after a year in 71 percent of cases." },
          { head: "The second step is where people stop", body: "Almost half of all new accounts never get past inviting a colleague, because the invite needs an admin role." },
          { head: "Help articles do not close the gap", body: "Only 6 percent of stalled accounts open the setup guide, and those who do finish no faster than the rest." },
          { head: "Guided setup works in the pilot", body: "A checklist inside the product raised week-one completion from 38 to 61 percent in a four-week test." },
        ],
        source: "Product analytics, cohorts January to June 2025, n = 18,240 accounts",
        reveal: "click",
      },
    },
  ],
  title: (fill) => fill.claim.replace(/<[^>]+>/g, ""),
  render: (fill) => {
    const click = fill.reveal === "click";
    // Hero: the claim word by word from 80 ms; context and points follow in one stagger from ~520 ms.
    const claim = rich(fill.claim);
    const n = wordCount(claim);
    const pace = Math.min(60, Math.max(22, Math.round(480 / Math.max(1, n - 1))));
    // Click: each point rises on its click and takes the spotlight; earlier points step back.
    const points = fill.points
      .map(
        (p, i) =>
          `<li${click ? ` data-anim="rise" data-duration="640ms"${step(fill.reveal, i + 1)} data-focus="${i + 1}"` : ""}><strong>${text(p.head)}</strong><p>${text(p.body)}</p></li>`,
      )
      .join("");
    const pointsAt = fill.context ? 600 : 520;
    const sourceAt = click ? 760 : pointsAt + fill.points.length * 80 + 200;
    return `${scopedStyle(css)}
<div class="${cls("content", "t-claim-evidence", fill.points.length > 3 && "is-dense", fill.claim.length > 100 && "is-long")}">
  <div class="split">
    <div>
      <h2 class="statement t-claim" data-anim="words" data-word-stagger="${pace}ms" data-delay="80ms" data-duration="760ms">${claim}</h2>
      ${fill.context ? `<p class="sub t-context" data-anim="fade-up" data-delay="520ms" data-duration="640ms">${text(fill.context)}</p>` : ""}
    </div>
    <ul class="rules"${click ? " data-focus-group" : ` data-stagger="80ms" data-anim-children="rise" data-delay="${pointsAt}ms" data-duration="820ms"`}>${points}</ul>
  </div>
  ${fill.source ? `<p class="t-source" data-anim="fade" data-delay="${sourceAt}ms">Source: ${text(fill.source)}</p>` : ""}
</div>`;
  },
});
