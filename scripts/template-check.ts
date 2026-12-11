/**
 * Runs the library checks (tests/templates.test.ts) for one template, loading
 * only its own module:  npx tsx scripts/template-check.ts <id>
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkTemplate } from "../src/shared/templates/check.js";
import { type AnyTemplate, fillSummary, renderWith } from "../src/shared/templates/kit.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const id = process.argv[2];
const file = path.join(ROOT, "src/shared/templates/library", `${id}.ts`);
if (!id || !existsSync(file)) {
  console.error("Usage: npx tsx scripts/template-check.ts <template-id>");
  process.exit(1);
}
const template = (await import(pathToFileURL(file).href)).default as AnyTemplate;
const problems = checkTemplate(template);
const size = renderWith(template, template.example).html.length;
console.log(JSON.stringify({ id, ok: problems.length === 0, problems, catalogFill: fillSummary(template), exampleHtmlChars: size }, null, 2));
process.exit(problems.length ? 1 : 0);
