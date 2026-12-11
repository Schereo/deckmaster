import { z } from "zod";
import { attr, cls, defineTemplate, image, line, rich, richLine, scopedStyle, text } from "../kit.js";

/*
 * The scrim is the theme's own background, near-solid behind the text and
 * fading out over the photo, so the text and the stage chrome (brand, page
 * number) keep the theme's ink and stay readable on bright, busy pictures.
 */
const css = `
.t-title-image.bleed { background: var(--dm-bg); overflow: hidden; }
.t-title-image .t-photo { position: absolute; inset: -2%; }
.t-title-image .t-photo > img { display: block; width: 100%; height: 100%; object-fit: cover; }
.t-title-image.bleed::after {
  background:
    linear-gradient(0deg, color-mix(in srgb, var(--dm-bg) 82%, transparent), color-mix(in srgb, var(--dm-bg) 50%, transparent) 70px, transparent 165px),
    linear-gradient(90deg, var(--dm-bg) 38%, color-mix(in srgb, var(--dm-bg) 93%, transparent) 46%,
    color-mix(in srgb, var(--dm-bg) 78%, transparent) 54%, color-mix(in srgb, var(--dm-bg) 50%, transparent) 63%,
    color-mix(in srgb, var(--dm-bg) 22%, transparent) 73%, color-mix(in srgb, var(--dm-bg) 6%, transparent) 82%, transparent 90%);
}
.t-title-image.bleed.bottom::after {
  background: linear-gradient(180deg, color-mix(in srgb, var(--dm-bg) 90%, transparent), color-mix(in srgb, var(--dm-bg) 70%, transparent) 90px,
    color-mix(in srgb, var(--dm-bg) 26%, transparent) 170px, transparent 240px);
}
.t-title-image .t-text { max-width: 800px; margin: auto 0; }
.t-title-image .t-title { font-size: 104px; line-height: 1; letter-spacing: -0.035em; word-spacing: 0.05em; padding: 0.04em 0 0.14em; }
.t-title-image.is-s .t-title { font-size: 144px; line-height: 0.98; letter-spacing: -0.04em; }
.t-title-image.is-m .t-title { font-size: 88px; line-height: 1; }
.t-title-image.is-l .t-text { max-width: 860px; }
.t-title-image.is-l .t-title { font-size: 76px; line-height: 1.04; }
.t-title-image .t-sub { margin-top: 20px; font-size: 32px; line-height: 1.38; text-wrap: pretty; }
.t-title-image .t-foot {
  position: relative; display: flex; flex-wrap: wrap; align-items: flex-end; gap: 12px 56px;
  max-width: 860px; margin-top: 40px; padding-top: 34px; font-size: 24px; line-height: 1.35; color: var(--dm-ink-2);
}
.t-title-image .t-foot::before { content: ""; position: absolute; left: 0; top: 0; width: 96px; height: 6px; background: var(--dm-accent); }
.t-title-image .t-foot p { margin: 0; }
.t-title-image .t-who strong { display: block; font-size: 28px; font-weight: 700; color: var(--dm-ink); }
.t-title-image .t-meta { color: var(--dm-ink-3); }
.t-title-image.at-bottom {
  display: grid; grid-template: auto auto / minmax(0, 1fr) auto; align-content: end; align-items: end; column-gap: 96px;
}
.t-title-image.at-bottom::before {
  content: ""; grid-area: 1 / 1 / 3 / 3; align-self: stretch; position: relative; z-index: -1; margin: -240px -120px -140px;
  background: linear-gradient(0deg, var(--dm-bg), color-mix(in srgb, var(--dm-bg) 94%, transparent) calc(100% - 240px),
    color-mix(in srgb, var(--dm-bg) 70%, transparent) calc(100% - 170px), color-mix(in srgb, var(--dm-bg) 36%, transparent) calc(100% - 100px),
    color-mix(in srgb, var(--dm-bg) 10%, transparent) calc(100% - 40px), transparent);
}
.t-title-image.at-bottom .t-text { display: contents; }
.t-title-image.at-bottom .t-title { grid-area: 1 / 1 / 2 / 3; max-width: none; font-size: 120px; }
.t-title-image.at-bottom.is-s .t-title { font-size: 168px; }
.t-title-image.at-bottom.is-m .t-title { font-size: 104px; }
.t-title-image.at-bottom.is-l .t-title { font-size: 88px; }
.t-title-image.at-bottom .t-sub { grid-area: 2 / 1; max-width: 1000px; }
.t-title-image.at-bottom .t-foot { grid-area: 2 / 2; flex-direction: column; align-items: flex-end; gap: 6px; text-align: right; }
.t-title-image.at-bottom .t-foot::before { left: auto; right: 0; }
`;

const plain = (value: string) => value.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

/** Word pace for the title: the last word starts by about 0.6 s whatever its length. */
const wordPace = (title: string) => Math.round(Math.min(65, Math.max(30, 460 / Math.max(1, plain(title).split(" ").length - 1))));

function splitPresenter(value: string): { name: string; role: string } {
  const i = value.indexOf(",");
  return i < 0 ? { name: value, role: "" } : { name: value.slice(0, i).trim(), role: value.slice(i + 1).trim() };
}

export default defineTemplate({
  id: "title-image",
  kind: "slide",
  name: "Title over photo",
  category: "opening",
  useWhen: "The opening slide over a full-bleed photo, with the title on a scrim at the left or along the bottom.",
  motion: ["entrance", "ambient"],
  notes:
    "The photo is the img in .bleed .t-photo (set object-position on the img to choose the crop): the .t-photo wrapper settles out of a blurred zoom (zoom-in, 2 s) while the img drifts with ken-burns, so the two transforms never share a node; remove data-motion for a still photo. The title rises word by word over the scrim as the photo settles. Its ::after scrim is the theme background: solid to 38% and eased out by 90% on the left, plus a soft band along the bottom for the page number, so text and stage chrome keep the theme's ink on any photo; keep .t-text (800px) on the solid part. placement \"bottom\" sets .bleed.bottom (a firm top band behind the brand) and .content.at-bottom, a grid whose ::before scrim grows with the text and fades out 240px above it; the title then spans the full width. Title sizes step with plain-text length: .is-s (144px, bottom 168px) up to 16 characters, default 104px (bottom 120px), .is-m over 36, .is-l over 60. The accent is <em> in the title plus the short bar over the credits (.t-foot::before).",
  fill: z.object({
    title: richLine(90, "The talk's claim or name; under about 60 characters reads best over a photo."),
    subtitle: line(140, "One sentence: what the audience should believe or take away.").optional(),
    image: image("A photo with calm space on the text side; it is cropped to fill the slide."),
    presenter: line(80, 'Name and role, e.g. "Ilse Brandt, Port Operations". The part before the first comma is set bold.').optional(),
    meta: line(70, "Event and date.").optional(),
    placement: z
      .enum(["left", "bottom"])
      .default("left")
      .describe('"left": text and scrim on the left, photo free on the right. "bottom": text along the bottom under a wide photo.'),
  }),
  example: {
    title: "The harbour runs on <em>shore power</em> by 2028.",
    subtitle: "How 14 berths, two grid upgrades and one tariff change take diesel generators off the quay.",
    image: "assets/sample-photo.svg",
    presenter: "Ilse Brandt, Head of Port Operations",
    meta: "Port Energy Forum, Rotterdam, 22 April 2026",
    placement: "left",
  },
  variants: [
    {
      label: "left-minimal",
      fill: { title: "Open water", image: "assets/sample-photo.svg", meta: "Harbour Board, 3 June 2026" },
    },
    {
      label: "bottom-short",
      fill: { title: "Ten years of <em>open water</em>", image: "assets/sample-photo.svg", placement: "bottom" },
    },
    {
      label: "bottom-full",
      fill: {
        title: "Shore power at every berth by 2028, paid for by the <em>berth fees</em> we already charge",
        subtitle: "A plan for 14 berths, two grid connections and a tariff that makes plugging in cheaper than running the engines.",
        image: "assets/sample-photo.svg",
        presenter: "Ilse Brandt, Head of Port Operations, Halvering Port Authority",
        meta: "Port Energy Forum, Rotterdam, 22 April 2026",
        placement: "bottom",
      },
    },
    {
      label: "left-longest",
      fill: {
        title: "Shore power at every berth by 2028, paid for by the <em>berth fees</em> we already charge",
        subtitle: "A plan for 14 berths, two grid connections and a tariff that makes plugging in cheaper than running the engines.",
        image: "assets/sample-photo.svg",
        presenter: "Ilse Brandt, Head of Port Operations, Halvering Port Authority",
        meta: "Port Energy Forum, Rotterdam, 22 April 2026",
      },
    },
  ],
  title: (fill) => plain(fill.title),
  render: (fill) => {
    const bottom = fill.placement === "bottom";
    const length = plain(fill.title).length;
    const size = length <= 16 ? "is-s" : length <= 36 ? "" : length <= 60 ? "is-m" : "is-l";
    const who = fill.presenter ? splitPresenter(fill.presenter) : null;
    const foot =
      who || fill.meta
        ? `<div class="t-foot" data-anim="fade-up" data-delay="800ms" data-duration="640ms">${
            who ? `<p class="t-who"><strong>${text(who.name)}</strong>${text(who.role)}</p>` : ""
          }${fill.meta ? `<p class="t-meta">${text(fill.meta)}</p>` : ""}</div>`
        : "";
    return `${scopedStyle(css)}
<div class="${cls("bleed", "t-title-image", bottom && "bottom")}"><div class="t-photo" data-anim="zoom-in" data-duration="2000ms" data-ease="cubic-bezier(0.25, 0.6, 0.3, 1)"><img src="${attr(fill.image)}" alt="" data-motion="ken-burns"></div></div>
<div class="${cls("content", "t-title-image", bottom && "at-bottom", size)}">
  <div class="t-text">
    <h1 class="h1 t-title" data-anim="words" data-delay="150ms" data-word-stagger="${wordPace(fill.title)}ms" data-duration="860ms">${rich(fill.title)}</h1>
    ${fill.subtitle ? `<p class="sub t-sub" data-anim="fade-up" data-delay="600ms" data-duration="680ms">${text(fill.subtitle)}</p>` : ""}
  </div>
  ${foot}
</div>`;
  },
});
