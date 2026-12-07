#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { DeckVisibilitySchema } from "../shared/schema.js";
import {
  checkDeck,
  exportStandaloneHtml,
  getDeckCommentsMarkdown,
  listDecks,
  pullDeck,
  pushDeck,
  scaffoldDeck,
} from "./commands.js";
import { importHtmlDeck, importPptxTheme } from "./importers.js";

const CLI_VERSION = "0.1.0";

export function parseEnvContent(content: string): Record<string, string> {
  const parsed: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const withoutExport = trimmed.startsWith("export ") ? trimmed.slice(7).trim() : trimmed;
    const eqIdx = withoutExport.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = withoutExport.slice(0, eqIdx).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = withoutExport.slice(eqIdx + 1).trim();
    if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
      value = value.slice(1, -1).replace(/'\\''/g, "'");
    } else if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
      value = value
        .slice(1, -1)
        .replace(/\\n/g, "\n")
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, "\\");
    } else {
      const commentIdx = value.indexOf(" #");
      if (commentIdx !== -1) {
        value = value.slice(0, commentIdx).trim();
      }
    }
    parsed[key] = value;
  }
  return parsed;
}

export function loadEnvFiles(dirs: string[], env: NodeJS.ProcessEnv = process.env): void {
  const seenFiles = new Set<string>();
  for (const dir of dirs) {
    if (!dir) continue;
    for (const filename of [".env.local", ".env"]) {
      const filePath = path.resolve(dir, filename);
      if (seenFiles.has(filePath)) continue;
      seenFiles.add(filePath);
      if (!fs.existsSync(filePath)) continue;
      try {
        const content = fs.readFileSync(filePath, "utf8");
        const vars = parseEnvContent(content);
        for (const [key, value] of Object.entries(vars)) {
          if (env[key] === undefined) {
            env[key] = value;
          }
        }
      } catch {
        // Ignore unreadable env file
      }
    }
  }
}

function printHelp(): void {
  console.log(`DeckMaster CLI v${CLI_VERSION}

Usage:
  deckmaster <command> [arguments] [options]

Commands:
  list                                   List local decks
  new <slug>                             Scaffold a new deck
  check <slug>                           Validate deck manifest, assets, and density
  import-pptx <file.pptx> --name <name>  Import theme colors, fonts, and media from PPTX
  import-html <file.html> --slug <slug>  Import standalone HTML presentation into deck folder
  export-html <slug> [-o <out.html>]     Export self-contained standalone HTML deck
  comments <slug>                        Print open review comments as Markdown
  push <slug>                            Upload deck bundle to remote DeckMaster server
  pull <slug>                            Download deck bundle from remote DeckMaster server

Options:
  --data-dir <dir>       Data directory (default: $DECKMASTER_DATA_DIR or ./data)
  --title <text>         Deck title (new, import-html)
  --theme <name>         Theme name (new, import-html; default: midnight-navy)
  --visibility <mode>    public | unlisted | private (default: private)
  --author <text>        Deck author (new)
  --tags <a,b>           Comma-separated tags for filtering the deck list (new)
  --name <theme-name>    Target theme name (import-pptx)
  --label <text>         Human-readable theme label (import-pptx)
  --slug <slug>          Target deck slug (import-html)
  -o, --out <file>       Output path for export-html (use '-' for stdout)
  --remote <url>         Remote server URL (default: $DECKMASTER_REMOTE_URL / $DECKMASTER_REMOTE or http://127.0.0.1:3000)
  --token <token>        Bearer token (default: $DECKMASTER_API_TOKEN / $DECKMASTER_TOKEN)
  -h, --help             Show this help
  -v, --version          Show version`);
}

function resolveDataDir(flagValue?: string): string {
  return path.resolve(flagValue ?? process.env.DECKMASTER_DATA_DIR ?? path.join(process.cwd(), "data"));
}

function requireArg(value: string | undefined, message: string): string {
  if (!value || !value.trim()) {
    throw new Error(message);
  }
  return value.trim();
}

export async function runCli(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      "data-dir": { type: "string" },
      title: { type: "string" },
      theme: { type: "string" },
      visibility: { type: "string" },
      author: { type: "string" },
      tags: { type: "string" },
      name: { type: "string" },
      label: { type: "string" },
      slug: { type: "string" },
      out: { type: "string", short: "o" },
      remote: { type: "string" },
      token: { type: "string" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });

  if (values.version) {
    console.log(CLI_VERSION);
    return 0;
  }

  const command = positionals[0];
  if (values.help || !command || command === "help") {
    printHelp();
    return 0;
  }

  const dataDir = resolveDataDir(values["data-dir"]);

  switch (command) {
    case "list": {
      const decks = await listDecks(dataDir);
      if (decks.length === 0) {
        console.log(`No decks found in ${path.join(dataDir, "decks")}`);
        return 0;
      }
      for (const deck of decks) {
        console.log(
          `${deck.slug}\t${deck.visibility}\t${deck.theme}\t${deck.slideCount} slides\t${deck.title}`,
        );
      }
      return 0;
    }

    case "new": {
      const slug = requireArg(positionals[1], "Missing deck slug: deckmaster new <slug>");
      const visibility = values.visibility
        ? DeckVisibilitySchema.parse(values.visibility)
        : "private";
      const result = await scaffoldDeck({
        slug,
        title: values.title,
        theme: values.theme,
        visibility,
        author: values.author,
        tags: values.tags ? values.tags.split(",") : undefined,
        dataDir,
      });
      console.log(
        `Created deck "${result.manifest.slug}" (${result.manifest.slides.length} slides) at ${result.deckDir}`,
      );
      return 0;
    }

    case "check": {
      const slug = requireArg(positionals[1], "Missing deck slug: deckmaster check <slug>");
      const result = await checkDeck(slug, dataDir);
      for (const warning of result.warnings) {
        console.warn(`WARN: ${warning}`);
      }
      for (const error of result.errors) {
        console.error(`ERROR: ${error}`);
      }
      if (result.ok) {
        console.log(
          `OK: "${result.slug}" passed (${result.slideCount} slides, ${result.warnings.length} warning(s)).`,
        );
        return 0;
      }
      console.error(
        `FAILED: "${result.slug}" has ${result.errors.length} error(s) and ${result.warnings.length} warning(s).`,
      );
      return 1;
    }

    case "import-pptx": {
      const filePath = requireArg(
        positionals[1],
        "Missing input .pptx file: deckmaster import-pptx <file.pptx> --name <theme-name>",
      );
      const name = requireArg(values.name, "Missing --name <theme-name> flag");
      const result = await importPptxTheme({
        filePath,
        name,
        label: values.label,
        dataDir,
      });
      console.log(
        `Imported theme "${result.manifest.name}" (${result.manifest.colorScheme}) to ${result.themeDir} (${result.extractedMedia.length} media file(s))`,
      );
      return 0;
    }

    case "import-html": {
      const filePath = requireArg(
        positionals[1],
        "Missing input .html file: deckmaster import-html <file.html> --slug <slug>",
      );
      const slug = requireArg(values.slug, "Missing --slug <slug> flag");
      const visibility = values.visibility
        ? DeckVisibilitySchema.parse(values.visibility)
        : "private";
      const result = await importHtmlDeck({
        filePath,
        slug,
        title: values.title,
        theme: values.theme,
        visibility,
        dataDir,
      });
      console.log(
        `Imported "${result.manifest.slug}" (${result.manifest.slides.length} slides, ${result.copiedAssets.length} asset(s)) to ${result.deckDir}`,
      );
      return 0;
    }

    case "export-html": {
      const slug = requireArg(positionals[1], "Missing deck slug: deckmaster export-html <slug>");
      const outTarget = values.out ?? path.resolve(process.cwd(), `${slug}.html`);
      const result = await exportStandaloneHtml({
        slug,
        outPath: outTarget,
        dataDir,
      });
      if (outTarget === "-") {
        process.stdout.write(result.html);
      } else {
        console.log(
          `Exported "${slug}" (${result.slideCount} slides, ${result.assetCount} embedded asset(s)) to ${result.outPath}`,
        );
      }
      return 0;
    }

    case "comments": {
      const slug = requireArg(positionals[1], "Missing deck slug: deckmaster comments <slug>");
      const markdown = await getDeckCommentsMarkdown(slug, dataDir);
      console.log(markdown);
      return 0;
    }

    case "push": {
      const slug = requireArg(positionals[1], "Missing deck slug: deckmaster push <slug>");
      const remote =
        values.remote ??
        process.env.DECKMASTER_REMOTE_URL ??
        process.env.DECKMASTER_REMOTE ??
        "http://127.0.0.1:3000";
      const token = values.token ?? process.env.DECKMASTER_API_TOKEN ?? process.env.DECKMASTER_TOKEN;
      const result = await pushDeck({
        slug,
        remote,
        token,
        dataDir,
      });
      console.log(
        `Pushed "${slug}" (${result.slideCount} slides, ${result.assetCount} asset(s)) to ${remote} [HTTP ${result.status}]`,
      );
      return 0;
    }

    case "pull": {
      const slug = requireArg(positionals[1], "Missing deck slug: deckmaster pull <slug>");
      const remote =
        values.remote ??
        process.env.DECKMASTER_REMOTE_URL ??
        process.env.DECKMASTER_REMOTE ??
        "http://127.0.0.1:3000";
      const token = values.token ?? process.env.DECKMASTER_API_TOKEN ?? process.env.DECKMASTER_TOKEN;
      const result = await pullDeck({
        slug,
        remote,
        token,
        dataDir,
      });
      console.log(
        `Pulled "${slug}" (${result.slideCount} slides, ${result.assetCount} asset(s)) to ${result.deckDir}`,
      );
      return 0;
    }

    default:
      throw new Error(`Unknown command "${command}". Run "deckmaster --help" for usage.`);
  }
}

if (!process.env.VITEST) {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  loadEnvFiles([process.cwd(), repoRoot]);
  runCli(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`Error: ${message}`);
      process.exitCode = 1;
    },
  );
}
