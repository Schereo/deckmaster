import { z } from "zod";
import { cls, defineTemplate, line, rich, richLine, scopedStyle, text } from "../kit.js";

const css = `
.t-question { --t-q-size: 88px; --t-a-size: 64px; --t-a-lh: 1.08; --t-offset: 30%; }
.t-question.is-q-l { --t-q-size: 110px; }
.t-question.is-q-s { --t-q-size: 70px; }
.t-question.is-a-xxl { --t-a-size: 168px; --t-a-lh: 1; }
.t-question.is-a-xl { --t-a-size: 116px; --t-a-lh: 1.02; }
.t-question.is-a-l { --t-a-size: 84px; }
.t-question.is-a-s { --t-a-size: 54px; --t-a-lh: 1.12; }
.t-question.is-a-xs { --t-a-size: 46px; --t-a-lh: 1.14; }
.t-question .t-ask { flex: 1; min-height: 0; display: flex; align-items: flex-end; padding-bottom: 60px; }
.t-question .t-q {
  margin: 0; max-width: 1480px; font-family: var(--dm-display-font); font-weight: 400;
  font-size: var(--t-q-size); line-height: 1.06; letter-spacing: -0.025em; color: var(--dm-ink); text-wrap: balance;
}
.t-question .t-q em { font-style: normal; font-weight: 700; }
.t-question .t-qm { color: var(--dm-accent); font-weight: 700; }
.t-question .t-answer { position: relative; min-height: 44%; margin-left: var(--t-offset); padding: 38px 0 8px; }
.t-question .t-line, .t-question .t-rule { position: absolute; left: 0; right: 0; top: 0; height: 2px; background: color-mix(in srgb, var(--dm-ink) 22%, transparent); }
.t-question .t-rule { top: -1px; height: 4px; background: var(--dm-accent); }
.t-question .t-a { max-width: none; font-size: var(--t-a-size); line-height: var(--t-a-lh); letter-spacing: -0.025em; transform-origin: 0 60%; }
.t-question:is(.is-a-xxl, .is-a-xl) .t-a { letter-spacing: -0.035em; }
.t-question.has-lead .t-a { font-weight: 400; }
.t-question.has-lead .t-a em { font-weight: 800; }
.t-question .t-context { margin-top: 24px; max-width: 980px; font-size: 24px; line-height: 1.45; text-wrap: balance; }
.t-question.is-a-xxl .t-context { margin-top: 40px; }
`;

/** Visible text: tags dropped, a <br> counted as the space it stands for. */
const plain = (s: string) => s.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "");

/** Words as the presenter counts them: punctuation touching a tag belongs to its word. */
const wordCount = (html: string) => html.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "").split(/\s+/).filter(Boolean).length;

/** The word-by-word pace that spreads n words over about `spread` ms. */
const paceFor = (n: number, spread: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(spread / Math.max(1, n - 1))));

export default defineTemplate({
  id: "question",
  kind: "slide",
  name: "Question and answer",
  category: "statement",
  useWhen: "Ask the room a question, let it think, then reveal the answer on the next click.",
  motion: ["entrance", "steps", "draw"],
  notes:
    "The question is h2.t-q in the display font at regular weight (its <em> words turn bold, not accent), resting on a hairline .t-line that marks where the answer will land; a closing ? turns accent (span.t-qm). The question rises word by word and the hairline grows once it has landed. The answer block .t-answer starts at --t-offset (30%) and keeps its space while hidden (min-height: 44%), so nothing moves on the click: the accent .t-rule snaps across the hairline (grow-x), the answer p.statement.t-a rises word by word under it (a punchline in the .is-a-xxl tier zooms in from its left edge instead) and .t-context follows, all within about 650 ms. Sizes come from tiers by length (--t-q-size, --t-a-size, .is-q-*, .is-a-*): an answer of a few words is set at 168px, far larger than the question, and a long answer with an <em> lead (.has-lead) keeps only the lead bold. With reveal \"click\" the rule, answer and detail each carry data-step=\"1\" with delays counted from the click; keep them on one step so the answer lands as one moment.",
  fill: z.object({
    question: richLine(120, "The question as the audience would ask it, ending with a question mark; the ? turns accent."),
    answer: richLine(
      180,
      "The answer: lead with the surprising part, marked with <em>, then at most one short sentence of why. The shorter, the larger: a few words (\"Nine days.\") are set bigger than the question.",
    ),
    context: line(160, "One sentence of context under the answer: the evidence or where it comes from.").optional(),
    reveal: z
      .enum(["auto", "click"])
      .default("click")
      .describe('"click" (default) shows the question alone and reveals the answer on the next click/→; "auto" shows both.'),
  }),
  example: {
    question: "What do our most loyal customers do in their first week?",
    answer: "<em>They export to a spreadsheet.</em> Not the dashboard we spent a year building.",
    context: "Product analytics, 2025: the first-week events of 4,800 accounts that were still active a year later.",
    reveal: "click",
  },
  variants: [
    {
      label: "punchline",
      fill: {
        question: "How much of a permit’s eleven weeks is actual review work?",
        answer: "<em>Nine days.</em>",
        context: "Process audit of 412 permits, building department, 2025. The rest is waiting in queues between three offices.",
        reveal: "click",
      },
    },
    {
      label: "auto-shortest",
      fill: {
        question: "Who actually reads our release notes?",
        answer: "<em>Only our staff.</em>",
        reveal: "auto",
      },
    },
    {
      label: "longest",
      fill: {
        question:
          "If we removed one step from onboarding tomorrow, which one would keep the most new accounts from stalling in week one?",
        answer:
          "<em>The colleague invite.</em> Almost half of all new accounts stop right there, because only an admin can send an invite, and most of the people who sign up are not admins yet.",
        context:
          "Funnel analysis of 18,240 accounts opened January to June 2025: the invite step loses 46 percent of accounts, while every other step loses less than 9 percent.",
        reveal: "click",
      },
    },
  ],
  title: (fill) => {
    const both = `${plain(fill.question)} ${plain(fill.answer)}`;
    return both.length <= 200 ? both : plain(fill.answer);
  },
  render: (fill) => {
    const click = fill.reveal === "click";
    const q = plain(fill.question).trim().length;
    const a = plain(fill.answer).trim().length;
    const qTier = q <= 44 ? "is-q-l" : q > 80 && "is-q-s";
    const aTier = a <= 12 ? "is-a-xxl" : a <= 24 ? "is-a-xl" : a <= 48 ? "is-a-l" : a > 130 ? "is-a-xs" : a > 88 && "is-a-s";
    // A long answer with an <em> lead: the lead stays bold, the explanation drops to regular weight.
    const lead = a > 88 && fill.answer.includes("<em>");
    // The closing ? turns accent and stays with its word, also inside </em> or before a closing quote.
    const question = rich(fill.question).replace(
      /([^\s<>]*)\?((?:&quot;|&#39;|[”’»])*)((?:<\/(?:em|strong|span)>|&quot;|&#39;|[”’»])*)$/,
      (_m, word: string, quotes: string, rest: string) => `${word}<span class="t-qm">?</span>${quotes}${rest}`,
    );
    const answer = rich(fill.answer);
    // Entrance: the question word by word from 80 ms; once it has landed the hairline grows where the answer will be.
    const qWords = wordCount(question);
    const qPace = paceFor(qWords, 480, 24, 65);
    const landed = 80 + (qWords - 1) * qPace + 220;
    // The answer, timed from the click (step 1) or, with "auto", from the landed question: the accent rule
    // snaps across, then a punchline zooms in or a longer answer rises word by word, all within ~650 ms.
    const when = (ms: number) => (click ? ` data-step="1"${ms ? ` data-delay="${ms}ms"` : ""}` : ` data-delay="${ms + landed}ms"`);
    const aWords = wordCount(answer);
    const aPace = paceFor(aWords, 320, 12, 70);
    const punch = aTier === "is-a-xxl";
    const answerAnim = punch
      ? `data-anim="zoom-in" data-duration="760ms"${when(40)}`
      : `data-anim="words" data-word-stagger="${aPace}ms" data-duration="640ms"${when(60)}`;
    const contextAt = punch ? 380 : Math.min(560, 60 + (aWords - 1) * aPace + 160);
    return `${scopedStyle(css)}
<div class="${cls("content", "t-question", qTier, aTier, lead && "has-lead")}">
  <div class="t-ask"><h2 class="t-q" data-anim="words" data-word-stagger="${qPace}ms" data-delay="80ms" data-duration="760ms">${question}</h2></div>
  <div class="t-answer">
    <span class="t-line" aria-hidden="true" data-anim="grow-x" data-delay="${landed}ms" data-duration="${click ? 800 : 520}ms"></span>
    <span class="t-rule" aria-hidden="true" data-anim="grow-x" data-duration="520ms" data-ease="snap"${when(0)}></span>
    <p class="statement t-a" ${answerAnim}>${answer}</p>
    ${fill.context ? `<p class="sub t-context" data-anim="fade-up" data-duration="520ms"${when(contextAt)}>${text(fill.context)}</p>` : ""}
  </div>
</div>`;
  },
});
