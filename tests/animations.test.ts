import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { formatCountValue, parseDurationMs, parseFocusSteps } from "../src/client/animations.js";
import { ANIM_PRESETS, MOTION_PRESETS } from "../src/shared/templates/check.js";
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

  it("scopes slide-base animations to presenter, stacked preview, and edit studio canvas while resetting print/reduced motion", () => {
    const slideBaseCss = fs.readFileSync(
      path.join(process.cwd(), "src/client/styles/slide-base.css"),
      "utf8",
    );
    expect(slideBaseCss).toContain('.dm-ui-canvas-frame) .dm-slide.active.dm-anim-play [data-anim="fade-up"]');
    expect(slideBaseCss).toContain('body.dm-stacked:not(.dm-printing)');
    expect(slideBaseCss).toContain('body.dm-deck .dm-slide:not(.dm-anim-play) [data-anim="draw"]');
    expect(slideBaseCss).toContain('.dm-ui-canvas-frame) .dm-slide.active.dm-anim-play [data-anim="draw"]');
    expect(slideBaseCss).toContain('body.dm-printing .dm-slide [data-anim]');
    expect(slideBaseCss).toContain("@media (prefers-reduced-motion: reduce)");
    expect(slideBaseCss).toContain("@media print");
    expect(slideBaseCss).toContain(".dm-slide [data-anim]");
    // Must never hide elements unconditionally in non-presenter contexts
    expect(slideBaseCss).not.toMatch(/^\s*\[data-anim\][^{]*opacity:\s*0/m);
  });

  it("reads click spotlight steps as single steps, lists and ranges", () => {
    expect(parseFocusSteps("2")).toEqual([2]);
    expect(parseFocusSteps("3 1")).toEqual([1, 3]);
    expect(parseFocusSteps("2,4")).toEqual([2, 4]);
    expect(parseFocusSteps("2-4")).toEqual([2, 3, 4]);
    expect(parseFocusSteps("0 x -1 2")).toEqual([2]);
    expect(parseFocusSteps("")).toEqual([]);
    expect(parseFocusSteps(null)).toEqual([]);
    expect(parseFocusSteps("1-100000").length).toBe(51);
  });

  it("offers the bold presets and the click spotlight in the presenter, never hiding them in static views", () => {
    const css = fs.readFileSync(path.join(process.cwd(), "src/client/styles/slide-base.css"), "utf8");
    for (const preset of ["rise", "mask-up", "zoom-in", "highlight", "grow-x", "grow-y", "type"]) {
      expect(css).toContain(`.dm-ui-canvas-frame) .dm-slide.active.dm-anim-play [data-anim="${preset}"]`);
    }
    expect(css).toContain('[data-anim="words"].dm-words .dm-wi');
    // Where words are not split (editor canvas), the element rises as one piece.
    expect(css).toContain('[data-anim="words"]:not(.dm-words)');
    expect(css).toContain(".dm-slide.dm-focusing [data-focus-group] > :not(.dm-focus)");
    expect(css).toContain('[data-motion="ken-burns"]');
    // Highlighted text stays readable before play; only the marker waits.
    expect(css).toContain('[data-anim]:not([data-anim="draw"], [data-anim="highlight"], [data-anim="strike"])');
  });

  it("knows exactly the presets the slide CSS and the export implement", () => {
    const css = fs.readFileSync(path.join(process.cwd(), "src/client/styles/slide-base.css"), "utf8");
    const exported = buildStandaloneHtmlDocument(MINIMAL_EXPORT);
    for (const preset of ANIM_PRESETS) {
      expect(css, preset).toContain(`[data-anim="${preset}"]`);
      expect(exported, preset).toContain(`[data-anim="${preset}"]`);
    }
    for (const preset of MOTION_PRESETS) {
      expect(css, preset).toContain(`[data-motion="${preset}"]`);
      expect(exported, preset).toContain(`[data-motion="${preset}"]`);
    }
  });

  it("strips runtime animation artifacts without erasing authored data-anim or styles", async () => {
    const { stripRuntimeAnimationArtifacts } = await import("../src/client/animations.js");
    const fakeAttrs = new Map<string, string>([
      ["class", "dm-slide active dm-anim-play"],
      ["data-anim", "scale-in"],
      ["data-dm-auto-anim", "1"],
      ["data-count", "42"],
      ["data-count-orig", "42"],
      ["style", "--dm-anim-delay: 90ms; color: red; --dm-path-len: 200;"],
    ]);
    const fakeStyle = {
      removeProperty(prop: string) {
        const cur = fakeAttrs.get("style") || "";
        const next = cur
          .split(";")
          .map((s) => s.trim())
          .filter((s) => s && !s.startsWith(prop + ":"))
          .join("; ");
        fakeAttrs.set("style", next);
      },
    };
    const fakeChild: any = {
      textContent: "12",
      classList: {
        remove: (...names: string[]) => {
          const cur = (fakeAttrs.get("class") || "").split(/\s+/).filter((n) => n && !names.includes(n));
          fakeAttrs.set("class", cur.join(" "));
        },
      },
      getAttribute: (k: string) => fakeAttrs.get(k) ?? null,
      setAttribute: (k: string, v: string) => {
        fakeAttrs.set(k, v);
      },
      removeAttribute: (k: string) => {
        fakeAttrs.delete(k);
      },
      style: fakeStyle,
    };
    const fakeRoot: any = {
      classList: { remove: () => {} },
      querySelectorAll: (sel: string) => {
        if (sel === "[data-count-orig]" || sel === "[data-dm-auto-anim]" || sel === ".dm-anim-play, .dm-step-visible, .dm-focus, .dm-focusing" || sel === "[style]") {
          return [fakeChild];
        }
        return [];
      },
    };
    stripRuntimeAnimationArtifacts(fakeRoot);
    expect(fakeChild.textContent).toBe("42");
    expect(fakeAttrs.has("data-count-orig")).toBe(false);
    expect(fakeAttrs.has("data-dm-auto-anim")).toBe(false);
    expect(fakeAttrs.has("data-anim")).toBe(false);
    expect(fakeAttrs.get("class")).toBe("dm-slide active");
    expect(fakeAttrs.get("style")).toBe("color: red");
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

    expect(html).toContain('stacked:not(.printing)) .slide.active.dm-anim-play [data-anim="fade-up"]');
    expect(html).toContain("@keyframes dmMotionShimmer");
    expect(html).toContain("@media (prefers-reduced-motion: reduce)");
    expect(html).toContain(".slide [data-anim], .slide [data-step]");
    expect(html).toContain("const prepareSlide");
    expect(html).toContain("const playSlide");
    expect(html).toContain("stepForward");
    expect(html).toContain('[data-anim="words"].dm-words .dm-wi');
    expect(html).toContain("const applyFocus");
    expect(html).toContain('.slide.dm-focusing [data-focus]');
    // The stacked view (?all, ?print, inside a frame) uses the helpers, so they come first.
    expect(html.indexOf("const prepareSlide")).toBeLessThan(html.indexOf("const stacked"));
    expect(html.indexOf("const playSlide")).toBeLessThan(html.indexOf("const stacked"));
  });
});

const MINIMAL_EXPORT = {
  manifest: {
    schemaVersion: 1,
    slug: "presets",
    title: "Presets",
    subtitle: "",
    tags: [],
    author: "Tim",
    theme: "midnight-navy",
    visibility: "private",
    aspectRatio: { width: 1920, height: 1080 },
    brand: { name: "Decktron", sublabel: "" },
    sections: {},
    demoBaseUrl: "",
    tokens: {},
    slides: [],
    createdAt: "2026-12-07T00:00:00.000Z",
    updatedAt: "2026-12-07T00:00:00.000Z",
  },
  themeCss: "",
  deckCss: "",
  slides: [],
  assetDataUris: {},
} as Parameters<typeof buildStandaloneHtmlDocument>[0];
