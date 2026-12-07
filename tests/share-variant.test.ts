import { describe, expect, it } from "vitest";
import {
  collectAssetReferences,
  hasShareMarkers,
  shareVariantAssets,
  redactSlideHtml,
  shareVariantSlides,
} from "../src/shared/share-variant.js";

describe("redactSlideHtml", () => {
  it("removes private elements with everything nested inside", () => {
    const html = `<div class="a"><p>Keep</p><div data-private><div><p>Gesa</p></div><img src="assets/x.png"></div><p>Also keep</p></div>`;
    expect(redactSlideHtml(html)).toBe(`<div class="a"><p>Keep</p><p>Also keep</p></div>`);
  });

  it("removes a private void element and a private self-closing svg node alone", () => {
    const html = `<p>a<img data-private src="assets/face.png">b</p><svg><path d="M0" data-private /><path d="M1"/></svg>`;
    expect(redactSlideHtml(html)).toBe(`<p>ab</p><svg><path d="M1"></path></svg>`);
  });

  it("counts nested elements of the same name", () => {
    const html = `<span data-private="true"><span>x</span><span>y</span></span><span>z</span>`;
    expect(redactSlideHtml(html)).toBe(`<span>z</span>`);
  });

  it("does not match attributes that only start with data-private", () => {
    const html = `<p data-private-note="x">stays</p>`;
    expect(redactSlideHtml(html)).toBe(html);
  });

  it("shows share-only elements and swaps share sources", () => {
    const html = `<p class="v-text" data-share-only>Beispielprofil</p><img class="x" src="assets/real.png" data-share-src="assets/blurred.png" alt="Profil">`;
    expect(redactSlideHtml(html)).toBe(
      `<p class="v-text">Beispielprofil</p><img class="x" src="assets/blurred.png" alt="Profil">`,
    );
  });

  it("adds src when only data-share-src is given", () => {
    expect(redactSlideHtml(`<img data-share-src="assets/a.png" />`)).toBe(`<img src="assets/a.png">`);
  });

  it("drops HTML comments and keeps style text verbatim", () => {
    const html = `<!-- Notiz: Gesa fragen --><style>.a > .b { content: "<div data-private>"; }</style><p>x</p>`;
    expect(redactSlideHtml(html)).toBe(`<style>.a > .b { content: "<div data-private>"; }</style><p>x</p>`);
  });

  it("removes the rest of the slide when a private element is never closed", () => {
    expect(redactSlideHtml(`<p>a</p><div data-private><p>secret</p>`)).toBe(`<p>a</p>`);
  });

  it("finds data-private right after a quoted value or a slash, as browsers do", () => {
    expect(redactSlideHtml(`<div class="x"data-private>Gesa</div><p>ok</p>`)).toBe(`<p>ok</p>`);
    expect(redactSlideHtml(`<div/data-private>Gesa</div><p>ok</p>`)).toBe(`<p>ok</p>`);
    expect(redactSlideHtml(`<div title='a'DATA-PRIVATE=1>Gesa</div>`)).toBe(``);
  });

  it("ignores a trailing slash on HTML elements, like browsers do", () => {
    // In HTML "<div/>" opens a div, so the following text is inside it.
    expect(redactSlideHtml(`<div data-private/>Gesa</div><p>ok</p>`)).toBe(`<p>ok</p>`);
    expect(redactSlideHtml(`<div data-private><div/>Gesa</div>Dennis</div><p>ok</p>`)).toBe(`<p>ok</p>`);
  });

  it("honours a trailing slash in SVG and MathML only", () => {
    expect(redactSlideHtml(`<svg><g data-private/><text>ok</text></svg>`)).toBe(`<svg><text>ok</text></svg>`);
    expect(redactSlideHtml(`<svg data-private/><p>ok</p>`)).toBe(`<p>ok</p>`);
    expect(
      redactSlideHtml(`<svg><foreignObject><div data-private/>Gesa</div></foreignObject></svg>`),
    ).toBe(`<svg><foreignObject></foreignObject></svg>`);
  });

  it("does not end a private element at an end tag inside raw text", () => {
    expect(redactSlideHtml(`<div data-private><xmp></div></xmp>Gesa</div><p>ok</p>`)).toBe(`<p>ok</p>`);
  });

  it("cuts a slide off at <noscript>, which parses differently with and without scripts", () => {
    expect(redactSlideHtml(`<p>ok</p><div data-private><noscript></div></noscript>Gesa</div><p>more</p>`)).toBe(
      `<p>ok</p>`,
    );
  });

  it("ignores end tags a browser ignores, inside templates and table cells", () => {
    expect(redactSlideHtml(`<div data-private><template></div></template>Gesa</div><p>ok</p>`)).toBe(`<p>ok</p>`);
    expect(
      redactSlideHtml(`<div data-private><table><tr><td></div>Gesa</td></tr></table></div><p>ok</p>`),
    ).toBe(`<p>ok</p>`);
    expect(redactSlideHtml(`<span data-private><div></span>Gesa</div></span><p>ok</p>`)).toBe(`<p>ok</p>`);
  });

  it("removes the copies the browser makes of a private formatting element", () => {
    // The browser would reopen a copy of <a data-private> around "Gesa".
    expect(redactSlideHtml(`<p>ok</p><option><a data-private>Dennis</option>Gesa`)).toBe(`<p>ok</p><option></option>`);
  });

  it("treats SVG names like foreignObject as ordinary elements outside SVG", () => {
    // Outside SVG, foreignObject does not stop "</template>" from closing the private template.
    expect(
      redactSlideHtml(`<template data-private><foreignObject></template><div data-private>Gesa</div><p>ok</p>`),
    ).toBe(`<p>ok</p>`);
  });

  it("follows the browser where quotes, raw text and SVG differ from a naive scan", () => {
    // A quote outside a value belongs to the attribute name, it does not start a value.
    expect(redactSlideHtml(`<p a"><div data-private>Gesa</div><p b">`)).not.toContain("Gesa");
    // Raw text ends at "</textarea" followed by a space, "/" or ">".
    expect(redactSlideHtml(`<textarea>x</textarea foo><div data-private>Gesa</div>`)).not.toContain("Gesa");
    // In SVG, <style> and <title> hold markup, not raw text.
    expect(redactSlideHtml(`<svg><style><g data-private>Gesa</g></style></svg>`)).not.toContain("Gesa");
    expect(redactSlideHtml(`<svg><title><b data-private>Gesa</b></title></svg>`)).not.toContain("Gesa");
    // Private markup inside an iframe's srcdoc takes the iframe with it.
    expect(redactSlideHtml(`<iframe srcdoc="<p data-private>Gesa</p>"></iframe><p>ok</p>`)).toBe(`<p>ok</p>`);
  });

  it("leaves slides without markers unchanged", () => {
    const html = `<div class="v-frame">\n  <h2 class="v-title">Titel</h2>\n  <img src="assets/a.png" alt="">\n</div>`;
    expect(redactSlideHtml(html)).toBe(html);
    expect(hasShareMarkers(html)).toBe(false);
  });
});

describe("shareVariantSlides", () => {
  it("drops fully private slides and clears notes", () => {
    const slides = [
      { id: "a", html: `<div data-private class="v-frame"><p>Chat</p></div>`, notes: "x" },
      { id: "b", html: `<div class="v-frame"><p>Ok</p></div>`, notes: "Gesa fragen" },
    ];
    const result = shareVariantSlides(slides);
    expect(result.map((s) => s.id)).toEqual(["b"]);
    expect(result[0].notes).toBe("");
  });
});

describe("asset references", () => {
  it("finds relative and absolute asset references", () => {
    const refs = collectAssetReferences([
      `<img src="assets/a.png"><img src="/decks/demo/assets/b.png">`,
      `.x { background: url(./assets/c.jpg); }`,
    ]);
    expect([...refs].sort()).toEqual(["a.png", "b.png", "c.jpg"]);
  });

  it("lists only the assets the share version uses", () => {
    const result = shareVariantAssets({
      deckCss: `.bg { background: url(assets/bg.png); }`,
      manifest: { tokens: { "--dm-hero": "url(assets/hero.jpg)" } },
      slides: [
        {
          id: "s",
          file: "s.html",
          title: "S",
          notes: "",
          hidden: false,
          html: `<img src="assets/real.png" data-share-src="assets/blur.png"><img data-private src="assets/face.png"><img src="assets/bg.png">`,
        },
      ],
    });
    expect([...result].sort()).toEqual(["bg.png", "blur.png", "hero.jpg"]);
  });
});
