import { z } from "zod";
import { defineTemplate, line, text } from "../kit.js";

// PLACEHOLDER: to be designed. See ../README.md and ./claim-evidence.ts.
export default defineTemplate({
  id: "milestones",
  kind: "slide",
  name: "milestones",
  category: "process",
  useWhen: "Placeholder, not designed yet.",
  motion: [],
  notes: "Placeholder.",
  fill: z.object({ headline: line(120, "Headline.") }),
  example: { headline: "Placeholder for milestones" },
  variants: [],
  title: (fill) => fill.headline,
  render: (fill) => `<div class="content t-milestones"><div class="fill"><h2 class="h2">${text(fill.headline)}</h2></div></div>`,
});
