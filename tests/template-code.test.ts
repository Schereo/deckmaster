import { describe, expect, it } from "vitest";
import { codeField, highlightLines, normalizeCode, parseLineRange } from "../src/shared/templates/code.js";

describe("code highlighting for code templates", () => {
  it("marks keywords, strings, comments, numbers and calls, line by line", () => {
    const lines = highlightLines('const total = await sum(items, 2); // cents\nreturn "ok";', "ts");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('<span class="tk-k">const</span>');
    expect(lines[0]).toContain('<span class="tk-f">sum</span>');
    expect(lines[0]).toContain('<span class="tk-n">2</span>');
    expect(lines[0]).toContain('<span class="tk-c">// cents</span>');
    expect(lines[1]).toContain('<span class="tk-s">&quot;ok&quot;</span>');
  });

  it("keeps a multi-line comment or string colored on every line it spans", () => {
    const lines = highlightLines('/* one\ntwo */ x = 1', "js");
    expect(lines[0]).toBe('<span class="tk-c">/* one</span>');
    expect(lines[1]).toContain('<span class="tk-c">two */</span>');
    const py = highlightLines('doc = """a\nb"""\npass', "python");
    expect(py[1]).toContain('<span class="tk-s">b&quot;&quot;&quot;</span>');
    expect(py[2]).toContain('<span class="tk-k">pass</span>');
  });

  it("escapes everything, also in plain text", () => {
    const evil = '<img src=x onerror="alert(1)"> </script>';
    for (const lang of ["ts", "html", "bash", "text", "json"] as const) {
      const html = highlightLines(evil, lang).join("\n");
      expect(html, lang).not.toMatch(/<img|<\/script/);
    }
  });

  it("knows shell commands, flags and variables, JSON and YAML keys", () => {
    const sh = highlightLines("npm run deploy --prod && echo $HOME", "bash")[0];
    expect(sh).toContain('<span class="tk-f">npm</span>');
    expect(sh).toContain('<span class="tk-p">--prod</span>');
    expect(sh).toContain('<span class="tk-f">echo</span>');
    expect(sh).toContain('<span class="tk-t">$HOME</span>');
    expect(highlightLines('{"status": "ok", "n": 3}', "json")[0]).toContain('<span class="tk-p">&quot;status&quot;</span>');
    expect(highlightLines("replicas: 3", "yaml")[0]).toContain('<span class="tk-p">replicas</span>');
  });

  it("trims shared indentation and checks line count and width", () => {
    expect(normalizeCode("\n    a()\n      b()\n\n")).toBe("a()\n  b()");
    const field = codeField(3, 20, "code");
    expect(field.safeParse("a\nb\nc").success).toBe(true);
    expect(field.safeParse("a\nb\nc\nd").success).toBe(false);
    expect(field.safeParse("x".repeat(21)).success).toBe(false);
  });

  it("reads line ranges within the code", () => {
    expect(parseLineRange("3", 10)).toEqual([3]);
    expect(parseLineRange("2-4, 9", 10)).toEqual([2, 3, 4, 9]);
    expect(parseLineRange("8-12", 10)).toEqual([8, 9, 10]);
    expect(parseLineRange("x", 10)).toEqual([]);
  });
});
