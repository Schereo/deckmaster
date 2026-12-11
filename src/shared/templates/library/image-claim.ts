import { z } from "zod";
import { attr, cls, defineTemplate, image, line, num, reveal, rich, richLine, scopedStyle, step, text } from "../kit.js";

// The claim always sits on a dark shade in white type, whatever the theme:
// photos are rarely calm enough for theme ink, and a light theme would wash
// the image out. --ic-shade, --ic-ink and --ic-em carry that choice. The
// marked words take the accent's hue, lifted to a lightness that reads on the
// shade (editorial's deep blue becomes a light periwinkle; light accents stay).
const shade = (alpha: number) => `color-mix(in srgb, var(--ic-shade) ${alpha}%, transparent)`;

const css = `
.t-image-claim {
  --ic-shade: #05070a; --ic-ink: #fff; --ic-ink-2: rgba(255, 255, 255, 0.78);
  --ic-em: color-mix(in srgb, var(--dm-accent) 72%, #fff); --ic-focus: 50% 50%;
}
@supports (color: oklch(from red max(l, 0.5) c h)) {
  .t-image-claim { --ic-em: oklch(from var(--dm-accent) max(l, 0.76) c h); }
}
.t-image-claim.bleed { inset: -24px; overflow: hidden; background: var(--ic-shade); }
.t-image-claim.bleed::after { display: none; }
.t-image-claim .t-photo { position: absolute; inset: 0; }
.t-image-claim .t-photo > img { display: block; width: 100%; height: 100%; object-fit: cover; object-position: var(--ic-focus); }
.t-image-claim .t-shade { position: absolute; inset: 0; }
.t-image-claim.is-left .t-shade {
  background: linear-gradient(90deg, ${shade(88)} 0%, ${shade(78)} 34%, ${shade(44)} 54%, transparent 76%);
  mask-image: linear-gradient(0deg, #000 46%, transparent 98%);
}
.t-image-claim.is-right .t-shade {
  background: linear-gradient(270deg, ${shade(88)} 0%, ${shade(78)} 34%, ${shade(44)} 54%, transparent 76%);
  mask-image: linear-gradient(0deg, #000 46%, transparent 98%);
}
.t-image-claim.is-bottom .t-shade {
  --ic-reach: 34%;
  background: linear-gradient(0deg, ${shade(88)} 0%, ${shade(80)} calc(var(--ic-reach) * 0.6), ${shade(72)} var(--ic-reach),
    ${shade(48)} calc(var(--ic-reach) + 7%), ${shade(22)} calc(var(--ic-reach) + 15%), ${shade(6)} calc(var(--ic-reach) + 22%),
    transparent calc(var(--ic-reach) + 28%));
}
.t-image-claim.is-bottom.is-m .t-shade { --ic-reach: 40%; }
.t-image-claim.is-bottom.is-l .t-shade { --ic-reach: 45%; }
.t-image-claim.content { justify-content: flex-end; }
.t-image-claim .t-text { max-width: 900px; }
.t-image-claim.is-right .t-text { align-self: flex-end; text-align: right; }
.t-image-claim.is-right .t-caption { margin-left: auto; }
.t-image-claim .t-claim {
  font-size: 88px; line-height: 1.04; max-width: none; padding: 0.06em 0 0.16em; color: var(--ic-ink);
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
}
.t-image-claim .t-claim em { color: var(--ic-em); }
.t-image-claim.is-m .t-claim { font-size: 74px; line-height: 1.06; }
.t-image-claim.is-l .t-claim { font-size: 62px; line-height: 1.08; }
.t-image-claim .t-caption {
  width: fit-content; max-width: 760px; margin: 30px 0 0; padding-top: 18px;
  border-top: 1px solid rgba(255, 255, 255, 0.32);
  font-size: 20px; line-height: 1.45; letter-spacing: 0.01em; color: var(--ic-ink-2); text-wrap: pretty;
}
.t-image-claim.is-bottom .t-text {
  max-width: none; display: flex; align-items: flex-end; justify-content: space-between; gap: 96px;
}
.t-image-claim.is-bottom .t-claim { max-width: 1280px; font-size: 96px; }
.t-image-claim.is-bottom.is-m .t-claim { font-size: 80px; }
.t-image-claim.is-bottom.is-l .t-claim { font-size: 66px; }
.t-image-claim.is-bottom .t-caption { flex: none; max-width: 440px; margin: 0 0 12px; text-align: right; text-wrap: balance; }
`;

export default defineTemplate({
  id: "image-claim",
  kind: "slide",
  name: "Image with claim",
  category: "visual",
  useWhen: "A photo is the evidence: one claim set large over a full-bleed image, on its calm side.",
  motion: ["entrance", "steps", "ambient"],
  notes:
    "The photo is a .bleed (24px oversized, on a --ic-shade ground) holding .t-photo, which settles from a slow zoom-in while its img drifts in a ken-burns, and the dark gradient .t-shade; data-chrome=\"light\" keeps the brand and page number white over it. The claim is a .statement in .t-text, anchored to the bottom of .content, and rises word by word (faster per word the longer it is); the caption follows. Type is white on a forced dark shade in every theme: set --ic-shade (e.g. var(--dm-bg)) and --ic-ink for theme colors, --ic-em for the marked words, --ic-focus (object-position) to keep the subject clear of the text. Claims over 56 and 95 characters switch to the smaller .is-m and .is-l sizes, which on bottom placement also raise the shade (--ic-reach: how high it stays dense enough for type, so a short claim leaves more of the photo clear). With reveal \"click\" the photo settles alone first; shade, claim and caption arrive on the first click.",
  fill: z.object({
    claim: richLine(140, "The claim the photo proves, as a full sentence. Under 90 characters reads best."),
    image: image("The photo, landscape and at least 1920 px wide. Bright or busy is fine: the shade keeps the claim readable."),
    placement: z
      .enum(["left", "right", "bottom"])
      .default("left")
      .describe("Where the claim sits. Pick the calm side of the photo, away from its subject."),
    caption: line(120, "A small caption or credit: what and where the photo is, who took it, the source of a figure.").optional(),
    alt: line(160, "What the photo shows, for screen readers. Defaults to the caption.").optional(),
    reveal: reveal.describe('"click" shows the photo alone first and brings in the claim on the first click; "auto" shows both.'),
  }),
  example: {
    claim: "After 6 pm the east quay stands <em>empty for nine hours</em>, while day berths are booked out.",
    image: "assets/sample-photo.svg",
    placement: "left",
    caption: "East quay at 19:30, March 2025. Bookings: port operations log, Q1 2025.",
    alt: "The east quay at dusk, berths empty",
    reveal: "auto",
  },
  variants: [
    {
      label: "right-short-click",
      fill: {
        claim: "The quay is the bottleneck, <em>not the ships</em>.",
        image: "assets/sample-photo.svg",
        placement: "right",
        reveal: "click",
      },
    },
    {
      label: "left-longest",
      fill: {
        claim:
          "Night berths cost a third of the day rate, yet only <em>four of 31 shipping lines</em> have ever booked one. Nobody told the other 27.",
        image: "assets/sample-photo.svg",
        placement: "left",
        caption:
          "East quay, 19:30, photographed for the port authority in March 2025. Bookings: port operations log, January to March.",
      },
    },
    {
      label: "bottom-longest",
      fill: {
        claim:
          "Night berths cost a third of the day rate, yet only <em>four of 31 shipping lines</em> have ever booked one. Nobody told the other 27.",
        image: "assets/sample-photo.svg",
        placement: "bottom",
        caption:
          "East quay, 19:30, photographed for the port authority in March 2025. Bookings: port operations log, January to March.",
      },
    },
    {
      label: "bottom-short",
      fill: {
        claim: "Nine empty hours, <em>every night</em>.",
        image: "assets/sample-photo.svg",
        placement: "bottom",
        caption: "East quay at 19:30, March 2025",
      },
    },
  ],
  title: (fill) => fill.claim.replace(/<[^>]+>/g, ""),
  render: (fill) => {
    const click = fill.reveal === "click";
    const plain = fill.claim.replace(/<[^>]+>/g, "");
    const size = plain.length > 95 ? "is-l" : plain.length > 56 ? "is-m" : "";
    const place = `is-${fill.placement}`;
    const alt = fill.alt ?? fill.caption ?? "";
    // Word pace: a short claim rises grandly, a long one faster, so the last word starts by about 0.6 s (0.35 s on a click).
    const gaps = Math.max(1, plain.trim().split(/\s+/).length - 1);
    const pace = num((click ? 340 : 620) / gaps, click ? 16 : 26, click ? 45 : 70, 0);
    const shadeAnim = click ? ` data-anim="fade" data-duration="500ms"${step(fill.reveal, 1)}` : "";
    return `${scopedStyle(css)}
<div class="${cls("bleed", "t-image-claim", place, size)}" data-chrome="light"><div class="t-photo" data-anim="zoom-in" data-duration="2200ms" data-ease="cubic-bezier(0.25, 1, 0.5, 1)"><img src="${attr(fill.image)}" alt="${attr(alt)}" data-motion="ken-burns"></div><div class="t-shade" aria-hidden="true"${shadeAnim}></div></div>
<div class="${cls("content", "t-image-claim", place, size)}">
  <div class="t-text">
    <h2 class="statement t-claim" data-anim="words" data-word-stagger="${pace}ms" data-duration="${click ? 620 : 820}ms" data-delay="${click ? 40 : 150}ms"${step(fill.reveal, 1)}>${rich(fill.claim)}</h2>
    ${fill.caption ? `<p class="t-caption" data-anim="fade-up" data-duration="600ms" data-delay="${click ? 300 : 720}ms"${step(fill.reveal, 1)}>${text(fill.caption)}</p>` : ""}
  </div>
</div>`;
  },
});
