---
name: deckmaster
description: Build, style, review, and ship modular 1920x1080 HTML presentations in DeckMaster using the local CLI, curated themes, CSS layout primitives, inline visual review comments, and remote MCP tools.
---

# DeckMaster Playbook

DeckMaster treats presentations as modular, version-controlled `1920×1080` HTML fragments backed by a typed `deck.json` manifest and layered `--dm-*` CSS tokens. Every slide is an independent HTML fragment—no auto-injected chrome inside slides, no brittle binary lock-in.

---

## 1. Design Philosophy & Anti-AI-Slop Rules

Every slide must look intentional, scannable in under 5 seconds, and completely free of overflow:

1. **Respect the 1920×1080 Safe Zone:**
   - Outer chrome occupies top (`160px`), bottom (`140px`), left (`120px`), and right (`120px`).
   - Place slide content inside `<div class="content">` (`1680×780` usable box).
   - Never rely on scrolling—`overflow: hidden` clips anything taller than `780px`.
2. **Word Budget (≤ 80–100 words per slide):**
   - Keep body copy tight (`deckmaster check` warns above `120` words).
   - One core takeaway per slide. Replace paragraphs with sharp headlines + visual structure.
3. **Break Layout Monotony:**
   - Never repeat the same 3-card grid on consecutive slides.
   - Alternate across: hero title (`.fill`), 2-column split (`.duo`), big-number anchor (`.stat`), browser screenshot frame (`.shot`), 3/4-up comparison (`.grid-3` / `.grid-4`), section `.divider`, and `.closing`.
4. **No Generic Chrome or Scripts:**
   - Do **not** manually add `.dm-brand`, `.dm-secchip`, `.dm-pageno`, or `.dm-live` inside `slides/*.html`—the stage injects them from `deck.json`.
   - Never put `<script>` tags inside slide fragments (`deckmaster check` rejects them). The app renders slides in a sandbox without scripts, so inline handlers (`onclick=…`), `javascript:` links and script-driven embeds do nothing either.
5. **Check `.duo` inside `.content` with headers:**
   - `.duo` defaults to `height: 100%`. If placed beneath `.kicker` + `.h2`, constrain it in `theme.css` with `.content > .duo { height: auto; flex: 1; min-height: 0; }`.

---

## 2. "Show, Don't Tell" Theme Selection & Brand Import

Before drafting an entire deck, establish the visual system first:

### Curated Themes (`data/themes/`)
| Theme | Mood & Palette | Typography | Best For |
|---|---|---|---|
| `midnight-navy` | Deep navy (`#0B1830`), electric sky (`#7DD3FC`), orchid (`#E879F9`), warm amber (`#FCD34D`), radial mesh + dot grid | `Lato` + `JetBrains Mono` | Product keynotes, technical demos, dark-room pitches |
| `editorial-light` | Warm paper (`#FAF8F4`), deep charcoal (`#141820`), cobalt (`#1D4ED8`), terracotta (`#C2410C`) | `Newsreader` display + `Inter` + `JetBrains Mono` | Strategy memos, research briefings, daytime board decks |
| `minimal-mono` | Obsidian (`#0D0F12`), slate (`#94A3B8`), emerald (`#34D399`), crisp hairline borders | `Inter` + `JetBrains Mono` | Engineering reviews, architecture specs, benchmarks |

### Extracting Brand Themes from `.pptx`
If the user supplies an existing corporate PowerPoint file, extract its OOXML colors (`dk1`, `lt1`, `accent1..6`), fonts (`majorFont`/`minorFont`), and `ppt/media/*` assets directly:

```bash
deckmaster import-pptx brand-template.pptx --name acme-brand
```

### Migrating Existing Standalone HTML Decks
Convert legacy single-file HTML slide decks (e.g. `<section class="slide" data-sec="..." data-notes="..." data-demo="...">`) into modular folders while preserving sibling `assets/`:

```bash
deckmaster import-html legacy/index.html --slug acme-launch --theme midnight-navy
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
- `tags`: `["Work", "Volt"]` — labels the dashboard filters by. Up to 12, at most 32 characters each, no commas. Only admins see them.
- `brand`: `{ "name": "...", "sublabel": "...", "logoSvg": "<svg ...>" }`
- `sections`: `{ "problem": "Why It Matters", "demo": "Live Demo" }` — matched against each slide's `section` (`data-sec`)
- `slides[]`: `{ id, file, title, section?, notes, demoUrl?, demoLabel?, hidden }`

Always reference deck images relatively as `assets/<filename>` so both the live studio and `export-html` (data-URI embedding) resolve them cleanly.

---

## 4. CSS Layout Primitives & `--dm-*` Tokens

### Layout Primitives
- **Containers:** `.content` (safe `1680×780` stage box), `.fill` (vertical center via `margin: auto 0`)
- **Typography:** `.kicker`, `.h1` (`80px`), `.h2` (`56px`), `.sub` (`30px`), `.lead` (`28px`), `.muted`, `.mono`
- **Components:** `.card`, `.chip` (`.chip.accent`, `.chip.warn`), `.stat` (`.v`, `.l`, `.s`), `.shot` (`.bar` + `img` macOS-style browser frame)
- **Grids:** `.grid-2`, `.grid-3`, `.grid-4`, `.duo` (`1fr 1fr` split)
- **Slide Variants:** `.divider` (section break), `.closing` (final CTA), `[data-sec="<key>"]` (section accent)

### Theme Tokens (`--dm-*`)
Override globally in `theme.css` `:root` or per-deck in `deck.json` `tokens`:
- **Surfaces & Ink:** `--dm-bg`, `--dm-bg-deep`, `--dm-ink`, `--dm-ink-2`, `--dm-ink-3`, `--dm-line`, `--dm-card`
- **Accents:** `--dm-accent`, `--dm-accent-2`, `--dm-warn`, `--dm-sec`
- **Shape & Type:** `--dm-radius`, `--dm-font`, `--dm-display-font`, `--dm-mono`

---

## 5. Dual Workflow: Local CLI & Remote MCP

### Local CLI (`deckmaster`)
```bash
deckmaster list                                  # List local decks
deckmaster new q4-roadmap --theme editorial-light --title "Q4 Roadmap"
deckmaster check q4-roadmap                      # Validate manifest, assets, scripts, word density
deckmaster import-pptx deck.pptx --name corp     # Extract OOXML theme + media
deckmaster import-html old.html --slug migrated  # Split standalone HTML deck
deckmaster comments q4-roadmap                   # Print open feedback as Markdown
deckmaster export-html q4-roadmap -o dist.html   # Build single-file HTML with embedded assets
deckmaster push q4-roadmap --remote https://presentations.timsigl.de --token "$DECKMASTER_TOKEN"
deckmaster pull q4-roadmap --remote https://presentations.timsigl.de --token "$DECKMASTER_TOKEN"
```

### Remote MCP Server (`https://presentations.timsigl.de/mcp`)
When authoring or revising decks remotely without a local checkout, connect to the DeckMaster MCP server:

```json
{
  "mcpServers": {
    "deckmaster": {
      "type": "http",
      "url": "https://presentations.timsigl.de/mcp",
      "headers": {
        "Authorization": "Bearer ${DECKMASTER_TOKEN}"
      }
    }
  }
}
```

MCP tools (the REST API offers the same operations):
- **Themes:** `list_themes`, `get_theme`, `upsert_theme` (manifest + CSS), `delete_theme`, `import_pptx_theme` (base64 `.pptx` → new theme)
- **Decks:** `list_decks`, `get_deck`, `create_deck`, `update_deck_meta` (theme, visibility, share token, tags, brand, sections, tokens, deck CSS), `delete_deck`, `duplicate_deck` (start from a template deck), `import_html_deck`
- **Slides:** `create_slide` (with `insertAt` / `insertAfterId`), `get_slide`, `upsert_slide`, `delete_slide`, `reorder_slides`
- **Assets:** `list_assets`, `upload_asset` (base64; reference as `src="assets/<filename>"`), `get_asset`, `delete_asset`
- **Images:** `generate_image` (prompt → new deck asset via the server's ChatGPT subscription; see below)
- **Comments:** `list_comments`, `add_comment`, `update_comment`, `resolve_comment`, `delete_comment`
- **Quality & export:** `check_deck` (run after edits), `export_html`, `export_deck_bundle` / `import_deck_bundle`

### Generating Images (`generate_image`)
`generate_image` draws a picture with OpenAI's image model and saves it into the deck's `assets/`. It returns `src` for the slide HTML. One image per call, roughly 30–90 seconds, calls queue one at a time; images count against the server's ChatGPT/Codex usage, so generate what the deck needs instead of many variants.

- **Prompt like an art director:** subject, composition (where the empty space for headline text sits), style (photo, watercolor, flat illustration, 3D), lighting, and the deck's palette, e.g. "deep navy background with electric sky-blue accents" for `midnight-navy`.
- **No text in images:** put headlines, labels and numbers in the slide HTML; generated lettering is unreliable.
- **Aspect:** `16:9` (default) for full-bleed backgrounds, `4:3` or `3:2` for `.duo` halves and `.shot` frames, `1:1` for cards or avatars, `9:16` / `3:4` for tall side panels.
- **Consistency:** pass up to four existing assets in `referenceAssets` to keep one visual style across slides, or to rework an image.
- **Check it:** call `get_asset` to look at the result before placing it; with an explicit `filename` a retry replaces the old file, without one it gets a new name.
- **Errors:** "not logged in" or "not set up" means the server needs `codex login` (DEPLOYMENT.md, step 5d); a usage-limit error means wait, don't retry in a loop.

---

## 6. Addressing Inline Review Comments

In the DeckMaster browser studio, reviewers enter Comment Mode (`C`) and click any element on a slide. Each pin records:
- `slideId` & `slides/<file>`
- `selector` (exact CSS selector) & `textSnippet`
- `computedStyles` (actual rendered font size, color, spacing)
- `(xPct, yPct)` pin coordinates & `body` review note

**Agent Feedback Loop:**
1. Run `deckmaster comments <slug>` (locally) or call `list_comments` (via MCP).
2. Open the referenced `slides/<file>` and inspect the target `selector` and `computedStyles`.
3. Apply minimal, targeted HTML or `theme.css` edits—respecting the 1920×1080 box and word budget.
4. Validate with `deckmaster check <slug>` locally or `check_deck` via MCP (zero errors).
5. Push updates (`deckmaster push <slug>`) or mark comments resolved (`resolve_comment`).

---

## 7. Rich Declarative Animations (Zero-JS Grammar)

DeckMaster supports rich motion primitives purely through HTML `data-*` attributes—no inline `<script>` tags needed (`deckmaster check` stays 100% clean). Animations play automatically in the live presenter (`body.dm-deck`) and standalone HTML exports, and auto-disable in Edit Studio, thumbnails, `?all`, `?print`, PDF, PPTX, and `prefers-reduced-motion: reduce`.

### Entrance & Reveal (`data-anim`)
Add `data-anim="<preset>"` to any element:
- **Motion entrances:** `fade`, `fade-up`, `fade-down`, `fade-left`, `fade-right`, `scale-in`, `blur-in`, `clip-reveal` (horizontal wipe), `clip-up` (vertical curtain), `flip-in` (3D perspective card entry), `pop` (spring pop).
- **SVG line-drawing:** `data-anim="draw"` on an `<svg>` or `<path>`/`<line>`/`<circle>`/`<rect>` measures stroke path length dynamically and draws the vector line-art in on slide entry.
- **Timing attributes:** `data-delay="200ms"`, `data-duration="750ms"`, `data-ease="spring | smooth | snap | expo"`.

### Automatic Child Stagger (`data-stagger`)
Put `data-stagger="90ms"` on any container (`.grid-3`, `.timeline`, `.stats`, list) to automatically animate its direct children sequentially:
```html
<div class="grid-3 fill" data-stagger="100ms" data-anim-children="fade-up" data-delay="120ms">
  <div class="card" data-motion="shimmer">...</div>
  <div class="card">...</div>
  <div class="card">...</div>
</div>
```

### Continuous Ambient Motion (`data-motion`)
Add `data-motion="<effect>"` for subtle living visuals (avoid combining transform-based `data-motion` with transform-based `data-anim` on the exact same node—`shimmer` uses `::after` so it combines safely with any `data-anim`):
- `float`, `float-slow`, `tilt-float`, `breathe`, `pulse-glow`, `orbit`, `shimmer` (diagonal highlight sweep), `flow` (animated dashed SVG connector).

### Animated KPI Counters (`data-count`)
Put `data-count="7068"` (with optional `data-count-prefix`, `data-count-suffix`, `data-count-decimals`) while keeping the final text inside the element so static/PDF views show the real number:
```html
<div class="v" data-count="83" data-count-suffix="%">83%</div>
<div class="v" data-count="7068">7,068</div>
```

### Progressive Click Reveals (`data-step`) & Transitions (`data-transition`)
- Add `data-step="1"`, `data-step="2"`, … to reveal elements sequentially on `→` / `Space` / click before moving to the next slide.
- Set `data-transition="zoom | blur | slide | none"` on the slide's inner wrapper or `<section>` when an alternate stage transition fits best.

---

## 8. Collaboration & Live Updates

- **Roles:** Admins can invite per-deck **Editors** (live Studio editing, slide edits, pins) and **Reviewers** (live view & comment pins only) via **Share → Invite Collaborators** or `+ Invite` in Edit Studio.
- **Bilingual Email Invites & Magic Links:** Invites render HTML + plain-text emails in **English** or **Deutsch** (via `RESEND_API_KEY` or `SMTP_*`), with an always-available copyable Magic Link fallback (`?invite=<token>`).
- **Live Presence & Conflict Protection:** Connected viewers/editors stream updates in real time over SSE (`/collab/stream`)—including `deckmaster push` and MCP edits—while slide saves send `baseRevision` and open a 3-way conflict resolver on `409 SLIDE_CONFLICT`.
