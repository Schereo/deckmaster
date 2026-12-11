import { z } from "zod";
import { defineTemplate, line, text } from "../kit.js";

// PLACEHOLDER: to be designed. See ../README.md and ./claim-evidence.ts.
export default defineTemplate({
  id: "process",
  kind: "block",
  name: "process",
  category: "process",
  useWhen: "Placeholder, not designed yet.",
  motion: [],
  notes: "Placeholder.",
  fill: z.object({ headline: line(120, "Headline.") }),
  example: { headline: "Placeholder for process" },
  variants: [],
  
  render: (fill) => `<div class="t-process"><h2 class="h2">${text(fill.headline)}</h2></div>`,
});
