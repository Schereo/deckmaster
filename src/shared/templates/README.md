# Template library

Slides and blocks that someone took the time to design well, for agents and people to start from. They are an offer, never a mold: an agent can use a template as it is, render it and change the HTML, take one block into a layout of its own, or ignore the library and write the slide from scratch. A deck built only from templates would look like every other deck, which is exactly what Decktron is meant to avoid.

## How it is used

| Who | How |
|---|---|
| Agent (MCP) | `list_templates` for the catalog (one line each), `get_template` for one template's fill schema, notes and example HTML, `render_template` for HTML without side effects, `create_slide` with `template` + `fill` |
| Editor | **Add slide** shows the slide templates with previews in the deck's theme |

## Files

- `kit.ts`: the `SlideTemplate` type and helpers. Every fill value goes into HTML through `text()`, `rich()` or `attr()`; numbers in CSS through `num()`.
- `registry.ts`: lookup, catalog, rendering.
- `code.ts`: for code templates: `codeField()` (source text with line and width limits), `codeLanguage`, `highlightLines()` (escaped HTML per line with `tk-*` token spans), `parseLineRange()` and `codeTokenCss()` as a starting point for token colors.
- `library/<id>.ts`: one template per file, `export default defineTemplate({...})`, listed in `library/index.ts`.

Preview while working:

```sh
npx tsx scripts/template-check.ts <id>              # the checks of tests/templates.test.ts, for this template only
npx tsx scripts/template-preview.ts <id>            # every theme, example and variants
npx tsx scripts/template-preview.ts <id> --mid      # plus a frame 300 ms into the entrance
npx tsx scripts/template-preview.ts <id> --at 250,700 --step-at 200   # frames during the entrance and during each click
npx tsx scripts/template-preview.ts <id> --frame half # a block in the narrow column of a split
```

Both load only the one template module, so templates being edited elsewhere do not get in the way.

The preview prints a JSON report with `issues` (overflow, clipping, lint, unsafe markup) and paths to PNG frames and one contact sheet per fill (rows: themes, columns: click steps). `issues` must be empty.

## The bar

A template earns its place when a good designer would be glad to present it. Concretely:

1. **Composition first.** A clear focal point, deliberate asymmetry, generous negative space, aligned edges. One idea per slide. Never a row of equal cards, never numbered chips (`01`, `Step 2`), no decorative pills, no kicker on every template.
2. **Theme-true.** Only theme tokens for color, font and radius: `var(--dm-ink)`, `--dm-ink-2`, `--dm-ink-3`, `--dm-line`, `--dm-card`, `--dm-accent`, `--dm-accent-2`, `--dm-bg`, `--dm-bg-deep`, `--dm-radius`, `--dm-font`, `--dm-display-font`, `--dm-serif-font`, `--dm-mono`. Tints via `color-mix(in srgb, var(--dm-accent) 18%, transparent)`. One accent. It must look right in all three themes (dark navy, light editorial, mono).
3. **Built on the primitives.** Use `.content`, `.fill`, `.statement`, `.h1`/`.h2`, `.sub`, `.lead`, `.rules`, `.split`, `.stat`, `.figure`, `.bleed`, `.shot`, `.code-block`, `.callout` where they fit (themes restyle them); add your own CSS for the rest.
4. **Scoped CSS.** The fragment's root element carries `t-<id>` (e.g. `<div class="content t-kpi-hero">`), and all template CSS sits in one `scopedStyle()` block with selectors under `.t-<id>`. No `!important`, no global selectors, no `@import`, no web fonts beyond the theme's.
5. **Safe zone.** Slides render at 1920×1080; content lives in `.content` (1680×780). Nothing may leave it except a `.bleed` image or elements marked `aria-hidden="true"` (decoration). Use `.fill` to center vertically.
6. **Motion with intent, and with nerve.** Entrance via `data-anim`: bold ones for the focal point (`words` for a headline, `zoom-in` for a hero number or image, `mask-up`, `rise`, `highlight` for the key phrase, `grow-x`/`grow-y` for bars, `type` for a command line, `draw` for SVG strokes, `strike` for the claim a slide corrects, `settle` for a calm closing landing), quieter ones for the rest (`fade-up`, `clip-reveal`, `clip-up`, `clip-down`, `blur-in`, `scale-in`). Size word runs with `data-word-total` rather than guessing a per-word stagger, and give counters their own clock with `data-count-duration`. For walkthroughs where everything should stay on screen, `data-focus-group` + `data-focus` spotlights one part per click (see the skill), `data-stagger` + `data-anim-children` for lists, `data-count` for numbers (via `counter()`), `data-delay` to sequence. Let the eye land on the focal point first. Where order carries the story (steps, before/after, a reveal), offer `reveal: "click"` through the `reveal` field and `step()`. At most one `data-motion` per slide, and only if it helps. Static views (print, PDF, thumbnails) show the final state automatically.
7. **Copy that holds up.** The example is realistic, specific content with a source where it states a figure, not lorem ipsum, not "Acme". Titles are claims (full sentences). No em/en dashes, no filler words (seamless, elevate, unlock, …). English examples.
8. **Robust.** Every field has a `.describe()` and sensible limits (`max` lengths, `min`/`max` items) that keep the layout intact. `variants` cover the fewest items, the most items and the longest allowed text; all of them must render without overflow or clipping in every theme. Optional fields really are optional: the layout still works without them.
9. **Adaptable by hand.** `notes` (2-5 sentences) tells an agent which classes and CSS variables to touch to adapt the template (e.g. `--bar-gap`, which element carries the accent), and what to keep.
10. **Small.** The rendered HTML of the example should stay under ~6 KB; the catalog line (`useWhen`) under 110 characters.

Blocks (`kind: "block"`) render a self-contained piece (a chart, a timeline, a process) without `.content`, sized by their container: full width or a half column, with a height that works from about 360 to 700 px. A slide template may import a block and wrap it.

Images: use the `image()` field. Examples reference sample assets that the preview provides: `assets/sample-photo.svg` (landscape photo), `assets/sample-screenshot.png` (app screenshot, 2000×976), `assets/sample-portrait.svg` and `assets/sample-portrait-2.svg` (square portraits). Without an image, show a tasteful placeholder (`.figure-placeholder`) rather than an empty box.
