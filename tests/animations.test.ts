import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { formatCountValue, parseDurationMs } from "../src/client/animations.js";
import { buildStandaloneHtmlDocument } from "../src/shared/utils.js";

describe("DeckMaster Declarative Animation Engine", () => {
  it("parses millisecond and second duration strings with safe fallbacks", () => {
    expect(parseDurationMs("450ms", 100)).toBe(450);
    expect(parseDurationMs("0.4s", 100)).toBe(400);
    expect(parseDurationMs("1.25s", 100)).toBe(1250);
    expect(parseDurationMs("220", 100)).toBe(220);
    expect(parseDurationMs("", 320)).toBe(320);
    expect(parseDurationMs(null, 320)).toBe(320);
    expect(parseDurationMs("-50ms", 320)).toBe(320);
    expect(parseDurationMs("fast", 320)).toBe(320);
  });

  it("formats numeric counters cleanly with prefix, suffix, decimals, and grouping", () => {
    expect(formatCountValue(7068, { useGrouping: true })).toBe("7,068");
    expect(formatCountValue(83.4, { decimals: 1, suffix: "%" })).toBe("83.4%");
    expect(formatCountValue(16, { prefix: "#", suffix: " issues" })).toBe("#16 issues");
    expect(formatCountValue(0)).toBe("0");
  });

  it("scopes slide-base animations strictly to presenter playback and resets them for print and reduced motion", () => {
    const slideBaseCss = fs.readFileSync(
      path.join(process.cwd(), "src/client/styles/slide-base.css"),
      "utf8",
    );
    expect(slideBaseCss).toContain("body.dm-deck .dm-slide.active.dm-anim-play [data-anim=\"fade-up\"]");
    expect(slideBaseCss).toContain("body.dm-deck .dm-slide [data-anim=\"draw\"]");
    expect(slideBaseCss).toContain("@media (prefers-reduced-motion: reduce)");
    expect(slideBaseCss).toContain("@media print");
    expect(slideBaseCss).toContain(".dm-slide [data-anim]");
    // Must never hide elements in unscoped Edit Studio or stacked views
    expect(slideBaseCss).not.toMatch(/^\s*\[data-anim\][^{]*opacity:\s*0/m);
  });

  it("embeds scoped animation CSS, progressive step runner, and print safeguards in standalone HTML exports", () => {
    const html = buildStandaloneHtmlDocument({
      manifest: {
        schemaVersion: 1,
        slug: "anim-test",
        title: "Animation Export",
        subtitle: "",
        tags: [],
        author: "Tim",
        theme: "midnight-navy",
        visibility: "private",
        aspectRatio: { width: 1920, height: 1080 },
        brand: { name: "DeckMaster", sublabel: "Demo" },
        sections: {},
        demoBaseUrl: "",
        tokens: {},
        slides: [
          {
            id: "01-hero",
            file: "01-hero.html",
            title: "Hero",
            notes: "",
            hidden: false,
          },
        ],
        createdAt: "2026-12-07T00:00:00.000Z",
        updatedAt: "2026-12-07T00:00:00.000Z",
      },
      themeCss: ":root { --dm-bg: #0B1830; }",
      deckCss: "",
      slides: [
        {
          id: "01-hero",
          file: "01-hero.html",
          title: "Hero",
          notes: "",
          hidden: false,
          html: '<div class="content" data-stagger="90"><h1 class="h1">Hello</h1><span data-count="42">42</span></div>',
        },
      ],
      assetDataUris: {},
    });

    expect(html).toContain('body.deck .slide.active.dm-anim-play [data-anim="fade-up"]');
    expect(html).toContain("@keyframes dmMotionShimmer");
    expect(html).toContain("@media (prefers-reduced-motion: reduce)");
    expect(html).toContain(".slide [data-anim], .slide [data-step]");
    expect(html).toContain("const prepareSlide");
    expect(html).toContain("const playSlide");
    expect(html).toContain("stepForward");
  });
});
