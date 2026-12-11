import { z } from "zod";
import { defineTemplate, line, text } from "../kit.js";

// PLACEHOLDER: to be designed. See ../README.md and ./claim-evidence.ts.
export default defineTemplate({
  id: "timeline",
  kind: "block",
  name: "timeline",
  category: "process",
  useWhen: "Placeholder, not designed yet.",
  motion: [],
  notes: "Placeholder.",
  fill: z.object({ headline: line(120, "Headline.") }),
  example: { headline: "Placeholder for timeline" },
  variants: [],
  
  render: (fill) => `<div class="t-timeline"><h2 class="h2">${text(fill.headline)}</h2></div>`,
});
