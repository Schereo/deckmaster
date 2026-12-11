/**
 * Code for code templates: a fill field for source text and a small syntax
 * highlighter. It is deliberately simple (comments, strings, numbers,
 * keywords, calls, types, keys): enough to make code readable from the back
 * of a room, never a parser. Output is escaped HTML, one string per line, with
 * tokens as <span class="tk-…">; templates color them in their scoped CSS,
 * starting from codeTokenCss().
 */
import { z } from "zod";
import { escapeHtml } from "../utils.js";

export const CODE_LANGUAGES = [
  "ts",
  "js",
  "python",
  "go",
  "rust",
  "java",
  "sql",
  "bash",
  "json",
  "yaml",
  "html",
  "css",
  "text",
] as const;
export type CodeLanguage = (typeof CODE_LANGUAGES)[number];

export const codeLanguage = z
  .enum(CODE_LANGUAGES)
  .default("text")
  .describe('Language for highlighting: ts, js, python, go, rust, java, sql, bash, json, yaml, html, css or text.');

/**
 * Source text: at most `maxLines` lines of at most `maxColumns` characters.
 * Tabs become two spaces; trailing blank lines are dropped.
 */
export function codeField(maxLines: number, maxColumns: number, description: string) {
  return z
    .string()
    .transform((value) => normalizeCode(value))
    .pipe(
      z
        .string()
        .min(1)
        .refine((value) => value.split("\n").length <= maxLines, {
          message: `At most ${maxLines} lines. Show the lines that matter and cut the rest (a comment such as "// ..." marks the cut).`,
        })
        .refine((value) => value.split("\n").every((line) => line.length <= maxColumns), {
          message: `Lines of at most ${maxColumns} characters. Break long lines the way a formatter would.`,
        }),
    )
    .describe(description);
}

export function normalizeCode(value: string): string {
  const lines = value.replace(/\r\n?/g, "\n").replace(/\t/g, "  ").split("\n").map((line) => line.replace(/\s+$/, ""));
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  while (lines.length && !lines[0]) lines.shift();
  // Remove the indentation every line shares, so pasted snippets sit flush left.
  const indents = lines.filter((line) => line.trim()).map((line) => /^ */.exec(line)![0].length);
  const common = indents.length ? Math.min(...indents) : 0;
  return lines.map((line) => line.slice(common)).join("\n");
}

/** Parses "3", "3-5", "3,7-8" into 1-based line numbers (unknown parts are ignored). */
export function parseLineRange(raw: string, lineCount: number): number[] {
  const out = new Set<number>();
  for (const part of raw.split(/[\s,]+/)) {
    const range = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!range) continue;
    const from = Number(range[1]);
    const to = range[2] ? Number(range[2]) : from;
    for (let n = Math.max(1, from); n <= Math.min(to, lineCount); n++) out.add(n);
  }
  return [...out].sort((a, b) => a - b);
}

type Token = [cls: string, text: string];

const KEYWORDS: Partial<Record<CodeLanguage, string>> = {
  ts: "abstract as async await break case catch class const continue declare default delete do else enum export extends false finally for from function get if implements import in instanceof interface keyof let new null of private protected public readonly return satisfies set static super switch this throw true try type typeof undefined var void while yield",
  js: "as async await break case catch class const continue default delete do else export extends false finally for from function get if import in instanceof let new null of return set static super switch this throw true try typeof undefined var void while yield",
  python: "and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return self True try while with yield match case",
  go: "break case chan const continue default defer else fallthrough false for func go goto if import interface map nil package range return select struct switch true type var",
  rust: "as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while",
  java: "abstract boolean break byte case catch char class const continue default do double else enum extends false final finally float for if implements import instanceof int interface long new null package private protected public return short static super switch this throw throws true try void volatile while var record",
  sql: "add all alter and as asc between by case create delete desc distinct drop else end exists false from full group having in index inner insert into is join key left like limit not null on or order outer primary references right select set table then true union unique update values view when where with count sum avg min max coalesce",
  bash: "if then else elif fi for while do done case esac in function return export local readonly sudo",
  css: "important inherit initial unset none auto",
  yaml: "true false null yes no on off",
  json: "true false null",
};

const keywordSets = new Map<CodeLanguage, Set<string>>();
function keywords(language: CodeLanguage): Set<string> {
  let set = keywordSets.get(language);
  if (!set) {
    const words = (KEYWORDS[language] ?? "").split(" ").filter(Boolean);
    set = new Set(language === "sql" ? words.flatMap((w) => [w, w.toUpperCase()]) : words);
    keywordSets.set(language, set);
  }
  return set;
}

const SLASH_COMMENTS = new Set<CodeLanguage>(["ts", "js", "go", "rust", "java", "css"]);
const HASH_COMMENTS = new Set<CodeLanguage>(["python", "bash", "yaml"]);
const TYPE_NAMES = new Set<CodeLanguage>(["ts", "go", "rust", "java", "python"]);

function tokenize(code: string, language: CodeLanguage): Token[] {
  if (language === "text") return [["", code]];
  const tokens: Token[] = [];
  const kw = keywords(language);
  const push = (cls: string, value: string) => {
    const last = tokens[tokens.length - 1];
    if (last && last[0] === cls) last[1] += value;
    else tokens.push([cls, value]);
  };
  let i = 0;
  let lineStart = true;
  while (i < code.length) {
    const rest = code.slice(i);
    let m: RegExpExecArray | null = null;

    // Comments
    if (SLASH_COMMENTS.has(language) || language === "sql") {
      if ((m = /^\/\*[\s\S]*?(\*\/|$)/.exec(rest))) { push("tk-c", m[0]); i += m[0].length; lineStart = false; continue; }
    }
    if (SLASH_COMMENTS.has(language) && language !== "css" && (m = /^\/\/[^\n]*/.exec(rest))) { push("tk-c", m[0]); i += m[0].length; continue; }
    if (language === "sql" && (m = /^--[^\n]*/.exec(rest))) { push("tk-c", m[0]); i += m[0].length; continue; }
    if (HASH_COMMENTS.has(language) && (m = /^#[^\n]*/.exec(rest)) && (lineStart || /\s$/.test(code.slice(0, i)) || i === 0)) {
      if (!(language === "bash" && /^#!/.test(m[0]) && i !== 0)) { push("tk-c", m[0]); i += m[0].length; continue; }
    }
    if (language === "html" && (m = /^<!--[\s\S]*?(-->|$)/.exec(rest))) { push("tk-c", m[0]); i += m[0].length; continue; }

    // HTML tags and attributes
    if (language === "html") {
      if ((m = /^<\/?[A-Za-z][\w-]*/.exec(rest))) { push("tk-k", m[0]); i += m[0].length; lineStart = false; continue; }
      if ((m = /^[A-Za-z_:][\w:.-]*(?==)/.exec(rest))) { push("tk-p", m[0]); i += m[0].length; continue; }
    }

    // Strings
    if (language === "python" && (m = /^[rbfu]{0,2}("""|''')[\s\S]*?(\1|$)/i.exec(rest))) { push("tk-s", m[0]); i += m[0].length; lineStart = false; continue; }
    if ((language === "ts" || language === "js" || language === "go") && (m = /^`(?:\\[\s\S]|[^`\\])*`?/.exec(rest))) { push("tk-s", m[0]); i += m[0].length; lineStart = false; continue; }
    if ((m = /^"(?:\\.|[^"\\\n])*"?/.exec(rest))) {
      const isKey = (language === "json" || language === "yaml") && /^\s*:/.test(code.slice(i + m[0].length));
      push(isKey ? "tk-p" : "tk-s", m[0]);
      i += m[0].length;
      lineStart = false;
      continue;
    }
    if (language !== "rust" && (m = /^'(?:\\.|[^'\\\n])*'?/.exec(rest))) { push("tk-s", m[0]); i += m[0].length; lineStart = false; continue; }

    // YAML keys at the start of a line, CSS properties and selectors
    if (language === "yaml" && lineStart && (m = /^(\s*-?\s*)([\w.-]+)(?=\s*:)/.exec(rest))) {
      push("", m[1]); push("tk-p", m[2]); i += m[0].length; lineStart = false; continue;
    }
    if (language === "css" && (m = /^[a-z-]+(?=\s*:[^:])/.exec(rest)) && !lineStart) { push("tk-p", m[0]); i += m[0].length; continue; }
    if (language === "css" && (m = /^[.#][A-Za-z_][\w-]*/.exec(rest))) { push("tk-t", m[0]); i += m[0].length; lineStart = false; continue; }

    // Bash: the command word, flags and variables
    if (language === "bash") {
      if ((m = /^\$\{?[A-Za-z_][\w]*\}?/.exec(rest))) { push("tk-t", m[0]); i += m[0].length; lineStart = false; continue; }
      if ((m = /^--?[A-Za-z][\w-]*/.exec(rest)) && /(^|\s)$/.test(code.slice(Math.max(0, i - 1), i))) { push("tk-p", m[0]); i += m[0].length; continue; }
      const before = code.slice(0, i);
      if ((m = /^[A-Za-z_./][\w./-]*/.exec(rest)) && /(^|\n|\||&&|;|\$\(|\$ )\s*$/.test(before) && !kw.has(m[0])) {
        push("tk-f", m[0]); i += m[0].length; lineStart = false; continue;
      }
    }

    // Numbers
    if ((m = /^(0x[\da-fA-F_]+|\d[\d_]*(\.\d+)?([eE][+-]?\d+)?)(px|em|rem|ms|s|%)?/.exec(rest)) && !/[\w$]$/.test(code.slice(0, i))) {
      push("tk-n", m[0]); i += m[0].length; lineStart = false; continue;
    }

    // Decorators and annotations
    if ((language === "python" || language === "ts" || language === "java") && (m = /^@[A-Za-z_][\w.]*/.exec(rest))) { push("tk-t", m[0]); i += m[0].length; lineStart = false; continue; }

    // Words: keywords, calls, types
    if ((m = /^[A-Za-z_$][\w$]*/.exec(rest))) {
      const word = m[0];
      const after = code.slice(i + word.length);
      let cls = "";
      if (kw.has(word)) cls = "tk-k";
      else if (/^\s*\(/.test(after) || (language === "rust" && /^!\s*[([]/.test(after))) cls = "tk-f";
      else if (TYPE_NAMES.has(language) && /^[A-Z][a-z0-9]/.test(word) && word.length > 1) cls = "tk-t";
      push(cls, word);
      i += word.length;
      lineStart = false;
      continue;
    }

    const ch = code[i];
    push("", ch);
    if (ch === "\n") lineStart = true;
    else if (!/\s/.test(ch)) lineStart = false;
    i += 1;
  }
  return tokens;
}

/** Highlighted, escaped HTML for each line of `code`. */
export function highlightLines(code: string, language: CodeLanguage = "text"): string[] {
  const lines: string[] = [""];
  for (const [cls, value] of tokenize(code, language)) {
    const parts = value.split("\n");
    parts.forEach((part, index) => {
      if (index > 0) lines.push("");
      if (!part) return;
      const escaped = escapeHtml(part);
      lines[lines.length - 1] += cls ? `<span class="${cls}">${escaped}</span>` : escaped;
    });
  }
  return lines;
}

/**
 * A starting point for token colors in a template's scoped CSS: one accent
 * for keywords, its tint for strings and numbers, ink for the rest. Stays
 * within two accent families, as the design lint asks.
 */
export function codeTokenCss(scope: string): string {
  return `
${scope} .tk-k { color: var(--dm-accent); }
${scope} .tk-s, ${scope} .tk-n { color: var(--dm-accent-2); }
${scope} .tk-c { color: var(--dm-ink-3); font-style: italic; }
${scope} .tk-f { color: var(--dm-ink); font-weight: 600; }
${scope} .tk-t { color: var(--dm-ink); }
${scope} .tk-p { color: var(--dm-ink-2); }`;
}
