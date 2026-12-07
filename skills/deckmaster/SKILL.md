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
   - Never put `<script>` tags inside slide fragments (`deckmaster check` rejects them).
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
- **Decks:** `list_decks`, `get_deck`, `create_deck`, `update_deck_meta` (theme, visibility, share token, brand, sections, tokens, deck CSS), `delete_deck`, `duplicate_deck` (start from a template deck), `import_html_deck`
- **Slides:** `create_slide` (with `insertAt` / `insertAfterId`), `get_slide`, `upsert_slide`, `delete_slide`, `reorder_slides`
- **Assets:** `list_assets`, `upload_asset` (base64; reference as `src="assets/<filename>"`), `get_asset`, `delete_asset`
- **Comments:** `list_comments`, `add_comment`, `update_comment`, `resolve_comment`, `delete_comment`
- **Quality & export:** `check_deck` (run after edits), `export_html`, `export_deck_bundle` / `import_deck_bundle`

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
