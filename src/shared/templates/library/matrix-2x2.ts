import { z } from "zod";
import { defineTemplate, line, text } from "../kit.js";

// PLACEHOLDER: to be designed. See ../README.md and ./claim-evidence.ts.
export default defineTemplate({
  id: "matrix-2x2",
  kind: "slide",
  name: "matrix-2x2",
  category: "comparison",
  useWhen: "Placeholder, not designed yet.",
  motion: [],
  notes: "Placeholder.",
  fill: z.object({ headline: line(120, "Headline.") }),
  example: { headline: "Placeholder for matrix-2x2" },
  variants: [],
  title: (fill) => fill.headline,
  render: (fill) => `<div class="content t-matrix-2x2"><div class="fill"><h2 class="h2">${text(fill.headline)}</h2></div></div>`,
});
