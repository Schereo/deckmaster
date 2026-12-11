import { z } from "zod";
import { cls, defineTemplate, line, rich, richLine, scopedStyle, text } from "../kit.js";

/**
 * Size tiers, largest first. A statement takes the first tier it is short enough for
 * (`upTo` visible characters) whose size also wraps it into at most `lines` lines
 * (`[alone, with a note]`), so a long word or unlucky breaks drop it a tier instead of
 * overflowing. `size` and `measure` mirror the CSS below; `oneLine`: how long an
 * underlined phrase may be and still stay on one line.
 */
const TIERS = [
  { name: "is-xxl", size: 212, measure: 1440, upTo: 26, lines: [3, 2], oneLine: 11 },
  { name: "is-xl", size: 168, measure: 1440, upTo: 42, lines: [4, 3], oneLine: 13 },
  { name: "is-l", size: 128, measure: 1600, upTo: 80, lines: [5, 4], oneLine: 18 },
  { name: "is-m", size: 104, measure: 1600, upTo: 120, lines: [6, 5], oneLine: 24 },
  { name: "is-s", size: 82, measure: 1600, upTo: Infinity, lines: [Infinity, Infinity], oneLine: 30 },
] as const;

/** Lines the words wrap into at a size, with a generous glyph width (0.5em: bold, wide sans). */
function linesAt(words: string[], size: number, measure: number): number {
  const fit = measure / (size * 0.5);
  let lines = 1;
  let used = 0;
  for (const w of words) {
    if (w.length > fit) return Infinity;
    if (used && used + 1 + w.length > fit) {
      lines += 1;
      used = w.length;
    } else used += (used ? 1 : 0) + w.length;
  }
  return lines;
}

const css = `
.t-big-statement { --t-size: 104px; --t-lh: 1.02; --t-u-h: 0.07em; --t-u-y: 0.08em; }
.t-big-statement.is-xxl { --t-size: 212px; --t-lh: 0.97; --t-u-h: 0.06em; --t-u-y: 0.1em; }
.t-big-statement.is-xl { --t-size: 168px; --t-lh: 0.98; --t-u-h: 0.06em; --t-u-y: 0.09em; }
.t-big-statement.is-l { --t-size: 128px; --t-lh: 1.02; }
.t-big-statement.is-s { --t-size: 82px; --t-lh: 1.08; }
.t-big-statement .t-stage { flex: 1; min-height: 0; display: flex; flex-direction: column; justify-content: center; padding-bottom: 32px; }
.t-big-statement .t-text { font-size: var(--t-size); line-height: var(--t-lh); max-width: 1600px; }
.t-big-statement:is(.is-xl, .is-xxl) .t-text { letter-spacing: -0.035em; word-spacing: 0.04em; max-width: 1440px; }
.t-big-statement.is-hung .t-text { text-indent: -0.42em; }
.t-big-statement.is-hung .t-text * { text-indent: 0; }
.t-big-statement .t-text em.t-one, .t-big-statement .t-w { position: relative; white-space: nowrap; }
.t-big-statement .t-nb { white-space: nowrap; }
.t-big-statement .t-u {
  position: absolute; left: 0; right: 0; bottom: var(--t-u-y); height: var(--t-u-h);
  background: var(--dm-accent);
}
.t-big-statement .t-w > .t-u { right: -1px; }
.t-big-statement .t-text em.t-flat, .t-big-statement .t-text em.t-flat .dm-wi {
  text-decoration: underline var(--dm-accent); text-decoration-thickness: var(--t-u-h); text-underline-offset: 0.1em;
}
.t-big-statement .t-foot { display: grid; grid-template-columns: 1fr 1fr; }
.t-big-statement .t-note { grid-column: 2; position: relative; padding-top: 26px; }
.t-big-statement .t-hair { position: absolute; left: 0; right: 0; top: 0; height: 1px; background: var(--dm-line); }
.t-big-statement .t-context { margin: 0; max-width: 780px; font-size: 28px; text-wrap: pretty; }
.t-big-statement .t-source { margin: 0; font-size: 20px; line-height: 1.4; letter-spacing: 0.01em; color: var(--dm-ink-3); text-wrap: pretty; }
.t-big-statement .t-context + .t-source { margin-top: 16px; }
`;

/** Visible text: tags dropped, a <br> counted as the space it stands for. */
const plain = (s: string) => s.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "");

/** Words as the presenter splits them: runs of text between tags and spaces. */
const wordCount = (html: string) => html.split(/<[^>]+>/).reduce((n, run) => n + run.split(/\s+/).filter(Boolean).length, 0);

/**
 * Wraps every <em> so its accent underline draws in as the second beat, from `start` (once the
 * last word has landed): one segment, or one per word when the phrase would not fit on a line.
 */
function underline(html: string, oneLine: number, start: number): string {
  let delay = start;
  const seg = (ms: number, dur: number, ease: string) =>
    `<span class="t-u" aria-hidden="true" data-anim="clip-reveal" data-delay="${ms}ms" data-duration="${dur}ms" data-ease="${ease}"></span>`;
  // Punctuation touching a phrase ("long" and ","): the presenter sets every word in a box of its
  // own, so a line could break between the two; a nowrap .t-nb keeps them together.
  const nb = (a: string, body: string, b: string) => (a || b ? `<span class="t-nb">${a}${body}${b}</span>` : body);
  return html.replace(/([^\s<>]*)<em>(\s*)([\s\S]*?)(\s*)<\/em>([^\s<>]*)/g, (_m, before: string, lead: string, inner: string, trail: string, after: string) => {
    // Spaces just inside the tags move outside, so the underline starts and ends on the words.
    const pre = lead ? `${before}${lead}` : "";
    const post = trail ? `${trail}${after}` : "";
    const [a, b] = [lead ? "" : before, trail ? "" : after];
    // A line break or nested tag cannot carry a drawn segment: a static underline instead.
    if (inner.includes("<br>") || (inner.includes("<") && plain(inner).length > oneLine)) return `${before}${lead}<em class="t-flat">${inner}</em>${trail}${after}`;
    if (plain(inner).length <= oneLine) {
      const result = `<em class="t-one">${inner}${seg(delay, 560, "snap")}</em>`;
      delay += 220;
      return `${pre}${nb(a, result, b)}${post}`;
    }
    // Too long for one line: one segment per word, the space inside the span so the
    // line runs on between words and drops away at a line end; timed as one stroke.
    const words = inner.split(/\s+/);
    const spans = words.map((w, i) => {
      const dur = 40 + w.length * 22;
      const span = `<span class="t-w">${w}${i < words.length - 1 ? " " : ""}${seg(delay, dur, "linear")}</span>`;
      delay += dur;
      return span;
    });
    delay += 160;
    if (spans.length === 1) return `${pre}${nb(a, `<em>${spans[0]}</em>`, b)}${post}`;
    // Only the first and last word take touching punctuation along.
    const middle = spans.slice(1, -1).join("");
    return `${pre}${nb(a, `<em>${spans[0]}</em>`, "")}${middle ? `<em>${middle}</em>` : ""}${nb("", `<em>${spans[spans.length - 1]}</em>`, b)}${post}`;
  });
}

export default defineTemplate({
  id: "big-statement",
  kind: "slide",
  name: "Big statement",
  category: "statement",
  useWhen: "One claim set very large, its decisive words underlined in the accent; a turning point in the talk.",
  motion: ["entrance", "draw"],
  notes:
    "The statement is h2.statement.t-text, sized by tier (.is-xxl 212px down to .is-s 82px) from its length, its longest word and whether a note follows; override with --t-size and --t-lh on .t-big-statement. The statement rises word by word (data-anim=\"words\", data-word-stagger set from its length so the run takes about half a second). Every <em> turns accent and gets an underline, an aria-hidden span.t-u inside it that draws in with clip-reveal as the second beat, once the last word has landed (--t-u-h sets its thickness, --t-u-y its lift from the bottom of the text box); a phrase longer than a line is split into one span.t-w per word, an <em> holding a <br> or another tag gets a static underline (.t-flat), and punctuation touching an <em> shares a nowrap span.t-nb with it so a line cannot break before the comma. Keep <em> to two to four words: one underlined phrase reads strongest. Context and source sit in .t-note, a column that starts exactly at the slide's center line under a hairline (span.t-hair) that grows in after the underline; delete .t-foot for a pure statement. A statement that opens with a quotation mark hangs it into the left margin (.is-hung).",
  fill: z.object({
    statement: richLine(
      170,
      "The claim as one full sentence, up to about 160 characters. Mark the two to four decisive words with <em>; they turn accent and get an underline.",
    ),
    context: line(160, "One sentence of context under the claim: what backs it or what follows from it.").optional(),
    source: line(110, 'Where the claim comes from: a study, a dataset, a person; shown after "Source:".').optional(),
  }),
  example: {
    statement: "Four in ten customers who cancel <em>never return</em> after their first day.",
    context: "They signed up, met an empty dashboard and left. The cancellation is only the moment we finally notice.",
    source: "Churn analysis of 2,310 cancelled accounts, January to June 2025",
  },
  variants: [
    {
      label: "shortest",
      fill: { statement: "The wait is <em>the queue</em>." },
    },
    {
      label: "source-only",
      fill: {
        statement: "Most permit time is spent <em>waiting between offices</em>, not reviewing.",
        source: "Process audit of 412 permits, building department, 2025",
      },
    },
    {
      label: "longest",
      fill: {
        statement:
          "Customers who connect a data source in their first week stay <em>three times as long</em>, yet our onboarding still asks them to <em>invite the whole team first</em>.",
        context:
          "Inviting colleagues needs an admin role that most new users do not have, so almost half of all trials stall at exactly this step and never recover from it.",
        source: "Product analytics, cohorts January to June 2025, n = 18,240 accounts, retention measured after twelve months",
      },
    },
  ],
  title: (fill) => plain(fill.statement),
  render: (fill) => {
    const words = plain(fill.statement).trim().split(/\s+/);
    const length = words.join(" ").length;
    const withNote = fill.context || fill.source ? 1 : 0;
    const tier =
      TIERS.find((t) => length <= t.upTo && linesAt(words, t.size, t.measure) <= t.lines[withNote]) ?? TIERS[TIERS.length - 1];
    // Hero: the statement word by word from 80 ms, the whole run within about half a second;
    // the underline draws as each phrase's second beat once the last word has landed, then the note.
    const n = wordCount(rich(fill.statement));
    const pace = Math.min(65, Math.max(24, Math.round(480 / Math.max(1, n - 1))));
    const landed = 80 + (n - 1) * pace + 220;
    const html = underline(rich(fill.statement), tier.oneLine, landed);
    const noteAt = landed + 200;
    const note =
      fill.context || fill.source
        ? `<div class="t-foot"><div class="t-note"><span class="t-hair" aria-hidden="true" data-anim="grow-x" data-delay="${noteAt}ms" data-duration="900ms"></span>${
            fill.context ? `<p class="sub t-context" data-anim="fade-up" data-delay="${noteAt + 60}ms" data-duration="600ms">${text(fill.context)}</p>` : ""
          }${fill.source ? `<p class="t-source" data-anim="${fill.context ? "fade" : "fade-up"}" data-delay="${noteAt + (fill.context ? 200 : 60)}ms">Source: ${text(fill.source)}</p>` : ""}</div></div>`
        : "";
    return `${scopedStyle(css)}
<div class="${cls("content", "t-big-statement", tier.name, /^["“‘'«]/.test(plain(fill.statement)) && "is-hung")}">
  <div class="t-stage"><h2 class="statement t-text" data-anim="words" data-word-stagger="${pace}ms" data-delay="80ms" data-duration="760ms">${html}</h2></div>
  ${note}
</div>`;
  },
});
