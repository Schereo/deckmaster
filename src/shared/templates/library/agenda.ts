import { z } from "zod";
import { cls, defineTemplate, line, rich, scopedStyle, text } from "../kit.js";

const css = `
.t-agenda { --t-size: 60px; --t-pad: 26px; }
.t-agenda .t-grid { display: grid; grid-template-columns: max-content minmax(0, 1fr); column-gap: 64px; }
.t-agenda.no-time .t-grid { grid-template-columns: minmax(0, 1fr); }
.t-agenda .t-grid .t-head {
  grid-column: -2; margin: 0 0 40px; max-width: none;
  font-size: 36px; font-weight: 400; line-height: 1.3; letter-spacing: -0.005em; color: var(--dm-ink-2);
}
.t-agenda .t-items { grid-column: 1 / -1; display: grid; grid-template-columns: subgrid; }
.t-agenda .t-items > li {
  position: relative; grid-column: 1 / -1; display: grid; grid-template-columns: subgrid;
  align-items: baseline; padding: var(--t-pad) 0 calc(var(--t-pad) + 2px);
}
.t-agenda .t-items > li:first-child { border-top-color: var(--dm-ink-3); }
.t-agenda .t-items strong {
  margin: 0; font-family: var(--dm-display-font); font-size: var(--t-size); line-height: 1.06;
  font-weight: 700; letter-spacing: -0.02em; color: var(--dm-ink); text-wrap: balance;
}
.t-agenda .t-items p { margin-top: 10px; font-size: 28px; line-height: 1.35; color: var(--dm-ink-2); }
.t-agenda .t-time {
  min-width: 120px; font-size: 26px; font-weight: 600; letter-spacing: 0.01em;
  color: var(--dm-ink-3); font-variant-numeric: tabular-nums; white-space: nowrap;
}
.t-agenda.is-few { --t-pad: 36px; }
.t-agenda.is-few.is-bare { --t-size: 64px; }
.t-agenda.is-big { --t-size: 72px; }
.t-agenda.is-few.is-bare.is-big { --t-size: 100px; --t-pad: 34px; }
.t-agenda.is-few.is-bare.is-big .t-items strong { letter-spacing: -0.03em; }
.t-agenda.is-dense { --t-size: 42px; --t-pad: 15px; }
.t-agenda.is-dense .t-items p { margin-top: 4px; font-size: 24px; }
.t-agenda.is-dense .t-time { font-size: 24px; }
.t-agenda.is-many { --t-size: 54px; --t-pad: 22px; }
.t-agenda.is-many.is-big { --t-size: 60px; }
.t-agenda.has-current li:not(.is-now) :is(strong, .t-time) { color: var(--dm-ink-3); }
.t-agenda.has-current li:not(.is-now) p { color: color-mix(in srgb, var(--dm-ink-3) 82%, var(--dm-bg)); }
.t-agenda.has-current li.is-done :is(strong, .t-time) { color: color-mix(in srgb, var(--dm-ink-3) 60%, var(--dm-bg)); }
.t-agenda.has-current li.is-done p { color: color-mix(in srgb, var(--dm-ink-3) 52%, var(--dm-bg)); }
.t-agenda .is-now .t-time { color: var(--dm-ink); }
.t-agenda .t-mark { position: absolute; left: 0; right: 0; top: -2px; height: 4px; background: var(--dm-accent); }
`;

const strip = (s: string) => s.replace(/<[^>]+>/g, "");

export default defineTemplate({
  id: "agenda",
  kind: "slide",
  name: "Agenda",
  category: "structure",
  useWhen: "What the talk covers, in order; reuse it between chapters with the current part highlighted.",
  motion: ["entrance", "stagger"],
  notes:
    "A programme, not a table of cards: the parts are an ol.rules (.t-items) on one grid (.t-grid) with subgrid rows, times hang in the left column (.t-time) and titles (strong) with their detail (p) share the right one; without any time the gutter disappears. Title size and row padding are --t-size and --t-pad on the root; the density classes set them (.is-few for three parts, .is-bare without details, .is-big when every title is short, .is-dense and .is-many for five or six), so change those two variables rather than the font sizes. Set current to highlight a part: its row gets .is-now and an accent rule (.t-mark), parts already covered (.is-done) fade furthest and the ones still to come stay readable in --dm-ink-3; no row changes size, so the same slide can be copied between chapters. The headline (.h2.t-head) is deliberately a quiet line that masks up as one piece; keep the list the focal point: its rows rise out of their own rule lines one after another (mask-up, data-stagger 70ms), and the .t-mark of the current part grows across once the last row has landed.",
  fill: z
    .object({
      headline: z
        .string()
        .trim()
        .min(1)
        .max(120)
        .refine((s) => strip(s).length <= 80, { message: "At most 80 characters, not counting <em> markup" })
        .describe(
          "Optional quiet line above the list, e.g. where the talk leads; at most 80 characters (markup not counted). Not just 'Agenda'. May mark key words with <em>…</em>.",
        )
        .optional(),
      items: z
        .array(
          z.object({
            title: line(40, "The part in a few words; short titles (up to about 22 characters) are set larger."),
            detail: line(70, "One line on what it covers.").optional(),
            time: line(12, "Duration or start time, e.g. '10 min' or '14:30'; give it on every item or on none.").optional(),
          }),
        )
        .min(3)
        .max(6)
        .describe("Three to six parts of the talk, in order."),
      current: z
        .number()
        .int()
        .min(0)
        .max(5)
        .optional()
        .describe(
          "0-based index of the part we are in now (0 is the first item, like every index in the library; section-break's part.current alone counts from 1): it is highlighted, parts before it fade as done, later ones dim. Leave out for the opening agenda.",
        ),
    })
    .refine((f) => f.current === undefined || f.current < f.items.length, {
      message: "current must point at one of the items (0-based)",
      path: ["current"],
    }),
  example: {
    headline: "Four parts, forty-five minutes, <em>one decision</em> at the end.",
    items: [
      { title: "Where the eleven weeks go", detail: "412 permits traced through three offices", time: "10 min" },
      { title: "What the pilot changed", detail: "Six months of parallel review in the north district", time: "15 min" },
      { title: "Rolling it out citywide", detail: "Staff, case system and a schedule for 2026", time: "10 min" },
      { title: "The decision we need", detail: "One routing rule, no new budget line", time: "10 min" },
    ],
  },
  variants: [
    {
      label: "fewest",
      fill: { items: [{ title: "Why it takes so long" }, { title: "What the pilot did" }, { title: "What we ask" }] },
    },
    {
      label: "between-chapters",
      fill: {
        items: [
          { title: "Where the eleven weeks go", detail: "412 permits traced through three offices", time: "14:00" },
          { title: "What the pilot changed", detail: "Six months of parallel review in the north district", time: "14:10" },
          { title: "Rolling it out citywide", detail: "Staff, case system and a schedule for 2026", time: "14:25" },
          { title: "The decision we need", detail: "One routing rule, no new budget line", time: "14:35" },
        ],
        current: 2,
      },
    },
    {
      label: "three-longest",
      fill: {
        headline: "Three questions the building committee asked us to answer before the vote.",
        items: [
          { title: "Why permits take eleven weeks right now", detail: "412 permits traced through building control, fire and heritage", time: "20 min" },
          { title: "What six months of parallel review did", detail: "Median time in the north district fell from eleven to five weeks", time: "15 min" },
          { title: "What a rollout to all districts requires", detail: "Training for 140 reviewers and changes to the shared case system", time: "10 min" },
        ],
        current: 0,
      },
    },
    {
      label: "five-times-only",
      fill: {
        items: [
          { title: "Welcome and context", time: "13:00" },
          { title: "Findings from the permit audit", time: "13:10" },
          { title: "Pilot results", time: "13:40" },
          { title: "Break", time: "14:15" },
          { title: "Questions from the committee", time: "14:30" },
        ],
      },
    },
    {
      label: "six-bare-longest",
      fill: {
        headline: "Six parts, from the waiting we measured to the routing rule we want to change.",
        items: [
          { title: "Why permits take eleven weeks right now", time: "13:30-13:45" },
          { title: "Where the weeks go between two offices", time: "13:45-14:00" },
          { title: "What six months of parallel review did", time: "14:00-14:20" },
          { title: "What a rollout to all districts requires", time: "14:20-14:35" },
          { title: "Risks and how the pilot handled them", time: "14:35-14:50" },
          { title: "The routing rule we ask you to change", time: "14:50-15:00" },
        ],
        current: 3,
      },
    },
    {
      label: "most-and-longest",
      fill: {
        headline: "Six parts, from the waiting we measured to the routing rule we want to change.",
        items: [
          { title: "Why permits take eleven weeks right now", detail: "412 permits traced through building control, fire and heritage", time: "13:30-13:45" },
          { title: "Where the weeks go between two offices", detail: "Six of eleven weeks are spent in queues between two sign-offs", time: "13:45-14:00" },
          { title: "What six months of parallel review did", detail: "Median time in the north district fell from eleven to five weeks", time: "14:00-14:20" },
          { title: "What a rollout to all districts requires", detail: "Training for 140 reviewers and changes to the shared case system", time: "14:20-14:35" },
          { title: "Risks and how the pilot handled them", detail: "Conflicting conditions, rework and what the reviewers told us", time: "14:35-14:50" },
          { title: "The routing rule we ask you to change", detail: "One decision today, effective from the first of March 2026", time: "14:50-15:00" },
        ],
        current: 5,
      },
    },
  ],
  title: (fill) =>
    fill.headline
      ? strip(fill.headline)
      : `What this talk covers: ${fill.items.map((i) => i.title).join(", ")}`,
  render: (fill) => {
    const n = fill.items.length;
    const current = fill.current ?? -1;
    const hasTime = fill.items.some((i) => i.time);
    const bare = !fill.items.some((i) => i.detail);
    const longest = Math.max(...fill.items.map((i) => i.title.length));
    // Room to grow: three parts, four without details, or five and six without details, all with short titles.
    const big = longest <= (n === 3 && bare ? 22 : 26) && (n === 3 || bare);
    // The rows rise out of their own rule lines one after another (the list is the focal point);
    // the accent rule of the current part snaps across once the last row has landed.
    const start = fill.headline ? 200 : 100;
    const markAt = start + (n - 1) * 70 + 420;
    const items = fill.items
      .map((item, i) => {
        const now = i === current;
        const time = hasTime ? `<span class="t-time">${text(item.time ?? "")}</span>` : "";
        const detail = item.detail ? `<p>${text(item.detail)}</p>` : "";
        const mark = now ? `<i class="t-mark" aria-hidden="true" data-anim="grow-x" data-delay="${markAt}ms" data-duration="560ms" data-ease="snap"></i>` : "";
        const state = now ? ` class="is-now" aria-current="step"` : i < current ? ` class="is-done"` : "";
        return `<li${state}>${time}<div><strong>${text(item.title)}</strong>${detail}</div>${mark}</li>`;
      })
      .join("");
    return `${scopedStyle(css)}
<div class="${cls("content", "t-agenda", n === 3 && "is-few", bare && "is-bare", big && "is-big", n > 4 && (bare ? "is-many" : "is-dense"), !hasTime && "no-time", current >= 0 && "has-current")}">
  <div class="fill t-grid">
    ${fill.headline ? `<h2 class="h2 t-head" data-anim="mask-up" data-duration="800ms">${rich(fill.headline)}</h2>` : ""}
    <ol class="rules t-items" data-stagger="70ms" data-anim-children="mask-up" data-delay="${start}ms" data-duration="760ms">${items}</ol>
  </div>
</div>`;
  },
});
