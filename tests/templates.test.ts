import { describe, expect, it } from "vitest";
import { checkTemplate } from "../src/shared/templates/check.js";
import { rich } from "../src/shared/templates/kit.js";
import { TEMPLATES, renderTemplate, templateCatalog, templateDetails } from "../src/shared/templates/registry.js";

describe("template library", () => {
  it("has unique ids", () => {
    const ids = TEMPLATES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("keeps the catalog small enough for an agent's context", () => {
    // About 3,000 tokens for the whole library; a new template has to earn its ~320 characters.
    expect(JSON.stringify(templateCatalog()).length).toBeLessThan(12_500);
  });

  it("explains a fill that does not fit", () => {
    expect(() => renderTemplate("claim-evidence", { claim: "x", points: [] })).toThrow(/points/);
    expect(() => renderTemplate("no-such-template", {})).toThrow(/Unknown template/);
  });

  for (const template of TEMPLATES) {
    it(`${template.id} passes every check`, () => {
      expect(checkTemplate(template)).toEqual([]);
      expect(templateDetails(template.id)?.html).toContain(`t-${template.id}`);
    });
  }

  it("keeps rich text balanced, so an unclosed <em> cannot style the rest of the slide", () => {
    expect(rich("Ship <em>faster")).toBe("Ship <em>faster</em>");
    expect(rich("a</em>b")).toBe("ab");
    expect(rich("<em><strong>x</em>y</strong>")).toBe("<em><strong>x</strong></em><strong>y</strong>");
    expect(rich("<em>a</em> <strong>b</strong>")).toBe("<em>a</em> <strong>b</strong>");
    expect(rich("<script>x</script>")).toBe("&lt;script&gt;x&lt;/script&gt;");
  });
});
