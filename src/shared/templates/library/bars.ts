import { z } from "zod";
import { defineTemplate, line, text } from "../kit.js";

// PLACEHOLDER: to be designed. See ../README.md and ./claim-evidence.ts.
export default defineTemplate({
  id: "bars",
  kind: "block",
  name: "bars",
  category: "data",
  useWhen: "Placeholder, not designed yet.",
  motion: [],
  notes: "Placeholder.",
  fill: z.object({ headline: line(120, "Headline.") }),
  example: { headline: "Placeholder for bars" },
  variants: [],
  
  render: (fill) => `<div class="t-bars"><h2 class="h2">${text(fill.headline)}</h2></div>`,
});
