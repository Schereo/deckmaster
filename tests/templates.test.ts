import { describe, expect, it } from "vitest";
import { checkTemplate } from "../src/shared/templates/check.js";
import { TEMPLATES, renderTemplate, templateCatalog, templateDetails } from "../src/shared/templates/registry.js";

describe("template library", () => {
  it("has unique ids", () => {
    const ids = TEMPLATES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("keeps the catalog small enough for an agent's context", () => {
    // About 2,500 tokens for the whole library.
    expect(JSON.stringify(templateCatalog()).length).toBeLessThan(10_000);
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
});
