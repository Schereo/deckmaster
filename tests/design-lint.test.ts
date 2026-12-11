import { describe, expect, it } from "vitest";
import { lintDeckDesign, splitOnTags } from "../src/shared/design-lint.js";

const SLOP_ROW = `<div class="content">
  <p class="kicker">Overview</p>
  <h2 class="h2">Same audit flow. Scattered tools.</h2>
  <div class="grid-3 fill">
    <div class="card"><span class="chip accent">01</span><h3>Tool sprawl</h3><p>Five tools — one job.</p></div>
    <div class="card"><span class="chip warn">02</span><h3>Repeated loop</h3><p>Seamless handoffs.</p></div>
    <div class="card"><span class="chip" style="color:#E879F9">03</span><h3>Siloed AI</h3><p>Nobody shares context.</p></div>
  </div>
</div>`;

const STATEMENT = `<div class="content"><div class="fill">
  <h2 class="statement">Audits take 11 weeks because three offices review in sequence.</h2>
</div></div>`;

const SPLIT = `<div class="content"><div class="split">
  <h2 class="statement">One review instead of three.</h2>
  <ul class="rules"><li><strong>Evidence</strong><p>Figures from 2025.</p></li></ul>
</div></div>`;

const has = (warnings: string[], text: string) => warnings.some((w) => w.includes(text));

describe("design lint", () => {
  it("flags the generic card row with numbered chips, rainbow accents, dashes and filler words", () => {
    const w = lintDeckDesign([{ id: "tools", html: SLOP_ROW }]);
    expect(w.every((x) => x.startsWith("Design: "))).toBe(true);
    expect(has(w, "row of 3 equal cards")).toBe(true);
    expect(has(w, "numbers its items (01, 02, 03)")).toBe(true);
    expect(has(w, "3 accent colors")).toBe(true);
    expect(has(w, "em/en dash")).toBe(true);
    expect(has(w, "filler words (seamless)")).toBe(true);
  });

  it("catches card rows built on a custom grid", () => {
    const html = `<div class="content"><div class="prob-stage">${'<div class="card prob-card"><h4>Point</h4></div>'.repeat(3)}</div></div>`;
    expect(has(lintDeckDesign([{ id: "custom", html }]), "row of 3 equal cards")).toBe(true);
    const mixed = `<div class="card featured">Lead</div><div class="card">A</div><div class="card small">B</div>`;
    expect(has(lintDeckDesign([{ id: "mixed", html: mixed }]), "equal cards")).toBe(false);
  });

  it("leaves intentional slides alone", () => {
    expect(
      lintDeckDesign([
        { id: "a", html: STATEMENT },
        { id: "b", html: SPLIT },
        { id: "c", html: `<div class="content"><div class="stat"><div class="v">47.2%</div></div></div>` },
      ]),
    ).toEqual([]);
  });

  it("checks rhythm across the deck: neighbours, repetition and kicker density", () => {
    const kicker = (html: string) => html.replace('<div class="content">', '<div class="content"><p class="kicker">Label</p>');
    const slides = [SPLIT, SPLIT, STATEMENT, SPLIT, STATEMENT, SPLIT].map((html, i) => ({ id: `s${i}`, html: kicker(html) }));
    const w = lintDeckDesign(slides);
    expect(has(w, 'slides "s0" and "s1" use the same layout')).toBe(true);
    expect(has(w, "4 of 6 slides use the same layout")).toBe(true);
    expect(has(w, "6 of 6 slides carry a .kicker")).toBe(true);
    // Hidden slides do not count
    expect(lintDeckDesign([{ id: "x", html: SPLIT }, { id: "y", html: SPLIT, hidden: true }])).toEqual([]);
  });

  it("flags fake screenshots, gradient text and decorative deck CSS", () => {
    const w = lintDeckDesign(
      [{ id: "shot", html: `<div class="content"><div class="shot"><div class="bar"></div><div>Fake UI</div></div></div>` }],
      `.slide { background-image: radial-gradient(rgba(200,211,230,.13) 1px, transparent 1px); background-size: 28px 28px; }
       .h1 em { background-clip: text; }
       .dot { box-shadow: 0 0 18px #FCD34D; }
       .a { color: #7DD3FC; } .b { color: #E879F9; } .c { color: #34D399; }`,
    );
    expect(has(w, "without a real screenshot")).toBe(true);
    expect(has(w, "theme.css uses gradient text")).toBe(true);
    expect(has(w, "dot grid")).toBe(true);
    expect(has(w, "neon glows")).toBe(true);
    expect(has(w, "saturated hues")).toBe(true);
    expect(
      lintDeckDesign([{ id: "real", html: `<div class="shot"><div class="bar"></div><img src="assets/app.png" alt=""></div>` }]),
    ).toEqual([]);
  });

  it("stays fast on hostile input", () => {
    const html = "<style".repeat(40_000) + "<!--".repeat(40_000) + `<div class="card">`.repeat(20_000);
    const css = `radial-gradient(${"1px ".repeat(150_000)}`;
    const started = Date.now();
    lintDeckDesign([{ id: "big", html }], css);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("stays fast on a slide full of unclosed tags", () => {
    const html = "<".repeat(200_000);
    const started = Date.now();
    lintDeckDesign([{ id: "lt", html }]);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("splits on tags exactly like the regex it replaces", () => {
    const alphabet = ["<", ">", "a", " ", "<>", "<b>", "\n"];
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31);
    for (let n = 0; n < 5_000; n++) {
      let s = "";
      const len = next() % 24;
      for (let i = 0; i < len; i++) s += alphabet[next() % alphabet.length];
      expect(splitOnTags(s)).toEqual(s.split(/<[^>]+>/));
    }
  });

  it("does not take clock times for numbered labels", () => {
    const agenda = `<div class="content"><ul class="rules">
      <li><span class="t">09:00</span><strong>Welcome</strong></li>
      <li><span class="t">09:15-09:45</span><strong>Permits</strong></li>
      <li><span class="t">09:45</span><strong>Ferry</strong></li></ul></div>`;
    expect(lintDeckDesign([{ id: "a", html: agenda }]).filter((w) => /number/i.test(w))).toEqual([]);
  });
});
