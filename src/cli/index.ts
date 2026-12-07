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
import { terminalSafe } from "./text-scan.js";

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

const REMOTE_URL_KEYS = [
  "DECKTRON_REMOTE_URL",
  "DECKTRON_REMOTE",
  "DECKMASTER_REMOTE_URL",
  "DECKMASTER_REMOTE",
] as const;
const REMOTE_TOKEN_KEYS = [
  "DECKTRON_API_TOKEN",
  "DECKTRON_TOKEN",
  "DECKMASTER_API_TOKEN",
  "DECKMASTER_TOKEN",
] as const;
const REMOTE_KEYS: ReadonlySet<string> = new Set([...REMOTE_URL_KEYS, ...REMOTE_TOKEN_KEYS]);

/** Where push and pull send the deck, and the token they send with it. */
export interface RemoteSettings {
  remote?: string;
  token?: string;
  /** "the shell environment" or the env file both values came from. */
  source?: string;
  /** Places that also set one of the two but were not used, because values are never combined across them. */
  notUsed: string[];
}

function firstSetValue(vars: Record<string, string | undefined>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = vars[key];
    if (value !== undefined && value.trim() !== "") return value;
  }
  return undefined;
}

/** Remote URL and token as one place defines them. */
export function remoteSettingsFrom(
  vars: Record<string, string | undefined>,
  source = "the shell environment",
): RemoteSettings {
  const remote = firstSetValue(vars, REMOTE_URL_KEYS);
  const token = firstSetValue(vars, REMOTE_TOKEN_KEYS);
  return { remote, token, source: remote || token ? source : undefined, notUsed: [] };
}

/**
 * Loads `.env.local` and `.env` from each directory, in order. For ordinary
 * keys the first value found wins and the shell environment wins over files.
 *
 * The remote URL and the API token are different: they are taken as a pair
 * from one place, never one from here and the other from there. Otherwise a
 * `.env` in the working directory that sets only DECKTRON_REMOTE_URL would
 * send the token stored in the Decktron checkout to whatever server it names.
 * The pair comes from the first place that sets both (shell, then the files in
 * order); if none does, from the first place that sets either. The chosen pair
 * replaces the four keys in `env`, so nothing else can mix them up later.
 */
export function loadEnvFiles(dirs: string[], env: NodeJS.ProcessEnv = process.env): RemoteSettings {
  const candidates: RemoteSettings[] = [];
  const fromShell = remoteSettingsFrom(env);
  if (fromShell.source) candidates.push(fromShell);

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
          if (REMOTE_KEYS.has(key)) continue;
          if (env[key] === undefined) {
            env[key] = value;
          }
        }
        const fromFile = remoteSettingsFrom(vars, filePath);
        if (fromFile.source) candidates.push(fromFile);
      } catch {
        // Ignore unreadable env file
      }
    }
  }

  const chosen = candidates.find((c) => c.remote && c.token) ?? candidates[0];
  for (const key of REMOTE_KEYS) delete env[key];
  if (!chosen) return { notUsed: [] };
  if (chosen.remote) {
    env.DECKTRON_REMOTE_URL = chosen.remote;
    env.DECKMASTER_REMOTE_URL = chosen.remote;
  }
  if (chosen.token) {
    env.DECKTRON_API_TOKEN = chosen.token;
    env.DECKMASTER_API_TOKEN = chosen.token;
  }

  const chosenIndex = candidates.indexOf(chosen);
  const notUsed = candidates
    .filter(
      (c, i) =>
        c !== chosen &&
        // Passed over although it comes first, or it has what the chosen place lacks.
        (i < chosenIndex || (!chosen.remote && c.remote) || (!chosen.token && c.token)),
    )
    .map((c) => c.source as string);
  return { remote: chosen.remote, token: chosen.token, source: chosen.source, notUsed };
}

function printHelp(): void {
  console.log(`Decktron CLI v${CLI_VERSION}

Usage:
  decktron <command> [arguments] [options]

Commands:
  list                                   List local decks
  new <slug>                             Scaffold a new deck
  check <slug>                           Validate deck manifest, assets, and density
  import-pptx <file.pptx> --name <name>  Import theme colors, fonts, and media from PPTX
  import-html <file.html> --slug <slug>  Import standalone HTML presentation into deck folder
  export-html <slug> [-o <out.html>]     Export self-contained standalone HTML deck
                                         (--share: without private content and notes)
  comments <slug>                        Print open review comments as Markdown
  push <slug>                            Upload deck bundle to remote Decktron server
  pull <slug>                            Download deck bundle from remote Decktron server

Options:
  --data-dir <dir>       Data directory (default: $DECKTRON_DATA_DIR or ./data)
  --title <text>         Deck title (new, import-html)
  --theme <name>         Theme name (new, import-html; default: midnight-navy)
  --visibility <mode>    public | unlisted | private (default: private)
  --author <text>        Deck author (new)
  --tags <a,b>           Comma-separated tags for filtering the deck list (new)
  --name <theme-name>    Target theme name (import-pptx)
  --label <text>         Human-readable theme label (import-pptx)
  --slug <slug>          Target deck slug (import-html)
  -o, --out <file>       Output path for export-html (use '-' for stdout)
  --share                Export the share version (export-html)
  --remote <url>         Remote server URL (default: $DECKTRON_REMOTE_URL / $DECKTRON_REMOTE or http://127.0.0.1:3000)
  --token <token>        Bearer token (default: $DECKTRON_API_TOKEN / $DECKTRON_TOKEN)
  -h, --help             Show this help
  -v, --version          Show version

The remote URL and token are read as a pair from one place: the shell
environment, or one .env.local / .env file (working directory first, then the
Decktron checkout). A URL from one place is never combined with a token from
another. Legacy DECKMASTER_* variable names are also accepted.`);
}

/** Output goes through terminalSafe: titles, comments and file names in it come from deck files. */
function print(text: string): void {
  console.log(terminalSafe(text));
}

function printWarning(text: string): void {
  console.warn(terminalSafe(text));
}

function printError(text: string): void {
  console.error(terminalSafe(text));
}

export interface RunCliOptions {
  /** Remote URL and token as loadEnvFiles resolved them. Without it they are read from process.env. */
  remoteSettings?: RemoteSettings;
}

/** Flags win; otherwise the pair from one place, or the local default server without a token. */
function resolveRemote(
  values: { remote?: string; token?: string },
  options: RunCliOptions,
): { remote: string; token?: string } {
  const settings = options.remoteSettings ?? remoteSettingsFrom(process.env);
  if (values.remote === undefined || values.token === undefined) {
    for (const place of settings.notUsed) {
      printWarning(
        `Note: remote settings in ${place} were not used. DECKTRON_REMOTE_URL and DECKTRON_API_TOKEN are read together from one place (${settings.source}).`,
      );
    }
  }
  return {
    remote: values.remote ?? settings.remote ?? "http://127.0.0.1:3000",
    token: values.token ?? settings.token,
  };
}

function resolveDataDir(flagValue?: string): string {
  return path.resolve(
    flagValue ?? process.env.DECKTRON_DATA_DIR ?? process.env.DECKMASTER_DATA_DIR ?? path.join(process.cwd(), "data"),
  );
}

function requireArg(value: string | undefined, message: string): string {
  if (!value || !value.trim()) {
    throw new Error(message);
  }
  return value.trim();
}

export async function runCli(argv: string[], options: RunCliOptions = {}): Promise<number> {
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
      share: { type: "boolean" },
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
        print(`No decks found in ${path.join(dataDir, "decks")}`);
        return 0;
      }
      for (const deck of decks) {
        print(`${deck.slug}\t${deck.visibility}\t${deck.theme}\t${deck.slideCount} slides\t${deck.title}`);
      }
      return 0;
    }

    case "new": {
      const slug = requireArg(positionals[1], "Missing deck slug: decktron new <slug>");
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
      print(`Created deck "${result.manifest.slug}" (${result.manifest.slides.length} slides) at ${result.deckDir}`);
      return 0;
    }

    case "check": {
      const slug = requireArg(positionals[1], "Missing deck slug: decktron check <slug>");
      const result = await checkDeck(slug, dataDir);
      for (const warning of result.warnings) {
        printWarning(`WARN: ${warning}`);
      }
      for (const error of result.errors) {
        printError(`ERROR: ${error}`);
      }
      if (result.ok) {
        print(`OK: "${result.slug}" passed (${result.slideCount} slides, ${result.warnings.length} warning(s)).`);
        return 0;
      }
      printError(
        `FAILED: "${result.slug}" has ${result.errors.length} error(s) and ${result.warnings.length} warning(s).`,
      );
      return 1;
    }

    case "import-pptx": {
      const filePath = requireArg(
        positionals[1],
        "Missing input .pptx file: decktron import-pptx <file.pptx> --name <theme-name>",
      );
      const name = requireArg(values.name, "Missing --name <theme-name> flag");
      const result = await importPptxTheme({
        filePath,
        name,
        label: values.label,
        dataDir,
      });
      print(
        `Imported theme "${result.manifest.name}" (${result.manifest.colorScheme}) to ${result.themeDir} (${result.extractedMedia.length} media file(s))`,
      );
      return 0;
    }

    case "import-html": {
      const filePath = requireArg(
        positionals[1],
        "Missing input .html file: decktron import-html <file.html> --slug <slug>",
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
      print(
        `Imported "${result.manifest.slug}" (${result.manifest.slides.length} slides, ${result.copiedAssets.length} asset(s)) to ${result.deckDir}`,
      );
      return 0;
    }

    case "export-html": {
      const slug = requireArg(positionals[1], "Missing deck slug: decktron export-html <slug>");
      const variant = values.share ? "share" : "full";
      const outTarget =
        values.out ?? path.resolve(process.cwd(), variant === "share" ? `${slug}-share.html` : `${slug}.html`);
      const result = await exportStandaloneHtml({
        slug,
        outPath: outTarget,
        dataDir,
        variant,
      });
      if (outTarget === "-") {
        // The document itself, byte for byte, meant to be redirected to a file.
        process.stdout.write(result.html);
      } else {
        print(`Exported "${slug}" (${result.slideCount} slides, ${result.assetCount} embedded asset(s)) to ${result.outPath}`);
      }
      return 0;
    }

    case "comments": {
      const slug = requireArg(positionals[1], "Missing deck slug: decktron comments <slug>");
      const markdown = await getDeckCommentsMarkdown(slug, dataDir);
      // Comment bodies and authors are written by reviewers.
      print(markdown);
      return 0;
    }

    case "push": {
      const slug = requireArg(positionals[1], "Missing deck slug: decktron push <slug>");
      const { remote, token } = resolveRemote(values, options);
      const result = await pushDeck({
        slug,
        remote,
        token,
        dataDir,
      });
      print(`Pushed "${slug}" (${result.slideCount} slides, ${result.assetCount} asset(s)) to ${remote} [HTTP ${result.status}]`);
      return 0;
    }

    case "pull": {
      const slug = requireArg(positionals[1], "Missing deck slug: decktron pull <slug>");
      const { remote, token } = resolveRemote(values, options);
      const result = await pullDeck({
        slug,
        remote,
        token,
        dataDir,
      });
      print(`Pulled "${slug}" (${result.slideCount} slides, ${result.assetCount} asset(s)) to ${result.deckDir}`);
      return 0;
    }

    default:
      throw new Error(`Unknown command "${command}". Run "decktron --help" for usage.`);
  }
}

if (!process.env.VITEST) {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const remoteSettings = loadEnvFiles([process.cwd(), repoRoot]);
  runCli(process.argv.slice(2), { remoteSettings }).then(
    (code) => {
      process.exitCode = code;
    },
    (err: unknown) => {
      // Can carry a remote server's response body or text from a deck file.
      const message = err instanceof Error ? err.message : String(err);
      printError(`Error: ${message}`);
      process.exitCode = 1;
    },
  );
}
