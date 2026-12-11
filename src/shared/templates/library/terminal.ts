import { z } from "zod";
import { highlightLines } from "../code.js";
import { cls, defineTemplate, line, num, reveal, scopedStyle, text } from "../kit.js";

/*
 * A terminal window: chrome, then commands that type themselves out and
 * output that prints line by line, ending on an idle prompt with a blinking
 * cursor. Type size follows the container width and the longest line
 * (--cols), capped by the number of rows (--max), never below 22px. In a
 * container under 1200px a long command breaks into pieces with a shell
 * line continuation (\), so every piece still types on one line.
 */
const css = `
.t-terminal {
container-type: inline-size; width: 100%;
& .t-win {
--px: clamp(24px, 2.6cqw, 44px);
--fs: clamp(22px, calc((100cqw - 2*var(--px)) / (var(--cols)*.6)), var(--max));
font: 400 var(--fs)/1.5 var(--dm-mono); font-variant-ligatures: none; color: var(--dm-ink-2);
background: color-mix(in srgb, var(--dm-bg-deep) 82%, transparent); border: 1px solid var(--dm-line);
border-radius: calc(var(--dm-radius)*.8); box-shadow: 0 40px 90px -50px rgba(0,0,0,.6);
}
& .t-bar {
display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; column-gap: 20px;
height: clamp(46px, 3.3cqw, 56px); padding: 0 var(--px); border-bottom: 1px solid var(--dm-line);
font-size: 18px; line-height: 1; color: var(--dm-ink-3);
}
& .t-dots { display: flex; gap: 9px; }
& .t-dots i { width: 13px; height: 13px; border-radius: 50%; background: color-mix(in srgb, var(--dm-ink-3) 42%, transparent); }
& .t-body { padding: calc(var(--fs)*.8) var(--px) calc(var(--fs)*.9); }
& .t-ln { min-height: 1.5em; padding-left: 2ch; text-indent: -2ch; white-space: pre-wrap; overflow-wrap: anywhere; --dm-anim-duration: 140ms; }
& .t-cmd { display: grid; grid-template-columns: auto 1fr; column-gap: 1ch; padding: 0; text-indent: 0; color: var(--dm-ink); }
& .t-cmd:not(:first-child) { margin-top: .4em; }
& .t-ps { font-weight: 700; color: var(--dm-accent); white-space: pre; --dm-anim-duration: 90ms; }
& .t-ps i { font-style: normal; font-weight: 400; color: var(--dm-ink-3); }
& .t-in > span { display: inline-block; white-space: pre; }
& .t-in > span + span { margin-left: 1ch; }
& .tk-f, & .tk-n { color: var(--dm-ink); }
& .tk-f { font-weight: 700; }
& .tk-p { color: var(--dm-ink-2); }
& .tk-s { color: color-mix(in srgb, var(--dm-accent) 72%, var(--dm-ink)); }
& .tk-t, & .tk-k { color: var(--dm-accent); }
& .tk-c { color: var(--dm-ink-3); font-style: italic; }
& .t-ok, & .t-no { font-weight: 700; color: var(--dm-accent); }
& .t-no { color: var(--dm-warn); }
& .t-key { position: relative; isolation: isolate; font-weight: 700; color: var(--dm-ink); --tone: var(--dm-accent); }
& .t-key.is-bad { --tone: var(--dm-warn); }
& .t-band {
position: absolute; inset: 0 calc(-1*var(--px)); z-index: -1; --dm-highlight-height: 100%;
background-image: linear-gradient(90deg, var(--tone) 4px, color-mix(in srgb, var(--tone) 20%, transparent) 4px);
}
& [data-caret] { color: var(--dm-accent); }
& [data-caret]::after { margin-left: 0; }
@container (width < 1200px) {
& .t-win { line-height: 1.42; }
& .t-in > span { display: block; white-space: pre-wrap; overflow-wrap: anywhere; }
& .t-in > span + span { margin-left: 2ch; }
& .t-in > span:not(:last-child)::after { content: " \\\\"; color: var(--dm-ink-3); }
&.is-wide-ps .t-in { display: contents; }
&.is-wide-ps .t-in > span + span { grid-column: 1/-1; }
}
}
`;

/** Drops the optional spaces after `{ ; : ,` and before braces: the CSS travels with every slide. */
const CSS = scopedStyle(css.trim().replace(/([{;:,])[ ]+/g, "$1").replace(/[ ]+([{}])/g, "$1"));

const command = z
  .object({
    cmd: z
      .string()
      .trim()
      .min(1)
      .max(84)
      .regex(/^[^\n]*$/, "One line per command; a long one breaks by itself in narrow containers.")
      .describe("The command as typed, without the prompt, e.g. 'kubectl rollout status deployment/permits'. Real, runnable syntax."),
    output: z
      .array(z.string().max(96).regex(/^[^\n]*$/, "One output line per entry.").describe("One line of output as the tool prints it. Leading spaces are kept."))
      .max(10)
      .optional()
      .describe(
        "Zero to ten lines of output, cut to the ones that matter. A leading ✓ or PASS gets the accent, a leading ✗, warning, error or FAIL the warning color.",
      ),
    highlight: z
      .number()
      .int()
      .min(0)
      .max(9)
      .optional()
      .describe("0-based index of the one output line that matters (the result, e.g. 'deployed in 41s'): set bold with a marker sweeping behind it."),
  })
  .refine((c) => c.highlight === undefined || c.highlight < (c.output?.length ?? 0), {
    message: "highlight must point at one of this command's output lines (0-based)",
    path: ["highlight"],
  });

export const terminalFill = z
  .object({
    title: line(48, "Window title, usually the working directory or host, e.g. '~/permits-api'.").optional(),
    prompt: z.string().trim().min(1).max(24).default("$").describe("The prompt before every command, e.g. '$', '❯' or '~/shop $'."),
    commands: z.array(command).min(1).max(4).describe("One to four commands in the order they ran, each with its output."),
    reveal: reveal.describe('"click" types one command (and prints its output) per click; "auto" plays the whole session with the slide.'),
  })
  .refine((f) => f.commands.reduce((n, c) => n + 1 + (c.output?.length ?? 0), 0) <= 14, {
    message: "Commands and output lines together: at most 14 lines. Cut output to the lines that matter.",
    path: ["commands"],
  });

export type TerminalFill = z.output<typeof terminalFill>;

/** Characters a row holds in the narrow column of a split (about 660px) at 22px. Wider containers scale the type up instead. */
const ROW = 46;
/** A prompt longer than this lets continuation lines start at the left edge instead of after the prompt. */
const LONG_PROMPT = 4;

/**
 * Where a long command breaks in a narrow container: at spaces outside quotes,
 * preferably before a flag, pipe or &&. Each piece leaves room for the prompt
 * (first piece, and later pieces after a short prompt), the 2ch indent and " \".
 */
function pieces(cmd: string, promptLen: number): Array<[number, number]> {
  if (promptLen + 1 + cmd.length <= ROW) return [[0, cmd.length]];
  const first = Math.max(14, ROW - 3 - promptLen);
  const rest = promptLen > LONG_PROMPT ? ROW - 4 : ROW - 5 - promptLen;
  const spaces: number[] = [];
  let quote = "";
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (quote) {
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === " " && cmd[i - 1] !== " " && cmd[i - 1] !== "\\") spaces.push(i);
  }
  const out: Array<[number, number]> = [];
  let start = 0;
  let limit = first;
  while (cmd.length - start > limit) {
    const fits = spaces.filter((s) => s > start && s - start <= limit);
    if (!fits.length) break;
    const nice = fits.filter((s) => s - start >= limit * 0.45 && /^(-|\||&&|;)/.test(cmd.slice(s + 1)));
    const pick = nice.length ? nice : fits;
    const cut = pick[pick.length - 1];
    out.push([start, cut]);
    start = cut + 1;
    limit = rest;
  }
  out.push([start, cmd.length]);
  return out;
}

/** The part of flat highlighted HTML (spans, entities) that holds characters [from, to) of its text. */
function sliceHtml(html: string, from: number, to: number): string {
  let out = "";
  let pos = 0;
  let open = "";
  for (let i = 0; i < html.length && pos < to; ) {
    if (html[i] === "<") {
      const end = html.indexOf(">", i) + 1;
      const tag = html.slice(i, end);
      open = tag.startsWith("</") ? "" : tag;
      if (pos >= from) out += tag;
      i = end;
      continue;
    }
    const entity = html[i] === "&" ? /^&[#\w]+;/.exec(html.slice(i))?.[0] : undefined;
    const ch = entity ?? html[i];
    if (pos === from && open && !out) out = open;
    if (pos >= from) out += ch;
    pos++;
    i += ch.length;
  }
  if (open && out && !out.endsWith("</span>")) out += "</span>";
  return out.replace(/<span[^>]*><\/span>/g, "");
}

const SEMANTIC: Array<[RegExp, string]> = [
  [/^(✓|✔|PASS\b)/, "t-ok"],
  [/^(✗|✘|✕|✖|×)/, "t-no"],
  [/^(warning|warn|error|fail(ed)?)\b:?/i, "t-no"],
];

/** An output line: escaped, with a leading check mark, cross or warning word tinted. */
function outputHtml(rest: string): string {
  rest = rest.replace(/\s+$/, "");
  for (const [re, name] of SEMANTIC) {
    const m = re.exec(rest);
    if (m) return `<b class="${name}">${text(m[0])}</b>${text(rest.slice(m[0].length))}`;
  }
  return text(rest);
}

const ms = (n: number) => `${Math.round(n)}ms`;

/**
 * A typing duration that ends on its last character. Chrome can stop a
 * steps() animation one step short when (delay + duration) - delay is not
 * exactly the duration in floating point; a millisecond more avoids that.
 */
function exact(chars: number, duration: number, delay: number): number {
  const s = Math.round(delay) / 1000;
  for (let d = Math.round(duration); d < duration + 40; d++) {
    if (Math.floor(((s + d / 1000) - s) / (d / 1000) * chars) >= chars) return d;
  }
  return Math.round(duration);
}

/**
 * The terminal as HTML. `delay` (ms) shifts the whole session, for a slide
 * that shows its headline first.
 */
export function renderTerminal(fill: TerminalFill, options: { delay?: number } = {}): string {
  const click = fill.reveal === "click";
  const base = Math.max(0, options.delay ?? 0);
  const cmds = fill.commands;
  const rows = cmds.reduce((n, c) => n + 1 + (c.output?.length ?? 0), 0) + 1;
  // The host or directory in front of the sigil stays quiet, the sigil carries the accent: "~/shop $".
  const split = /^(.*\s)(\S+)$/.exec(fill.prompt);
  const prompt = split ? `<i>${text(split[1])}</i>${text(split[2])}` : text(fill.prompt);
  const longest = Math.max(24, ...cmds.map((c) => c.cmd.length + fill.prompt.length + 1), ...cmds.flatMap((c) => (c.output ?? []).map((o) => o.length + 2)));
  // Short sessions are the hero of their slide and set large; long ones stay compact enough for 360-700px of height.
  const max = rows <= 3 ? 44 : rows <= 6 ? 34 : rows <= 8 ? 30 : rows <= 10 ? 27 : rows <= 12 ? 25 : 23;

  // Timing: in "auto" one clock from the slide start; in "click" each command restarts at its click.
  // Characters type fast (at most ~440 ms a command), output follows once the command is "run".
  const anim = (name: string, at: number, stepNo: number, extra = "") =>
    ` data-anim="${name}" data-delay="${ms(at)}"${extra}${click && stepNo ? ` data-step="${stepNo}"` : ""}`;
  let t = base + 300;
  let promptAt = 0;
  const body: string[] = [];
  cmds.forEach((c, i) => {
    const k = i + 1;
    // Each prompt after the first appears once the previous output is done (in "click", at the end of the previous step).
    const ps = i === 0 ? `<span class="t-ps">${prompt}</span>` : `<span class="t-ps"${anim("fade", promptAt, i)}>${prompt}</span>`;
    if (click) t = 60;
    else if (i > 0) t = promptAt + 150;
    const html = highlightLines(c.cmd, "bash")[0] ?? text(c.cmd);
    const perChar = Math.min(26, Math.max(8, 440 / c.cmd.length));
    const segs = pieces(c.cmd, fill.prompt.length)
      .map(([a, b]) => {
        const chars = b - a;
        const at = Math.round(t);
        const d = exact(chars, chars * perChar, at);
        t = at + d;
        return `<span${anim("type", at, k, ` data-duration="${d}ms"`)}>${sliceHtml(html, a, b)}</span>`;
      })
      .join("");
    body.push(`<div class="t-ln t-cmd">${ps}<span class="t-in">${segs}</span></div>`);
    t += 140;
    const out = c.output ?? [];
    const gap = out.length > 6 ? 30 : 45;
    out.forEach((o, j) => {
      const key = c.highlight === j;
      const lead = /^\s*/.exec(o)![0];
      const rest = o.slice(lead.length);
      // The line that matters: a full-width band sweeps across behind it, in the warning color when it reports a failure.
      const band = key ? `<i class="t-band" aria-hidden="true"${anim("highlight", t + 90, k, ' data-duration="520ms"')}></i>` : "";
      const bad = key && SEMANTIC.some(([re, name]) => name === "t-no" && re.test(rest));
      body.push(`<div class="${cls("t-ln", key && "t-key", bad && "is-bad")}"${anim("fade", t, k)}>${band}${text(lead)}${outputHtml(rest)}</div>`);
      t += gap + (key && j < out.length - 1 ? 160 : 0);
    });
    promptAt = t;
  });
  body.push(`<div class="t-ln t-cmd"${anim("fade", promptAt, cmds.length)}><span class="t-ps">${prompt}</span><span data-caret></span></div>`);

  // Fill text lands in the body only as element content, where quotes need no escaping.
  return `${CSS}
<div class="${cls("t-terminal", fill.prompt.length > LONG_PROMPT && "is-wide-ps")}" style="--cols:${num(longest, 24, 120, 0)};--max:${max}px">
<div class="t-win" data-anim="fade-up" data-duration="560ms"${base ? ` data-delay="${ms(base)}"` : ""}>
<div class="t-bar"><span class="t-dots" aria-hidden="true"><i></i><i></i><i></i></span><span>${text(fill.title ?? "")}</span></div>
<div class="t-body">${body.join("").replace(/&quot;/g, '"')}</div>
</div>
</div>`;
}

export default defineTemplate({
  id: "terminal",
  kind: "block",
  name: "Terminal",
  category: "code",
  useWhen: "A short shell session: one to four commands type themselves out and print their output, one result marked.",
  motion: ["typing", "stagger", "steps"],
  notes:
    "Each command is a .t-cmd row (prompt .t-ps with any host part in a quiet <i>, then .t-in with one data-anim=\"type\" span per piece) and each output line a .t-ln; leading ✓ or ✗/warning words get .t-ok (accent) or .t-no (warning color). The line that matters is .t-key: an aria-hidden .t-band (data-anim=\"highlight\") sweeps a full-width band in --tone behind it, the accent or, with .is-bad on a failure line, --dm-warn. Type size is --fs on .t-win, from the container width, --cols (the longest line in characters) and --max (larger for short sessions); keep --cols in step when you add longer lines by hand. Every line has its own data-delay and each typed span its data-duration, so when you add a command shift the delays after it. Under 1200px of container width long commands break into pieces with a trailing \\ continuation; in the narrow column of a split (about 660px) keep the session to about eight lines, because output over 45 characters wraps.",
  fill: terminalFill,
  example: {
    title: "~/permits-api",
    commands: [
      {
        cmd: "kubectl apply -f k8s/permits.yaml",
        output: ["deployment.apps/permits configured", "service/permits unchanged"],
      },
      {
        cmd: "kubectl rollout status deployment/permits --timeout=120s",
        output: [
          'Waiting for deployment "permits" rollout to finish: 2 of 3 updated replicas are available...',
          'deployment "permits" successfully rolled out',
        ],
        highlight: 1,
      },
    ],
    reveal: "auto",
  },
  variants: [
    {
      label: "fewest",
      fill: { commands: [{ cmd: "npx decktron serve decks/launch --port 4310" }] },
    },
    {
      label: "three-commands",
      fill: {
        title: "~/permits-api",
        commands: [
          {
            cmd: "npm test",
            output: [" ✓ test/fees.test.ts (24 tests) 41ms", " ✓ test/routing.test.ts (18 tests) 63ms", "", " Tests  42 passed (42)"],
            highlight: 3,
          },
          { cmd: "docker build -t registry.example.org/permits-api:2.4.1 .", output: ["[+] Building 38.2s (14/14) FINISHED"] },
          { cmd: "docker push registry.example.org/permits-api:2.4.1", output: ["2.4.1: digest: sha256:9f86d081884c size: 1784"] },
        ],
      },
    },
    {
      label: "open-data-click",
      fill: {
        title: "council-data",
        prompt: "❯",
        commands: [
          { cmd: "curl -sO https://opendata.example.org/building-permits-2025.csv" },
          { cmd: "wc -l building-permits-2025.csv", output: ["4813 building-permits-2025.csv"] },
          {
            cmd: "csvstat -c weeks_to_decision --median building-permits-2025.csv",
            output: ["11"],
            highlight: 0,
          },
        ],
        reveal: "click",
      },
    },
    {
      label: "most-and-longest",
      fill: {
        title: "ci@build-runner-07: ~/services/payments-gateway",
        prompt: "ci@build-runner-07 $",
        commands: [
          {
            cmd: "npm ci --no-audit --prefer-offline && npx eslint src test --max-warnings=0 --cache",
            output: [
              "warning  'retryCount' is assigned a value but never used  no-unused-vars",
              "✖ 1 problem (0 errors, 1 warning)",
            ],
          },
          {
            cmd: 'git commit --amend --no-edit && git push --force-with-lease origin "release/2026.12"',
            output: ["To github.com:harbor-payments/payments-gateway.git", " + 8c1f0d2...b81e07d release/2026.12 -> release/2026.12 (forced update)"],
          },
          {
            cmd: "npx vitest run --reporter=dot --coverage.enabled --coverage.thresholds.lines=90",
            output: [
              " ✓ src/ledger/settlement.test.ts (61 tests) 412ms",
              " ✗ src/ledger/refunds.test.ts > partial refund keeps the original currency rate",
              " Test Files  1 failed | 37 passed (38)",
              "      Tests  1 failed | 1288 passed (1289)",
            ],
            highlight: 1,
          },
          { cmd: "git bisect start HEAD v2026.11.3 -- src/ledger", output: ["Bisecting: 23 revisions left to test after this (roughly 5 steps)"] },
        ],
        reveal: "click",
      },
    },
  ],
  render: (fill) => renderTerminal(fill),
});
