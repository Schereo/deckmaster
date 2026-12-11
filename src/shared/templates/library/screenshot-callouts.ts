import { z } from "zod";
import { attr, cls, defineTemplate, image, line, num, reveal, rich, richLine, scopedStyle, step, text } from "../kit.js";

/*
 * Geometry. The screenshot is capped at IMG_W x IMG_H (most desktop shots hit
 * the height cap), the labels sit in a column GUT px beside it. Markers and the
 * elbow of each leader are placed in percent of the image, so they stay on
 * their feature at any image size; only the label column is laid out with
 * estimated text heights, assuming the image is IMG_H tall.
 */
const IMG_W = 1080;
const IMG_H = 540;
const BAR = 38;
const GUT = 88;
const COL = 512;

const css = `
.t-screenshot-callouts { --sc-w: ${IMG_W}px; --sc-h: ${IMG_H}px; --sc-gut: ${GUT}px; --sc-col: ${COL}px; --sc-ring: 44px; --sc-tlh: 34px; --sc-line: 2px; --sc-pad: 6px; }
.t-screenshot-callouts.is-dense { --sc-tlh: 31px; }
.t-screenshot-callouts .t-head { padding-top: 6px; font-size: 54px; line-height: 1.08; max-width: 1480px; margin-bottom: 52px; }
.t-screenshot-callouts.is-long .t-head { font-size: 46px; }
.t-screenshot-callouts .t-row { display: flex; justify-content: center; }
.t-screenshot-callouts.has-head .t-row { justify-content: flex-start; }
.t-screenshot-callouts .t-stage { position: relative; margin-right: calc(var(--sc-gut) + var(--sc-col)); }
.t-screenshot-callouts.is-left .t-stage { margin: 0 0 0 calc(var(--sc-gut) + var(--sc-col)); }
.t-screenshot-callouts .shot { width: fit-content; }
.t-screenshot-callouts .shot img { width: auto; height: auto; max-width: var(--sc-w); max-height: var(--sc-h); }
.t-screenshot-callouts .t-ov { position: absolute; left: 0; right: 0; top: ${BAR}px; bottom: 0; --dm-focus-dim: 0.45; }
.t-screenshot-callouts .t-ov i { position: absolute; }
.t-screenshot-callouts :where(.t-ov i > i) { inset: 0; border: 0 solid var(--dm-accent); }
.t-screenshot-callouts .t-mk { width: var(--sc-ring); height: var(--sc-ring); margin: calc(var(--sc-ring) / -2) 0 0 calc(var(--sc-ring) / -2); }
.t-screenshot-callouts .t-mk > i {
  border-width: 3px; border-radius: 50%; background: color-mix(in srgb, var(--dm-accent) 12%, transparent);
  box-shadow: 0 0 0 2px var(--dm-bg), inset 0 0 0 2px var(--dm-bg);
}
.t-screenshot-callouts .t-ln {
  box-sizing: content-box; padding: var(--sc-pad); right: calc(var(--e, 44px) * -1 - var(--sc-pad));
  margin: calc(var(--sc-line) / -2 - var(--sc-pad)) 0 0 calc(var(--sc-ring) / 2 - var(--sc-pad));
}
.t-screenshot-callouts .t-lw > i {
  inset: var(--sc-pad); border-right-width: var(--sc-line);
  filter: drop-shadow(0 1px 0 var(--dm-bg)) drop-shadow(0 -1px 0 var(--dm-bg)) drop-shadow(1px 0 0 var(--dm-bg)) drop-shadow(-1px 0 0 var(--dm-bg));
}
.t-screenshot-callouts .t-ln.is-up { margin-top: calc(var(--sc-line) / 2 - var(--sc-pad)); }
.t-screenshot-callouts .is-down .t-lw > i { border-top-width: var(--sc-line); border-top-right-radius: 14px; }
.t-screenshot-callouts .is-up .t-lw > i { border-bottom-width: var(--sc-line); border-bottom-right-radius: 14px; }
.t-screenshot-callouts .is-flat .t-lw > i { border-right-width: 0; border-top-width: var(--sc-line); }
.t-screenshot-callouts.is-left .t-ln {
  right: auto; left: calc(var(--e, 44px) * -1 - var(--sc-pad)); margin-left: 0; margin-right: calc(var(--sc-ring) / 2 - var(--sc-pad));
  transform: scaleX(-1);
}
.t-screenshot-callouts .t-lab { position: absolute; left: calc(100% + var(--sc-gut)); width: var(--sc-col); margin-top: calc(var(--sc-tlh) / -2); }
.t-screenshot-callouts.is-left .t-lab { left: auto; right: calc(100% + var(--sc-gut)); text-align: right; }
.t-screenshot-callouts .t-lab > span { display: block; position: relative; }
.t-screenshot-callouts .t-lab > span::before {
  content: ""; position: absolute; top: calc(var(--sc-tlh) / 2 - var(--sc-line) / 2); height: var(--sc-line);
  left: calc(var(--e, 44px) - var(--sc-gut)); width: calc(var(--sc-gut) - var(--e, 44px) - 14px); background: var(--dm-accent);
}
.t-screenshot-callouts.is-left .t-lab > span::before { left: auto; right: calc(var(--e, 44px) - var(--sc-gut)); }
.t-screenshot-callouts .t-lab strong { display: block; font-size: 27px; line-height: var(--sc-tlh); font-weight: 700; color: var(--dm-ink); }
.t-screenshot-callouts .t-lab p { margin: 6px 0 0; font-size: 22px; line-height: 1.4; color: var(--dm-ink-2); text-wrap: pretty; }
.t-screenshot-callouts.is-dense .t-lab strong { font-size: 24px; }
`;

const callout = z.object({
  x: z.number().min(0).max(100).describe("Horizontal position of the feature's center, in percent of the image width (0 = left edge)."),
  y: z.number().min(0).max(100).describe("Vertical position of the feature's center, in percent of the image height (0 = top edge)."),
  label: line(40, "What the feature is or does, in a few words."),
  detail: line(90, "One sentence on why it matters.").optional(),
});

type Callout = z.output<typeof callout>;

const plain = (s: string) => s.replace(/<[^>]+>/g, "");

const TITLE_CHARS = 33;
const DETAIL_CHARS = 42;

/** Estimated height in px of a label block. */
function labelHeight(c: Callout, dense: boolean): number {
  const tlh = dense ? 31 : 34;
  const titleLines = Math.ceil(c.label.length / (dense ? TITLE_CHARS + 3 : TITLE_CHARS));
  const detailLines = c.detail ? Math.ceil(c.detail.length / DETAIL_CHARS) : 0;
  return titleLines * tlh + (detailLines ? 6 + detailLines * 31 : 0);
}

/** Label anchors (px from the image top, at the middle of the label's first line), pushed apart so blocks do not touch. */
function layoutLabels(items: Callout[], dense: boolean): number[] {
  const tlh = dense ? 31 : 34;
  const gap = dense ? 22 : 30;
  const order = items.map((c, i) => ({ i, y: (c.y / 100) * IMG_H, h: labelHeight(c, dense) })).sort((a, b) => a.y - b.y);
  const minA = tlh / 2 - BAR;
  const maxBottom = IMG_H + 24;
  const a = order.map((o) => o.y);
  for (let k = 0; k < a.length; k++) a[k] = Math.max(a[k], minA, k ? a[k - 1] + order[k - 1].h + gap : -Infinity);
  const last = a.length - 1;
  a[last] = Math.min(a[last], maxBottom - order[last].h + tlh / 2);
  for (let k = last - 1; k >= 0; k--) a[k] = Math.min(a[k], a[k + 1] - order[k].h - gap);
  for (let k = 0; k < a.length; k++) a[k] = Math.max(a[k], minA);
  const out: number[] = [];
  order.forEach((o, k) => (out[o.i] = a[k]));
  return out;
}

/**
 * Where each leader turns, in px from the image edge. Leaders whose vertical runs
 * overlap would merge into one line, so within such a chain they turn at
 * staggered points, ordered so that no horizontal run crosses a neighbour's.
 */
function elbowOffsets(ys: number[], as: number[], dir: number[]): number[] {
  const order = ys.map((_, i) => i).sort((p, q) => ys[p] - ys[q]);
  const out = ys.map(() => GUT / 2);
  let chain: number[] = [];
  const flush = () => {
    const m = chain.length;
    chain.forEach((i, p) => (out[i] = GUT / 2 + 14 * (dir[i] > 0 ? (m - 1) / 2 - p : p - (m - 1) / 2)));
    chain = [];
  };
  order.forEach((i, k) => {
    const prev = order[k - 1];
    const overlaps =
      chain.length > 0 && dir[i] === dir[prev] && (dir[i] > 0 ? ys[i] < as[prev] : dir[i] < 0 && as[i] < ys[prev]);
    if (!overlaps) flush();
    if (dir[i]) chain.push(i);
  });
  flush();
  return out;
}

function needsDense(items: Callout[]): boolean {
  const total = items.reduce((sum, c) => sum + labelHeight(c, false) + 30, 0);
  return total > IMG_H + BAR + 10;
}

export default defineTemplate({
  id: "screenshot-callouts",
  kind: "slide",
  name: "Screenshot with callouts",
  category: "visual",
  useWhen: "A real product screenshot with one to four features pointed out, one per click if you like.",
  motion: ["entrance", "stagger", "steps", "spotlight"],
  notes:
    "The screenshot sits in a .shot frame inside .t-stage; ring markers (.t-mk), leader elbows (.t-ln) and labels (.t-lab) are placed in percent of the image inside .t-ov, so x/y stay on their feature at any image size. Labels sit in a column beside the image (--sc-col wide, --sc-gut away), pushed apart so they never touch; --e on a leader and its label sets where the leader turns, and side \"auto\" puts the column where most markers are. Size the image with --sc-w / --sc-h and the rings with --sc-ring; the one accent colors rings and leaders, cased in --dm-bg so they read on any screenshot. Motion: the headline masks up, the screenshot settles from a zoom-in, then each callout in turn pops its ring, draws its leader (clip-reveal on .t-lw, inside a .t-ln that is mirrored for labels on the left, so it always grows from the marker) and slides its label in. The stroke is the inner <i> of .t-lw, inset by --sc-pad because clip-reveal clips to that box: keep the padding when you restyle, and keep the mirror on .t-ln, which has no data-anim. With reveal \"click\" marker, leader and label share one data-step and their inner <i>/<span> carry data-focus, so each click spotlights its callout and earlier ones step back to --dm-focus-dim.",
  fill: z.object({
    headline: richLine(110, "The claim the screenshot proves, as a full sentence.").optional(),
    image: image("The screenshot, ideally between 4:3 and 2:1 (it is shown at most 1080x540); crop it to the part you talk about."),
    alt: line(160, "What the screenshot shows, for screen readers.").optional(),
    url: line(60, "Address shown in the browser bar, e.g. app.example.com/billing.").optional(),
    callouts: z
      .array(callout)
      .min(1)
      .max(4)
      .describe(
        "One to four features to point out, in the order you want to talk about them. Labels stack by marker height, so top to bottom reads best; keep markers at least 5 percent apart so the rings do not overlap.",
      ),
    side: z
      .enum(["auto", "left", "right"])
      .default("auto")
      .describe('Where the labels go; "auto" picks the side where most markers are.'),
    reveal: reveal.describe('"click" adds one callout per click/→ and spotlights it while earlier ones step back; "auto" shows them all with the slide.'),
  }),
  example: {
    headline: "Feedback lands <em>on the slide</em>, and the agent picks it up from there.",
    image: "assets/sample-screenshot.jpg",
    alt: "The Decktron editor with a slide open",
    url: "decktron.app/decks/launch/edit",
    callouts: [
      { x: 71.5, y: 2.9, label: "Comment on any element", detail: "Press C, click a heading or a chart and type what should change." },
      { x: 92.9, y: 8.4, label: "Two comments still open", detail: "The tab counts what is unresolved, so nothing slips between rounds." },
      { x: 61.8, y: 47.3, label: "Pinned to what it is about", detail: "The agent lists the pins over MCP, fixes each element and resolves it." },
    ],
    reveal: "click",
  },
  variants: [
    {
      label: "fewest",
      fill: {
        image: "assets/sample-screenshot.jpg",
        callouts: [{ x: 90, y: 48.7, label: "Speaker notes sit beside the slide" }],
      },
    },
    {
      label: "left",
      fill: {
        headline: "The slide list mirrors the deck folder.",
        image: "assets/sample-screenshot.jpg",
        callouts: [
          { x: 7.4, y: 66, label: "One file per slide", detail: "Git shows exactly which slide changed." },
          { x: 4.3, y: 97, label: "Add from a template", detail: "Templates render in the deck's own theme." },
        ],
      },
    },
    {
      label: "crowded",
      fill: {
        headline: "The inspector holds everything about one slide.",
        image: "assets/sample-screenshot.jpg",
        callouts: [
          { x: 85, y: 17.7, label: "The title is the claim", detail: "Read in order, the titles alone tell the story." },
          { x: 85, y: 26.1, label: "Section", detail: "Groups slides into the chapters shown in the player." },
          { x: 82, y: 30.9, label: "Hide without deleting", detail: "Skipped when presenting and exporting, kept in the deck." },
          { x: 85, y: 48, label: "Speaker notes", detail: "Shown in presenter view and printed with the handout." },
        ],
        reveal: "auto",
      },
    },
    {
      label: "most-and-longest",
      fill: {
        headline: "A reviewer finds it all in one window, from open comments and notes to the <em>button that starts a talk</em>.",
        image: "assets/sample-screenshot.jpg",
        url: "decktron.app/decks/quarterly-business-review/edit",
        callouts: [
          { x: 96.6, y: 2.9, label: "Present straight from the editing window", detail: "The player runs the same HTML as the canvas, so the room sees exactly what you reviewed." },
          { x: 92.9, y: 8.3, label: "Open comments, counted on the tab label", detail: "Each one is pinned to an element of the slide, and the agent resolves it over MCP." },
          { x: 83, y: 37.9, label: "Speaker notes beside the slide canvas", detail: "Edited next to the slide, shown in presenter view, exported with the PDF handout." },
          { x: 90, y: 86.9, label: "Saved per slide, never per whole deck", detail: "Two people can edit different slides at the same time without overwriting each other." },
        ],
        reveal: "click",
      },
    },
  ],
  title: (fill) =>
    fill.headline ? plain(fill.headline) : fill.alt ?? fill.callouts.map((c) => c.label).join(", "),
  render: (fill) => {
    const click = fill.reveal === "click";
    const items = fill.callouts;
    const meanX = items.reduce((s, c) => s + c.x, 0) / items.length;
    const left = fill.side === "left" || (fill.side === "auto" && meanX < 42);
    const dense = needsDense(items);
    const anchors = layoutLabels(items, dense);
    const alt = fill.alt ?? (fill.headline ? plain(fill.headline) : "Screenshot");

    const ys = items.map((c) => Number(num(c.y, 1, 99)));
    const as = anchors.map((v) => (v / IMG_H) * 100);
    const dir = items.map((_, i) => (Math.abs(as[i] - ys[i]) < 0.6 ? 0 : as[i] > ys[i] ? 1 : -1));
    const elbow = elbowOffsets(ys, as, dir);
    const delay = (ms: number) => (ms ? ` data-delay="${ms}ms"` : "");
    // The screenshot settles first; then one callout every 90 ms (ring, leader, label), or one per click.
    const first = fill.headline ? 640 : 520;

    const groups = items
      .map((c, i) => {
        const x = num(c.x, 1, 99);
        const [y, a] = [ys[i], as[i]];
        const kind = ["is-up", "is-flat", "is-down"][dir[i] + 1];
        const top = dir[i] ? Math.min(a, y) : y;
        const e = elbow[i] === GUT / 2 ? "" : `--e:${elbow[i]}px;`;
        const span = left ? `right:${num(100 - Number(x))}%` : `left:${x}%`;
        const base = click ? 0 : first + i * 90;
        const s = step(fill.reveal, i + 1);
        const f = click ? ` data-focus="${i + 1}"` : "";
        return (
          `<i class="t-mk" aria-hidden="true" style="left:${x}%;top:${y}%" data-anim="pop"${delay(base)}${s}><i${f}></i></i>` +
          `<i class="t-ln ${kind}" aria-hidden="true" style="${e}${span};top:${num(top)}%;height:${num(dir[i] ? Math.abs(a - y) : 0)}%"><i class="t-lw" data-anim="clip-reveal" data-duration="${click ? 420 : 520}ms"${delay(base + (click ? 80 : 110))}${s}><i${f}></i></i></i>` +
          `<div class="t-lab" style="${e}top:${num(a)}%" data-anim="${left ? "fade-right" : "fade-left"}" data-duration="${click ? 460 : 560}ms"${delay(base + (click ? 170 : 220))}${s}><span${f}><strong>${text(c.label)}</strong>${c.detail ? `<p>${text(c.detail)}</p>` : ""}</span></div>`
        );
      })
      .join("");

    return `${scopedStyle(css)}
<div class="${cls("content", "t-screenshot-callouts", fill.headline && "has-head", left && "is-left", dense && "is-dense", plain(fill.headline ?? "").length > 80 && "is-long")}">
  ${fill.headline ? `<h2 class="h2 t-head" data-anim="mask-up" data-duration="860ms">${rich(fill.headline)}</h2>` : ""}
  <div class="fill t-row"><div class="t-stage" data-anim="zoom-in" data-duration="1200ms"${fill.headline ? ` data-delay="120ms"` : ""}>
    <div class="shot"><div class="bar"><i></i><i></i><i></i>${fill.url ? `<span>${text(fill.url)}</span>` : ""}</div><img src="${attr(fill.image)}" alt="${attr(alt)}"></div>
    <div class="t-ov">${groups}</div>
  </div></div>
</div>`;
  },
});
