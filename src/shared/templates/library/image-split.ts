import { z } from "zod";
import { attr, cls, defineTemplate, image, line, reveal, rich, richLine, scopedStyle, step, text } from "../kit.js";

// Geometry follows `fit`, with or without an image, so a placeholder previews
// the final composition. Cover: a .bleed panel from the slide edge, lined up
// with .content. Contain: the picture uncropped on a mat that bleeds the same way.
// Print and reduced motion drop the transform of every [data-anim] element, so
// the right-side mirror (which makes the wipe start at the slide edge) sits on
// elements without data-anim, or on ones that look the same either way.
const css = `
.t-image-split {
  --is-media: 880px; --is-gap: 104px; --is-r: var(--dm-radius); --is-cap: 76px; --is-pad: 48px;
  --is-mat: color-mix(in srgb, var(--dm-ink) 6%, var(--dm-bg)); --is-focus: 50% 50%;
}
.t-image-split.is-contain { --is-media: 960px; --is-gap: 96px; }
.t-image-split .split { grid-template-columns: var(--is-media) 1fr; gap: var(--is-gap); }
.t-image-split.is-right .split { grid-template-columns: 1fr var(--is-media); }
.t-image-split.is-right .t-media { order: 2; }
.t-image-split .t-media { position: relative; align-self: stretch; display: flex; flex-direction: column; justify-content: center; }
.t-image-split.bleed {
  top: 160px; bottom: 140px; left: 0; right: auto; width: calc(var(--is-media) + 120px);
  overflow: hidden; border-radius: 0 var(--is-r) var(--is-r) 0;
}
.t-image-split.bleed.has-caption { bottom: calc(140px + var(--is-cap)); }
.t-image-split.bleed::after { display: none; }
.t-image-split.bleed.is-right { left: auto; right: 0; transform: scaleX(-1); }
.t-image-split .t-wipe { position: absolute; inset: 0 0 0 -2px; border-radius: inherit; }
.t-image-split .t-pic { position: absolute; inset: 0; }
.t-image-split .t-pic > img { display: block; width: 100%; height: 100%; object-fit: cover; object-position: var(--is-focus); }
.t-image-split.bleed.is-right .t-pic > img { transform: scaleX(-1); }
.t-image-split .t-wipe::after {
  content: ""; position: absolute; inset: 0; border-radius: inherit; pointer-events: none;
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--dm-ink) 14%, transparent);
}
.t-image-split .t-caption { margin: 0; font-size: 20px; line-height: 1.4; color: var(--dm-ink-3); text-wrap: balance; }
.t-image-split.is-cover > .split > .t-media > .t-caption { position: absolute; left: 0; right: 0; bottom: 0; height: calc(var(--is-cap) - 20px); }
.t-image-split.is-cover.has-caption .t-copy { padding-bottom: var(--is-cap); }
.t-image-split.is-cover.has-caption .t-frame { margin-bottom: var(--is-cap); }
.t-image-split .t-frame {
  position: relative; margin: 0; padding: var(--is-pad) var(--is-pad) var(--is-pad) 0;
  display: flex; flex-direction: column; align-items: center;
}
.t-image-split.is-right .t-frame { padding: var(--is-pad) 0 var(--is-pad) var(--is-pad); }
.t-image-split .t-mat {
  position: absolute; top: 0; bottom: 0; left: -160px; width: calc(100% + 160px);
  background: var(--is-mat); border-radius: var(--is-r);
}
.t-image-split.is-right .t-mat { left: auto; right: -160px; transform: scaleX(-1); }
.t-image-split .t-frame > img {
  position: relative; display: block; width: auto; height: auto; max-width: 100%; max-height: 580px;
  border-radius: calc(var(--is-r) * 0.6); outline: 1px solid var(--dm-line); outline-offset: -1px;
}
.t-image-split .t-frame .t-caption { position: relative; align-self: stretch; margin-top: 22px; text-align: center; }
.t-image-split .t-frame.is-empty { flex: 1; align-items: stretch; }
.t-image-split .figure-placeholder {
  position: relative; flex: 1; aspect-ratio: auto; flex-direction: column; gap: 20px;
  border-color: color-mix(in srgb, var(--dm-ink) 18%, transparent);
}
.t-image-split .figure-placeholder svg { width: 64px; height: 64px; }
.t-image-split .t-head { font-size: 60px; line-height: 1.08; }
.t-image-split.is-short .t-head { font-size: 68px; line-height: 1.04; }
.t-image-split.is-long .t-head { font-size: 52px; line-height: 1.1; }
.t-image-split .t-body { margin: 32px 0 0; font-size: 28px; line-height: 1.45; max-width: 640px; text-wrap: pretty; }
.t-image-split .t-points { margin-top: 44px; }
.t-image-split .t-points > li { padding: 20px 0; font-size: 26px; line-height: 1.35; font-weight: 500; color: var(--dm-ink); }
.t-image-split.is-dense .t-body { margin-top: 24px; font-size: 24px; }
.t-image-split.is-dense .t-points { margin-top: 32px; }
.t-image-split.is-dense .t-points > li { padding: 15px 0; font-size: 24px; }
`;

const ICON = `<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><rect x="6" y="12" width="52" height="40" rx="5"/><circle cx="22" cy="26" r="5"/><path d="M8 46l16-14 12 10 8-6 12 10"/></svg>`;

export default defineTemplate({
  id: "image-split",
  kind: "slide",
  name: "Image beside text",
  category: "visual",
  useWhen: "A photo, diagram or screenshot beside a headline, with a sentence or a few short points.",
  motion: ["entrance", "stagger", "steps"],
  notes:
    "Photos (fit \"cover\") are a .bleed panel that runs off the slide edge on their side, lined up with the top and bottom of .content; diagrams and screenshots (\"contain\") sit uncropped in .t-frame on a quiet .t-mat that bleeds the same way, and a missing image leaves a .figure-placeholder in the geometry of its fit. The text is .t-copy in the other .split column: widen the picture with --is-media (880px cover, 960px contain) and tune --is-gap, --is-focus (object-position of a cover photo) and --is-mat (the backdrop). Motion: the panel (.t-wipe) or mat wipes open from the slide edge while the photo in .t-pic settles from a zoom-in (a contained image rises onto its mat), then the headline masks up and body and points follow in one quick stagger; with reveal \"click\" each point rises on its click. On the right side the .bleed is mirrored with scaleX(-1) and its img flipped back, so the wipe starts at the slide edge; keep data-anim on .t-wipe and .t-pic, never on an element with a transform of its own, since print and reduced motion drop those transforms.",
  fill: z.object({
    headline: richLine(100, "What the image shows or proves, as a full sentence."),
    body: line(200, "One or two sentences on what to look at.").optional(),
    points: z
      .array(line(60, "One short line."))
      .min(2)
      .max(3)
      .optional()
      .describe("Two or three short lines instead of, or after, the body."),
    image: image("The picture. Without one, a placeholder in the same geometry marks its place.").optional(),
    fit: z
      .enum(["cover", "contain"])
      .default("cover")
      .describe('"cover" fills a panel that bleeds off the slide edge (photos); "contain" shows the whole image on a quiet backdrop (diagrams, screenshots). Also shapes the placeholder while the image is missing.'),
    side: z.enum(["left", "right"]).default("left").describe("Which side the image takes."),
    caption: line(120, "A small caption or credit under the image.").optional(),
    alt: line(140, "What the image shows, for screen readers (defaults to the caption); also labels the placeholder.").optional(),
    reveal: reveal.describe('"click" reveals the points one per click; "auto" shows them with the slide.'),
  }),
  example: {
    headline: "The evening ferry now carries <em>more commuters</em> than the 8 am boat.",
    body: "Since the shipyard moved to two shifts, 61 percent of weekday passengers board after 17:00. The timetable still assumes a morning peak.",
    image: "assets/sample-photo.svg",
    fit: "cover",
    side: "left",
    caption: "Lakeside pier at 18:40. Passenger counts: ferry operator, September to November 2025.",
    alt: "The lakeside pier at dusk",
    reveal: "auto",
  },
  variants: [
    {
      label: "contain-points-click",
      fill: {
        headline: "Reviewers comment on the slide itself, so <em>nothing gets lost</em> in email.",
        points: [
          "Press C, click an element, write the comment",
          "The agent reads open comments over MCP",
          "It fixes the slide and resolves the thread",
        ],
        image: "assets/sample-screenshot.jpg",
        fit: "contain",
        side: "right",
        caption: "Edit Studio with two open comments on slide 4",
        reveal: "click",
      },
    },
    {
      label: "placeholder-fewest",
      fill: {
        headline: "Every stop gets a <em>level boarding edge</em>.",
        alt: "Photo of the new platform edge at Marktplatz",
      },
    },
    {
      label: "placeholder-contain-right",
      fill: {
        headline: "Depot staff now see <em>every open repair</em> on one screen.",
        body: "Depot staff see the same list as the control room, sorted by how long each fault has been open.",
        fit: "contain",
        side: "right",
        caption: "Repair board, pilot depot, October 2025",
        alt: "Screenshot of the repair board",
      },
    },
    {
      label: "contain-square",
      fill: {
        headline: "Dr. Lena Brandt has run the <em>night ferry pilot</em> since it began.",
        body: "She built the shift timetable with the shipyard's works council and reports to the board every quarter.",
        image: "assets/sample-portrait.svg",
        fit: "contain",
        side: "left",
        caption: "Lena Brandt, head of ferry operations",
      },
    },
    {
      label: "longest",
      fill: {
        headline:
          "Moving the last boat to 22:10 would carry <em>340 more riders</em> a night at almost no extra cost.",
        body: "The crew is already on shift until the pier closes at 22:30, and fuel for one more crossing costs less than the fares of 40 riders. Night counts come from the September pilot week.",
        points: [
          "The shipyard late shift ends at 21:45 on four days a week",
          "Two bus lines already connect at the pier until 22:40",
          "The noise permit covers departures until 23:00 all year",
        ],
        image: "assets/sample-photo.svg",
        fit: "cover",
        side: "right",
        caption:
          "Pier at closing time, October 2025. Rider estimate: ferry operator survey of 1,260 shipyard staff, September 2025.",
      },
    },
  ],
  title: (fill) => fill.headline.replace(/<[^>]+>/g, ""),
  render: (fill) => {
    const click = fill.reveal === "click";
    const head = fill.headline.replace(/<[^>]+>/g, "");
    const side = `is-${fill.side}`;
    const cover = fill.fit === "cover";
    const alt = attr(fill.alt ?? fill.caption ?? "");
    const caption = (delay: number) =>
      fill.caption ? `<p class="t-caption" data-anim="fade" data-duration="600ms" data-delay="${delay}ms">${text(fill.caption)}</p>` : "";
    const mat = `<div class="t-mat" aria-hidden="true" data-anim="clip-reveal" data-duration="900ms"></div>`;

    // The picture is the hero: the panel (or mat) wipes open from the slide edge
    // at 0 ms while the picture settles inside it; the copy follows from 180 ms.
    let media: string;
    let bleed = "";
    if (fill.image && cover) {
      bleed = `<div class="${cls("bleed plain t-image-split", side, fill.caption && "has-caption")}"><div class="t-wipe" data-anim="clip-reveal" data-duration="1000ms"><div class="t-pic" data-anim="zoom-in" data-duration="1700ms" data-ease="cubic-bezier(0.25, 1, 0.5, 1)"><img src="${attr(fill.image)}" alt="${alt}"></div></div></div>\n`;
      media = caption(820);
    } else if (fill.image) {
      media = `<figure class="t-frame">${mat}<img src="${attr(fill.image)}" alt="${alt}" data-anim="rise" data-duration="1000ms" data-delay="200ms">${caption(820)}</figure>`;
    } else {
      const slot = `<figure class="t-frame is-empty">${mat}<div class="figure-placeholder" data-anim="fade" data-delay="240ms">${ICON}<span>${fill.alt ? text(fill.alt) : "Image to come"}</span></div>${cover ? "" : caption(700)}</figure>`;
      media = cover ? slot + caption(700) : slot;
    }

    const lead = fill.body ? 560 : 480;
    const points = fill.points
      ? `<ul class="rules t-points"${click ? "" : ` data-stagger="80ms" data-anim-children="fade-up" data-duration="620ms" data-delay="${lead}ms"`}>${fill.points
          .map((p, i) => `<li${click ? ` data-anim="rise" data-duration="620ms"${step(fill.reveal, i + 1)}` : ""}>${text(p)}</li>`)
          .join("")}</ul>`
      : "";

    return `${scopedStyle(css)}
${bleed}<div class="${cls(
      "content t-image-split",
      side,
      cover ? "is-cover" : "is-contain",
      fill.caption && "has-caption",
      head.length <= 44 && "is-short",
      head.length > 72 && "is-long",
      fill.body && fill.points && "is-dense",
    )}">
  <div class="split">
    <div class="t-media">${media}</div>
    <div class="t-copy">
      <h2 class="h2 t-head" data-anim="mask-up" data-duration="900ms" data-delay="180ms">${rich(fill.headline)}</h2>
      ${fill.body ? `<p class="lead t-body" data-anim="fade-up" data-duration="680ms" data-delay="460ms">${text(fill.body)}</p>` : ""}
      ${points}
    </div>
  </div>
</div>`;
  },
});
