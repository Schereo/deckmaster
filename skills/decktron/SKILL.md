---
name: decktron
description: Build, style, review, and ship modular 1920x1080 HTML presentations in Decktron using the local CLI, curated themes, CSS layout primitives, inline visual review comments, and remote MCP tools.
---

# Decktron Playbook

Decktron treats presentations as modular, version-controlled `1920×1080` HTML fragments backed by a typed `deck.json` manifest and layered `--dm-*` CSS tokens. Every slide is an independent HTML fragment—no auto-injected chrome inside slides, no brittle binary lock-in.

---

## 1. Design Philosophy & Anti-AI-Slop Rules

Generated decks look generic because every model reaches for the same defaults: a kicker label, a headline, and three equal cards with numbered chips in three accent colors over a glowing dot grid. Decktron's job is to look intentional. These rules are adapted from the anti-slop design skills (`design-taste-frontend`, `redesign-existing-projects`) for 1920×1080 slides; `check_deck` / `decktron check` flag most of them as `Design:` warnings.

### 1.1 Read the room first
Before the first slide, write one line for yourself: **"This is a \<talk type> for \<audience>, in a \<tone> voice, so the deck leans \<theme + layout mix>."** A council briefing, a conference keynote and an internal engineering review need different decks. The audience picks the aesthetic, not your habits. If the user gave a brand, a template deck or reference slides, that is the starting point (`duplicate_deck`, `import_pptx_theme`).

### 1.2 Story before layout
- **Titles are claims.** Each slide title is a full sentence the slide proves ("Permits take 11 weeks because three offices review in sequence"), not a topic ("Permit process"). Read only the titles in order: they must tell the whole story.
- **One idea per slide**, scannable in five seconds. Body copy ≤ 80 words (`check` warns above 120). If a slide needs more, split it.
- **Evidence over adjectives.** A real number with its source, a screenshot, a quote with a name. Never invent figures; leave a visible placeholder instead.

### 1.3 Layout: vary the composition
Pick the layout from what the content *is*, and never use the same layout family on two neighbouring slides:

| Content | Layout |
|---|---|
| A single claim or turning point | `.statement` (optionally one `.sub` line) |
| Claim with 2–4 supporting points | `.split` with the claim left, `.rules` right |
| One number that matters | `.split.wide` with `.stat .v` large plus a sentence of context |
| Before / after, then / now | `.grid-2` columns divided by a hairline; color only the new state |
| Process or sequence | `.rules` in order, a real diagram, or a generated image; not numbered cards |
| Product, place, people | `.figure` or full-bleed `.bleed` image with the headline on the scrim side |
| Code, files, commands | `.code-block` |
| A voice from outside | `.callout` with a real name |
| Section break | `.divider` |

- **No row of three (or four) equal cards.** It is the single most recognisable AI layout. Lead with one item and support it, or cut to the strongest point.
- **Cards only when grouping carries meaning.** Otherwise separate with space and hairlines (`.rules`).
- **Across the deck**, no layout family on more than about a quarter of the slides.

### 1.4 Labels, numbering, chrome
- **`.kicker` sparingly:** at most about every third slide. The headline is enough; the section is already shown by the stage chrome.
- **No numbered chips or step labels** (`01`, `02`, `Step 1`, `Phase 02`). If order matters, the layout shows it.
- **No decorative pills, status dots or tag rows** under headlines. Chips are for real metadata only.
- Do **not** add `.dm-brand`, `.dm-secchip`, `.dm-pageno` or `.dm-live` inside slides; the stage injects them from `deck.json`. No `<script>` (`check` rejects it). Slides render in a sandbox without scripts, so inline handlers (`onclick=…`), `javascript:` links and script-driven embeds do nothing either.

### 1.5 Color and surface
- **One accent per deck** (`--dm-accent`). `--dm-accent-2` should be a tint of it, and `--dm-warn` is for actual warnings. Never give each card or item its own color.
- **No gradient text** (`background-clip: text`), **no neon glows** (`0 0 30px` shadows), **no dot grids or mesh blobs** as decoration. Depth comes from type scale, spacing and real imagery.
- Keep one radius scale and one gray family per deck.

### 1.6 Type and copy
- **Wording goes through Codex first.** When slide text, titles or notes should get clearer, shorter or sharper, call `improve_wording` (section 5) instead of rewriting the copy yourself, then review what it changed. Write the first draft yourself; use Codex for the polish.
- Hierarchy through size and weight, not extra colors. Headlines balance automatically (`text-wrap: balance`); keep them to two lines.
- **No em or en dashes** in slide text: use a period, comma or colon, and a hyphen for ranges.
- **No filler words:** seamless, elevate, unleash, unlock, empower, next-gen, cutting-edge, game-changer, revolutionary (also *nahtlos*, *bahnbrechend*). Say concretely what changes.
- No fake-round numbers (99.9 %, 10×) and no placeholder names (Acme, John Doe). Write in the audience's language and use its typographic conventions.

### 1.7 Imagery
- Show the real thing: screenshots and photos via `upload_asset`, or `generate_image` for illustrations and backgrounds (see section 5).
- **Never fake a product UI out of `<div>`s** inside a `.shot` frame; put a real image in it (`check` warns on an empty `.shot`).
- One visual style per deck: pass earlier generated images as `referenceAssets`.

### 1.8 Safe zone and structure
- Slide content lives in `<div class="content">` (1680×780, inside 160 px top / 140 px bottom / 120 px sides). Nothing may rely on scrolling; anything taller than 780 px is clipped.
- To center a block vertically, wrap it: `<div class="content"><div class="fill">…</div></div>`.
- Under a headline, `.split` and `.duo` should flex into the remaining height (`.split` does this automatically; for `.duo` add `.content > .duo { height: auto; flex: 1; min-height: 0; }` to `theme.css`).

### 1.9 Pre-flight before handing over
1. Read the titles alone: do they tell the story as claims?
2. Run `check_deck` (or `decktron check`): zero errors, and fix every `Design:` warning or have a reason for it.
3. No two neighbouring slides share a layout; no equal card rows; kicker on at most every third slide.
4. One accent color; no gradient text, glows, dot grids, em dashes or filler words.
5. Every image is real or generated, and every number has a source.

### 1.10 Speaker notes
The presenter reads the notes at a glance in the presenter view while talking, so write cues, not a script:
- **Short bullet points, not full sentences.** One point per line starting with `- `, a few words each, at most about six per slide.
- Two spaces before `- ` for a sub-point; `**bold**` the one word or number to stress; `# Demo` or `# Transition` as a cue line.
- What to say that the slide does not show: the number to name, the example, the question to ask, the hand-over to the next slide.

```text
# Opening
- Ask: **who** waited for a build today?
- 42 % of CI time is waiting
  - source: our own logs, Q3
- Hand over: what we changed
```

---

## 2. "Show, Don't Tell" Theme Selection & Brand Import

Before drafting an entire deck, establish the visual system first:

### Curated Themes (`data/themes/`)
| Theme | Mood & Palette | Typography | Best For |
|---|---|---|---|
| `midnight-navy` | Deep navy (`#0B1830`) with a single electric-sky accent (`#7DD3FC`); amber (`#FCD34D`) only for warnings; flat canvas | `Lato` + `JetBrains Mono` | Product keynotes, technical demos, dark-room pitches |
| `editorial-light` | Warm paper (`#FAF8F4`), deep charcoal (`#141820`), cobalt (`#1D4ED8`), terracotta (`#C2410C`) | `Newsreader` display + `Inter` + `JetBrains Mono` | Strategy memos, research briefings, daytime board decks |
| `minimal-mono` | Obsidian (`#0D0F12`), slate (`#94A3B8`), emerald (`#34D399`), crisp hairline borders | `Inter` + `JetBrains Mono` | Engineering reviews, architecture specs, benchmarks |

### Extracting Brand Themes from `.pptx`
If the user supplies an existing corporate PowerPoint file, extract its OOXML colors (`dk1`, `lt1`, `accent1..6`), fonts (`majorFont`/`minorFont`), and `ppt/media/*` assets directly:

```bash
decktron import-pptx brand-template.pptx --name acme-brand
```

### Migrating Existing Standalone HTML Decks
Convert legacy single-file HTML slide decks (e.g. `<section class="slide" data-sec="..." data-notes="..." data-demo="...">`) into modular folders while preserving sibling `assets/`:

```bash
decktron import-html legacy/index.html --slug acme-launch --theme midnight-navy
```

---

## 3. Modular Deck Structure

```text
data/decks/<slug>/
├── deck.json        # DeckManifestSchema: metadata, theme, brand, sections, slides[], notes
├── theme.css        # Deck-specific CSS overrides layered after theme CSS
├── comments.json    # InlineCommentSchema[] pinned during browser review
├── assets/          # Local images/SVGs referenced as src="assets/diagram.png"
└── slides/
    ├── 01-title.html
    ├── 02-problem.html
    └── ...
```

Key `deck.json` fields:
- `visibility`: `"public" | "unlisted" | "private"` (`unlisted` uses `shareToken`)
- `tags`: `["Work", "Talk"]` — labels the dashboard filters by. Up to 12, at most 32 characters each, no commas. Only admins see them.
- `brand`: `{ "name": "...", "sublabel": "...", "logoSvg": "<svg ...>" }`
- `sections`: `{ "problem": "Why It Matters", "demo": "Live Demo" }` — matched against each slide's `section` (`data-sec`)
- `slides[]`: `{ id, file, title, section?, notes, demoUrl?, demoLabel?, hidden }`

Always reference deck images relatively as `assets/<filename>` so both the live studio and `export-html` (data-URI embedding) resolve them cleanly.

---

## 4. CSS Layout Primitives & `--dm-*` Tokens

### Layout Primitives
- **Containers:** `.content` (safe `1680×780` stage box), `.fill` (vertical center via `margin: auto 0`; wrap content in it)
- **Typography:** `.statement` (`88px` claim; `<em>` marks the key words in the accent), `.h1` (`80px`), `.h2` (`56px`), `.sub` (`30px`), `.lead` (`28px`), `.kicker` (use sparingly), `.muted`, `.mono`
- **Layout families:** `.split` (asymmetric `7fr 5fr`; `.reverse` = `5fr 7fr`, `.wide` = `2fr 3fr`), `.duo` (`1fr 1fr`), `.grid-2`, `.rules` (hairline-separated list: `<li><strong>Point</strong><p>Detail</p></li>`), `.figure` (image + `figcaption`), `.bleed` (full-bleed image behind the content as a direct child of the slide fragment; `.right` / `.bottom` move the scrim, `.plain` removes it), `.stat` (`.v`, `.l`, `.s`), `.shot` (browser frame around a real `img`), `.code-block`, `.callout`, `.timeline`
- **Components:** `.card` (only for meaningful grouping), `.chip` / `.badge` (real metadata only)
- **Slide variants:** `.divider` (section break), `.closing` (final CTA), `[data-sec="<key>"]` (section accent)
- `.grid-3` / `.grid-4` exist for genuinely parallel content such as logos or screenshots; never fill them with equal text cards.

Full-bleed image example:

```html
<div class="bleed"><img src="assets/harbor-dawn.png" alt="Harbor at dawn"></div>
<div class="content">
  <div class="fill" style="max-width: 900px;">
    <h2 class="statement">The new ferry line cuts the commute to <em>14 minutes</em>.</h2>
  </div>
</div>
```

### Theme Tokens (`--dm-*`)
Override globally in `theme.css` `:root` or per-deck in `deck.json` `tokens`:
- **Surfaces & Ink:** `--dm-bg`, `--dm-bg-deep`, `--dm-ink`, `--dm-ink-2`, `--dm-ink-3`, `--dm-line`, `--dm-card`
- **Accents:** `--dm-accent`, `--dm-accent-2`, `--dm-warn`, `--dm-sec`
- **Shape & Type:** `--dm-radius`, `--dm-font`, `--dm-display-font`, `--dm-mono`

---

## 5. Dual Workflow: Local CLI & Remote MCP

### Local CLI (`decktron`)
```bash
decktron list                                  # List local decks
decktron new q4-roadmap --theme editorial-light --title "Q4 Roadmap"
decktron check q4-roadmap                      # Validate manifest, assets, scripts, word density, design
decktron import-pptx deck.pptx --name corp     # Extract OOXML theme + media
decktron import-html old.html --slug migrated  # Split standalone HTML deck
decktron comments q4-roadmap                   # Print open feedback as Markdown
decktron export-html q4-roadmap -o dist.html   # Build single-file HTML with embedded assets
decktron export-html q4-roadmap --share        # Share version: no private content, no notes
decktron push q4-roadmap --remote https://slides.example.com --token "$DECKTRON_TOKEN"
decktron pull q4-roadmap --remote https://slides.example.com --token "$DECKTRON_TOKEN"
```

### Remote MCP Server (`https://slides.example.com/mcp`)
When authoring or revising decks remotely without a local checkout, connect to the Decktron MCP server:

```json
{
  "mcpServers": {
    "decktron": {
      "type": "http",
      "url": "https://slides.example.com/mcp",
      "headers": {
        "Authorization": "Bearer ${DECKTRON_TOKEN}"
      }
    }
  }
}
```

MCP tools (the REST API offers the same operations):
- **Themes:** `list_themes`, `get_theme`, `upsert_theme` (manifest + CSS), `delete_theme`, `import_pptx_theme` (base64 `.pptx` → new theme)
- **Decks:** `list_decks`, `get_deck`, `create_deck`, `update_deck_meta` (theme, visibility, share token, tags, brand, sections, tokens, deck CSS), `delete_deck`, `duplicate_deck` (start from a template deck), `import_html_deck`
- **Slides:** `create_slide` (with `insertAt` / `insertAfterId`; your own `html`, or `template` + `fill`), `get_slide`, `upsert_slide`, `delete_slide`, `reorder_slides`
- **Template library:** `list_templates` (one line per template), `get_template` (fill schema, notes, example HTML), `render_template` (HTML without changing a deck); see below
- **Assets:** `list_assets`, `upload_asset` (base64; reference as `src="assets/<filename>"`), `get_asset`, `delete_asset`
- **Images:** `generate_image` (prompt → new deck asset via the server's ChatGPT subscription; see below)
- **Wording:** `improve_wording` (Codex rewrites slide copy or a single text; preferred for every wording pass; see below)
- **Comments:** `list_comments`, `add_comment`, `update_comment`, `resolve_comment`, `delete_comment`
- **Quality & export:** `check_deck` (run after edits), `export_html` (`variant: "share"` for the share version), `export_deck_bundle` / `import_deck_bundle`

### Template Library (`list_templates`)
Decktron ships slides and blocks that were designed with care: openings, statements, numbers with counters, bar and line charts computed from data, processes and timelines that draw in, comparisons, image layouts, closings. Most bring motion and optional click reveals (`reveal: "click"`).

- **A head start, not a mold.** Pick a template when it fits what the content *is*; otherwise write the slide yourself. Mix them with your own layouts so the deck does not look assembled from a kit.
- `list_templates` once per session (about 3,000 tokens), filter with `kind` or `category`. Each line shows the fill, e.g. `claim, points[2-4]{head, body}, source?`.
- `create_slide` with `template` and `fill` builds the slide without you writing HTML. The result is ordinary slide HTML with the template's scoped `<style>`: change it freely with `upsert_slide`.
- **Blocks** (`kind: "block"`: charts, timelines, processes) go into slides of your own: `render_template` returns their HTML; place it inside your `.content`.
- `get_template` when you want to adapt one: its `notes` say which classes and CSS variables to change.
- Examples show sample images (`assets/sample-photo.svg`, `sample-portrait.svg`, `sample-screenshot.jpg`); a slide that keeps one gets a copy in its deck so nothing looks broken. Replace them with real images (`upload_asset`, `generate_image`) before the deck is done.

### Generating Images (`generate_image`)
`generate_image` draws a picture with OpenAI's image model and saves it into the deck's `assets/`. It returns `src` for the slide HTML. One image per call, roughly 30–90 seconds, calls queue one at a time; images count against the server's ChatGPT/Codex usage, so generate what the deck needs instead of many variants.

- **Prompt like an art director:** subject, composition (where the empty space for headline text sits), style (photo, watercolor, flat illustration, 3D), lighting, and the deck's palette, e.g. "deep navy background with electric sky-blue accents" for `midnight-navy`.
- **No text in images:** put headlines, labels and numbers in the slide HTML; generated lettering is unreliable.
- **Aspect:** `16:9` (default) for full-bleed backgrounds, `4:3` or `3:2` for `.duo` halves and `.shot` frames, `1:1` for cards or avatars, `9:16` / `3:4` for tall side panels.
- **Consistency:** pass up to four existing assets in `referenceAssets` to keep one visual style across slides, or to rework an image.
- **Check it:** call `get_asset` to look at the result before placing it; with an explicit `filename` a retry replaces the old file, without one it gets a new name.
- **Errors:** "not logged in" or "not set up" means the server needs `codex login` (DEPLOYMENT.md, step 5d); a usage-limit error means wait, don't retry in a loop.

### Improving Wording (`improve_wording`) — preferred for copy
For every wording pass, **prefer `improve_wording` over editing the text yourself.** It sends the slides to Codex (OpenAI, on the server's ChatGPT subscription), which applies the writing rules of section 1: titles as full-sentence claims, short active sentences, no filler or buzzwords, no em dashes, the original language, form of address, facts, names and numbers. It returns one proposal per slide with the old and new title and a list of changes.

1. **Preview:** `improve_wording({ slug, slideIds? })`. Without `slideIds` it takes every visible slide (max 30 per run; split long decks).
2. **Check** the proposals against what the user wants: no invented facts, UI labels unchanged, tone right. Add `instructions` for a second run if needed, e.g. `"einfache Sprache"`, `"kürzer"`, `"Sie statt du"`, `"für den Stadtrat"`.
3. **Apply:** `apply: true` saves every changed proposal whose HTML structure is unchanged (only text differs). Proposals that touched markup come back with `structureOk: false` and their HTML; fix and save those with `upsert_slide`, or skip them. When the user simply asked to improve the wording, you may run with `apply: true` directly and report the changes.
4. `includeNotes: true` also reworks speaker notes. For a single text (deck subtitle, one note, an email draft for the invite), pass `text` and `context` instead of `slug`.
5. Run `check_deck` afterwards.

Only fall back to rewriting copy yourself when the tool reports that Codex is not set up, not logged in or out of quota, and say so. One run takes about 20–90 seconds and shares the queue with `generate_image`.

---

## 6. Addressing Inline Review Comments

In the Decktron browser studio, reviewers enter Comment Mode (`C`) and click any element on a slide. Each pin records:
- `slideId` & `slides/<file>`
- `selector` (exact CSS selector) & `textSnippet`
- `computedStyles` (actual rendered font size, color, spacing)
- `(xPct, yPct)` pin coordinates & `body` review note

**Agent Feedback Loop:**
1. Run `decktron comments <slug>` (locally) or call `list_comments` (via MCP).
2. Open the referenced `slides/<file>` and inspect the target `selector` and `computedStyles`.
3. Apply minimal, targeted HTML or `theme.css` edits—respecting the 1920×1080 box and word budget.
4. Validate with `decktron check <slug>` locally or `check_deck` via MCP (zero errors).
5. Push updates (`decktron push <slug>`) or mark comments resolved (`resolve_comment`).

---

## 7. Rich Declarative Animations (Zero-JS Grammar)

Decktron supports rich motion primitives purely through HTML `data-*` attributes—no inline `<script>` tags needed (`decktron check` stays 100% clean). Animations play automatically in the live presenter, stacked `?all` preview, Edit Studio (with `▶ Replay`), and standalone HTML exports, while keeping filmstrip thumbnails, `?print`, PDF, PPTX, and `prefers-reduced-motion: reduce` static and immediately visible.

### Entrance & Reveal (`data-anim`)
Add `data-anim="<preset>"` to any element:
- **Motion entrances:** `fade`, `fade-up`, `fade-down`, `fade-left`, `fade-right`, `scale-in`, `blur-in`, `clip-reveal` (horizontal wipe), `clip-up` (vertical curtain), `flip-in` (3D perspective card entry), `pop` (spring pop).
- **Bold entrances:** `rise` (big fade-up with a blur-to-sharp), `mask-up` (rises out from behind its own baseline), `words` (a headline word by word, each rising out of its line; `data-word-stagger="70ms"` sets the pace per word, `data-word-total="600ms"` the length of the whole run; `<em>`, `<strong>` and punctuation stay with their word), `zoom-in` (cinematic: settles from 1.3x and blurred), `grow-x` / `grow-y` (bars, rules and progress grow from their start; `data-origin="center"`, `"right"` or `"top"` moves the start), `highlight` (a marker sweeps behind a phrase, e.g. `<mark data-anim="highlight">`; the text stays readable, the color is `--dm-highlight`), `type` (typewriter for one line of monospace text, sized to its text; `data-caret` adds a blinking block cursor), `strike` (a line strikes through a phrase: the claim you are about to correct, the old figure; `--dm-strike` color, `--dm-strike-width` thickness), `settle` (a slow, calm landing from slightly larger and soft; for a closing statement or a portrait, `--dm-settle-from` sets the start scale), `clip-down` (unrolls from the top), `clip-reveal` with `data-origin="right"` (wipes in from the right). Elements inside an inline `<svg>` work too, and `data-stagger` on an `<svg>` or `<g>` staggers its shapes.
- **Choreography beats count:** one hero move per slide (the headline in `words`, the number in `zoom-in`), then the evidence in a quick stagger. Bold is a clear order, not everything moving at once.
- **SVG line-drawing:** `data-anim="draw"` on an `<svg>` or `<path>`/`<line>`/`<circle>`/`<rect>` measures stroke path length dynamically and draws the vector line-art in on slide entry.
- **Timing attributes:** `data-delay="200ms"`, `data-duration="750ms"`, `data-ease="spring | smooth | snap | expo | gentle"` (`gentle` for long, quiet moves).

### Automatic Child Stagger (`data-stagger`)
Put `data-stagger="90ms"` on any container (`.rules`, `.timeline`, a list) to automatically animate its direct children sequentially:
```html
<ul class="rules" data-stagger="100ms" data-anim-children="fade-up" data-delay="120ms">
  <li><strong>Permits</strong><p>11 weeks today, 4 with parallel review.</p></li>
  <li><strong>Staff</strong><p>Two reviewers instead of five hand-offs.</p></li>
</ul>
```

### Continuous Ambient Motion (`data-motion`)
Add `data-motion="<effect>"` sparingly, at most one element per slide, for subtle living visuals (avoid combining transform-based `data-motion` with transform-based `data-anim` on the exact same node; `shimmer` uses `::after` so it combines safely with any `data-anim`):
- `float`, `float-slow`, `tilt-float`, `breathe`, `pulse-glow`, `orbit`, `shimmer` (diagonal highlight sweep), `flow` (animated dashed SVG connector), `ken-burns` (slow zoom on a photo; put it on the image inside a clipping box), `drift` (a decorative glow that wanders slowly).

### Readable Chrome Over Photos (`data-chrome`)
The brand and page number use the theme's ink. Over a full-bleed photo, put `data-chrome="light"` (dark photo: white chrome with a soft shadow) or `data-chrome="dark"` on any element of the slide, e.g. the `.bleed`.

### Animated KPI Counters (`data-count`)
Put `data-count="7068"` (with optional `data-count-prefix`, `data-count-suffix`, `data-count-decimals`, and `data-count-duration` / `data-count-delay` when the count should run on its own clock, e.g. a long count under a quick zoom-in) while keeping the final text inside the element so static/PDF views show the real number:
```html
<div class="v" data-count="83" data-count-suffix="%">83%</div>
<div class="v" data-count="7068">7,068</div>
```

### Progressive Click Reveals (`data-step`) & Transitions (`data-transition`)
- Add `data-step="1"`, `data-step="2"`, … to reveal elements sequentially on `→` / `Space` / click before moving to the next slide.
- **Click spotlight (`data-focus`):** everything stays visible, each click puts one part in the spotlight and dims the rest. Put `data-focus-group` on the container and `data-focus="1"`, `"2 4"` or `"2-3"` on the parts a click step names; unnamed parts of the group dim while any part is in focus. Style the focused part with `.dm-focus` (e.g. a line background), tune the dimming with `--dm-focus-dim` and `--dm-focus-filter` (default `saturate(0.3)`). A step that names no part (or a `data-step` element) lifts the spotlight; `data-focus-clear` on the group adds one last click that lifts it, so the whole picture closes the slide. Outside a group, `data-focus=""` lets an element (a caption, a legend) dim along without ever taking the spotlight. Made for code walkthroughs, a row of a table, one bar of a chart:
```html
<pre class="code" data-focus-group><span class="ln">const files = await queue.pending();</span>
<span class="ln" data-focus="1">for (const f of files) await review(f);</span>
<span class="ln" data-focus="2">await Promise.all(files.map(review));</span></pre>
```
- Inside a `data-step` element, its children's own `data-anim` entrances (and counters) play when the step is revealed, with their delays counted from that click.
- Set `data-transition="zoom | blur | slide | none"` on the slide's inner wrapper or `<section>` when an alternate stage transition fits best.

---

## 8. Collaboration & Live Updates

- **Roles:** Admins can invite per-deck **Editors** (live Studio editing, slide edits, pins) and **Reviewers** (live view & comment pins only) via **Share → Invite Collaborators** or `+ Invite` in Edit Studio.
- **Bilingual Email Invites & Magic Links:** Invites render HTML + plain-text emails in **English** or **Deutsch** (via `RESEND_API_KEY` or `SMTP_*`), with an always-available copyable Magic Link fallback (`?invite=<token>`). An address is needed only to send by email; a link-only invite needs neither address nor name, and the invitee enters a name when accepting.
- **Live Presence & Conflict Protection:** Connected viewers/editors stream updates in real time over SSE (`/collab/stream`)—including `decktron push` and MCP edits—while slide saves send `baseRevision` and open a 3-way conflict resolver on `409 SLIDE_CONFLICT`.
- **Who is really there:** the avatars in the editor bar and the presentation bar show each person once, with a dot: green when they typed, clicked or scrolled in the last two minutes, amber when their tab is open but untouched, grey when the tab is in the background. Hover, focus or tap an avatar for a card with name, role, status, when they were last active, their slide (with **Go there** in the editor) and how many tabs they have open. Your own other tabs are left out.

---

## 9. Share Version Without Personal Data

When a slide shows people (names, faces, chats, profiles), mark it so the deck can be shared safely while the live talk stays complete:
- `data-private` on an element removes it, with everything inside, from the share version. Put it on the slide's outer wrapper to leave the whole slide out.
- `data-share-only` shows an element only in the share version (e.g. „Beispielprofil“ instead of a name). It is hidden in the live deck.
- `data-share-src="assets/<file>-blurred.png"` on an `<img>` swaps the screenshot in the share version. Upload the blurred copy as its own asset.

The share version also drops speaker notes and comments. Share links (`unlisted`) and public decks always serve it; check it with `?variant=share` or `export_html` with `variant: "share"` before sending a link.

