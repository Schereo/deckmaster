/**
 * Linear-time scanners for the HTML, CSS and XML that the CLI, the deck check
 * and the importers read.
 *
 * All of that input can come from someone else: an invited editor's slide, an
 * HTML deck or a PowerPoint template handed to the admin. The regular
 * expressions these functions replace backtracked quadratically on unclosed
 * input (`<!--`, `<style`, `url(` or `<h1>` repeated without their closing
 * part), and the server runs them on its only thread. Each function names the
 * expression whose result it reproduces; tests compare the two on generated
 * input.
 */

/**
 * Lowercases A-Z and nothing else. The result has exactly the input's length,
 * so an index found in it is valid in the input (`String#toLowerCase` can
 * change the length, for example for "İ"). This is also exactly how a regular
 * expression with the `i` flag and without `u` folds case.
 */
export function asciiLower(text: string): string {
  return text.replace(/[A-Z]+/g, (run) => run.toLowerCase());
}

/** `[A-Za-z0-9_]`: the characters `\b` treats as word characters. */
export function isWordCode(code: number): boolean {
  return isAlnumCode(code) || code === 95;
}

/** `[a-z0-9]` under the `i` flag. */
export function isAlnumCode(code: number): boolean {
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

/** `\s` in a regular expression. */
export function isSpaceCode(code: number): boolean {
  return (
    (code >= 9 && code <= 13) ||
    code === 32 ||
    code === 0xa0 ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000 ||
    code === 0xfeff
  );
}

/** True when `\b` holds right after a word character at `index - 1`. */
function boundaryAfterWord(text: string, index: number): boolean {
  return index >= text.length || !isWordCode(text.charCodeAt(index));
}

/**
 * "First occurrence at or after `from`" for a left-to-right pass. The last
 * answer is remembered: nothing occurs between the last query and its answer,
 * so a later query that lands in that stretch is answered without searching
 * again. As long as queries do not move backwards, the total work stays linear.
 */
export class ForwardSearch {
  private lastFrom = 0;
  private lastResult = 0;
  private hasResult = false;

  constructor(private readonly find: (from: number) => number) {}

  at(from: number): number {
    if (
      this.hasResult &&
      from >= this.lastFrom &&
      (this.lastResult === -1 || from <= this.lastResult)
    ) {
      return this.lastResult;
    }
    this.lastFrom = from;
    this.lastResult = this.find(from);
    this.hasResult = true;
    return this.lastResult;
  }
}

/** `text.replace(/<!--[\s\S]*?-->/g, replacement)` */
export function removeHtmlComments(text: string, replacement = " "): string {
  let out = "";
  let pos = 0;
  for (;;) {
    const start = text.indexOf("<!--", pos);
    if (start === -1) break;
    const end = text.indexOf("-->", start + 4);
    // Without a closing "-->" here there is none after any later "<!--" either.
    if (end === -1) break;
    out += text.slice(pos, start) + replacement;
    pos = end + 3;
  }
  return out + text.slice(pos);
}

function assertTagName(tag: string): void {
  if (!/^[a-z][a-z0-9]*$/.test(tag)) throw new Error(`Unsupported tag name "${tag}"`);
}

/**
 * Element matches of `/<tag\b[^>]*>([\s\S]*?)<\/tag>/gi`, in order: where
 * each starts, where its body starts and ends, and where the match ends.
 */
function scanElements(
  text: string,
  lower: string,
  tag: string,
  limit: number,
): Array<{ start: number; bodyStart: number; bodyEnd: number; end: number }> {
  assertTagName(tag);
  const open = `<${tag}`;
  const close = `</${tag}>`;
  const found: Array<{ start: number; bodyStart: number; bodyEnd: number; end: number }> = [];
  let from = 0;
  while (found.length < limit) {
    const start = lower.indexOf(open, from);
    if (start === -1) break;
    const afterName = start + open.length;
    if (!boundaryAfterWord(text, afterName)) {
      from = start + 1;
      continue;
    }
    const gt = text.indexOf(">", afterName);
    if (gt === -1) break;
    const bodyEnd = lower.indexOf(close, gt + 1);
    // A start that fails here leaves every later start without a "</tag>" too.
    if (bodyEnd === -1) break;
    found.push({ start, bodyStart: gt + 1, bodyEnd, end: bodyEnd + close.length });
    from = bodyEnd + close.length;
  }
  return found;
}

/**
 * The bodies captured by `text.matchAll(/<tag\b[^>]*>([\s\S]*?)<\/tag>/gi)`,
 * in order. `tag` is a lowercase tag name. With `limit` 1 this is the capture
 * of the same expression without the `g` flag.
 */
export function elementBodies(text: string, tag: string, limit = Infinity): string[] {
  return scanElements(text, asciiLower(text), tag, limit).map((m) => text.slice(m.bodyStart, m.bodyEnd));
}

/** The capture of `text.match(/<tag\b[^>]*>([\s\S]*?)<\/tag>/i)`, or null. */
export function firstElementBody(text: string, tag: string): string | null {
  return elementBodies(text, tag, 1)[0] ?? null;
}

/**
 * `text.replace(/<tag\b[\s\S]*?<\/tag>/gi, replacement)` for a lowercase tag
 * name. Unlike `elementBodies`, the opening tag needs no closing `>`.
 */
export function removeElements(text: string, tag: string, replacement = " "): string {
  assertTagName(tag);
  const lower = asciiLower(text);
  const open = `<${tag}`;
  const close = `</${tag}>`;
  let out = "";
  let pos = 0;
  let from = 0;
  for (;;) {
    const start = lower.indexOf(open, from);
    if (start === -1) break;
    const afterName = start + open.length;
    if (!boundaryAfterWord(text, afterName)) {
      from = start + 1;
      continue;
    }
    const end = lower.indexOf(close, afterName);
    if (end === -1) break;
    out += text.slice(pos, start) + replacement;
    pos = end + close.length;
    from = pos;
  }
  return out + text.slice(pos);
}

/** `text.replace(/<[^>]+>/g, replacement)` */
export function replaceTags(text: string, replacement: string): string {
  let out = "";
  let pos = 0;
  let from = 0;
  for (;;) {
    const lt = text.indexOf("<", from);
    if (lt === -1) break;
    const gt = text.indexOf(">", lt + 1);
    // No ">" after this "<" means none after any later "<" either.
    if (gt === -1) break;
    if (gt === lt + 1) {
      // "<>" is not a match: [^>]+ needs at least one character.
      from = lt + 1;
      continue;
    }
    out += text.slice(pos, lt) + replacement;
    pos = gt + 1;
    from = pos;
  }
  return out + text.slice(pos);
}

function isCssUrlStop(code: number): boolean {
  return code === 41 || code === 34 || code === 39 || isSpaceCode(code);
}

/** The index after any `\s` characters starting at `index`. */
export function skipSpaces(text: string, index: number): number {
  let i = index;
  while (i < text.length && isSpaceCode(text.charCodeAt(i))) i++;
  return i;
}

/**
 * The values of `text.matchAll(/url\(\s*(?:"([^"]+)"|'([^']+)'|([^)"'\s]+))\s*\)/gi)`
 * in order: whichever of the three groups matched, untrimmed.
 */
export function cssUrlValues(text: string): string[] {
  const lower = asciiLower(text);
  const n = text.length;
  const values: string[] = [];
  // An unquoted value that starts before this index runs into the same dead
  // end as the one that set it, so it fails without being scanned again.
  let failedRunEnd = -1;
  let from = 0;
  for (;;) {
    const p = lower.indexOf("url(", from);
    if (p === -1) break;
    const r = skipSpaces(text, p + 4);
    const c = r < n ? text.charCodeAt(r) : -1;
    let value: string | null = null;
    let end = -1;
    if (c === 34 || c === 39) {
      const q = text.indexOf(c === 34 ? '"' : "'", r + 1);
      if (q > r + 1) {
        const t = skipSpaces(text, q + 1);
        if (text.charCodeAt(t) === 41) {
          value = text.slice(r + 1, q);
          end = t + 1;
        }
      }
    } else if (c !== -1 && c !== 41 && r >= failedRunEnd) {
      let k = r;
      while (k < n && !isCssUrlStop(text.charCodeAt(k))) k++;
      const t = skipSpaces(text, k);
      if (text.charCodeAt(t) === 41) {
        value = text.slice(r, k);
        end = t + 1;
      } else {
        failedRunEnd = k;
      }
    }
    if (value === null) {
      from = p + 1;
    } else {
      values.push(value);
      from = end;
    }
  }
  return values;
}

/** First `<\/[a-z0-9]+>` (any closing tag) at or after `from`, or -1. */
export function indexOfClosingTag(text: string, from: number): number {
  for (let c = text.indexOf("</", from); c !== -1; c = text.indexOf("</", c + 1)) {
    let r = c + 2;
    while (r < text.length && isAlnumCode(text.charCodeAt(r))) r++;
    if (r > c + 2 && text.charCodeAt(r) === 62) return c;
  }
  return -1;
}

export interface ClassWordElementOptions {
  /**
   * Lowercase tag name the element starts with, matched like `<span[^>]*`
   * (no boundary after it). Null for any `<[a-z0-9]+\b`.
   */
  tag: string | null;
  /** Lowercase class words, each matched as `\bword\b`. */
  words: string[];
  /** Lowercase closing tag such as `</span>`, or null for any `<\/[a-z0-9]+>`. */
  close: string | null;
  /** All matches like the `g` flag, or only the first. */
  global: boolean;
}

export interface ElementMatch {
  start: number;
  bodyStart: number;
  bodyEnd: number;
  end: number;
}

/**
 * Matches of
 *
 *   OPEN[^>]*class\s*=\s*["'][^"']*\bWORD\b[^"']*["'][^>]*>([\s\S]*?)CLOSE
 *
 * with the `i` flag, where OPEN is `<tag` or `<[a-z0-9]+\b`, WORD one of
 * `words` and CLOSE `close` or `<\/[a-z0-9]+>`.
 *
 * How it stays linear while giving the same answer:
 * - `[^>]*` cannot pass a ">", so a start can only use a `class` between its
 *   tag name and the next ">" (its "region"). Whether a given `class` leads to
 *   a match does not depend on where the element started.
 * - Later starts in the same region see a subset of the `class` candidates of
 *   the first start, so once the first start of a region fails, the rest do too.
 * - The greedy `[^>]*` tries the last `class` of the region first; the first
 *   candidate (from the end) that works decides the match.
 * - Quoted class values never overlap, every search moves forward, and the
 *   searches for ">" and closing tags remember their last answer.
 */
export function findClassWordElements(text: string, options: ClassWordElementOptions): ElementMatch[] {
  if (options.tag !== null) assertTagName(options.tag);
  const n = text.length;
  const lower = asciiLower(text);
  const matches: ElementMatch[] = [];

  const findClose = (from: number): number =>
    options.close === null ? indexOfClosingTag(text, from) : lower.indexOf(options.close, from);
  const closeEnd = (c: number): number => {
    if (options.close !== null) return c + options.close.length;
    let r = c + 2;
    while (isAlnumCode(text.charCodeAt(r))) r++;
    return r + 1;
  };
  const nextGt = new ForwardSearch((x) => text.indexOf(">", x));
  const nextGtAfterValue = new ForwardSearch((x) => text.indexOf(">", x));
  const nextClass = new ForwardSearch((x) => lower.indexOf("class", x));
  const closeAfterRegion = new ForwardSearch(findClose);
  const closeAfterValue = new ForwardSearch(findClose);

  const hasWord = (i: number): boolean => {
    if (isWordCode(text.charCodeAt(i - 1))) return false;
    for (const word of options.words) {
      if (lower.startsWith(word, i) && boundaryAfterWord(text, i + word.length)) return true;
    }
    return false;
  };

  /** Tries the `class` candidates in [nameEnd, regionEnd), last first. */
  const matchInRegion = (nameEnd: number, regionEnd: number): Omit<ElementMatch, "start"> | null => {
    const candidates: number[] = [];
    for (let a = nextClass.at(nameEnd); a !== -1 && a < regionEnd; a = nextClass.at(a + 5)) {
      candidates.push(a);
    }
    for (let k = candidates.length - 1; k >= 0; k--) {
      // class\s*=\s*["']
      let w = candidates[k] + 5;
      while (w < regionEnd && isSpaceCode(text.charCodeAt(w))) w++;
      if (w >= regionEnd || text.charCodeAt(w) !== 61) continue;
      w++;
      while (w < regionEnd && isSpaceCode(text.charCodeAt(w))) w++;
      if (w >= regionEnd) continue;
      const quote = text.charCodeAt(w);
      if (quote !== 34 && quote !== 39) continue;

      // [^"']*\bWORD\b[^"']*["'] : the value runs to the next quote of either kind.
      let valueEnd = -1;
      let found = false;
      for (let i = w + 1; i < n; i++) {
        const c = text.charCodeAt(i);
        if (c === 34 || c === 39) {
          valueEnd = i;
          break;
        }
        if (!found && hasWord(i)) found = true;
      }
      if (valueEnd === -1 || !found) continue;

      // [^>]*> and then the lazy body up to the first closing tag.
      let gt: number;
      let close: number;
      if (valueEnd < regionEnd) {
        gt = regionEnd;
        close = closeAfterRegion.at(regionEnd + 1);
      } else {
        gt = nextGtAfterValue.at(valueEnd + 1);
        if (gt === -1) continue;
        close = closeAfterValue.at(gt + 1);
      }
      if (close === -1) continue;
      return { bodyStart: gt + 1, bodyEnd: close, end: closeEnd(close) };
    }
    return null;
  };

  const openPrefix = options.tag === null ? "<" : `<${options.tag}`;
  let triedRegionEnd = -1;
  let from = 0;
  for (;;) {
    const p = lower.indexOf(openPrefix, from);
    if (p === -1) break;
    let nameEnd = p + openPrefix.length;
    if (options.tag === null) {
      while (nameEnd < n && isAlnumCode(text.charCodeAt(nameEnd))) nameEnd++;
      if (nameEnd === p + 1 || !boundaryAfterWord(text, nameEnd)) {
        from = p + 1;
        continue;
      }
    }
    const regionEnd = nextGt.at(nameEnd);
    // No ">" after this start: none after any later start either.
    if (regionEnd === -1) break;
    if (regionEnd === triedRegionEnd) {
      from = p + 1;
      continue;
    }
    triedRegionEnd = regionEnd;
    const match = matchInRegion(nameEnd, regionEnd);
    if (!match) {
      from = p + 1;
      continue;
    }
    matches.push({ start: p, ...match });
    if (!options.global) break;
    from = match.end;
  }
  return matches;
}

/** `text` with the given non-overlapping, ordered ranges cut out. */
export function removeRanges(text: string, ranges: Array<{ start: number; end: number }>): string {
  let out = "";
  let pos = 0;
  for (const range of ranges) {
    out += text.slice(pos, range.start);
    pos = range.end;
  }
  return out + text.slice(pos);
}

function assertXmlName(name: string): void {
  if (!/^[A-Za-z][A-Za-z0-9]*$/.test(name)) throw new Error(`Unsupported XML name "${name}"`);
}

/** Start and name end of the first `<(?:[a-z0-9]+:)?name\b` (the `i` flag). */
function findXmlStart(xml: string, name: string): { start: number; nameEnd: number } | null {
  assertXmlName(name);
  // Linear: the optional prefix scans only the letters right after one "<".
  const match = new RegExp(`<(?:[a-z0-9]+:)?${name}\\b`, "i").exec(xml);
  return match ? { start: match.index, nameEnd: match.index + match[0].length } : null;
}

/**
 * The capture of
 * `xml.match(/<(?:[a-z0-9]+:)?NAME\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9]+:)?NAME>/i)`.
 */
export function xmlElementBody(xml: string, name: string): string | undefined {
  const start = findXmlStart(xml, name);
  if (!start) return undefined;
  const gt = xml.indexOf(">", start.nameEnd);
  // If the first start fails, every later one does as well: it has no ">" or
  // closing tag after it either.
  if (gt === -1) return undefined;
  const close = new RegExp(`<\\/(?:[a-z0-9]+:)?${name}>`, "gi");
  close.lastIndex = gt + 1;
  const end = close.exec(xml);
  return end ? xml.slice(gt + 1, end.index) : undefined;
}

/** The capture of `xml.match(/<(?:[a-z0-9]+:)?NAME\b([^>]*)\/?>/i)`. */
export function xmlTagAttributes(xml: string, name: string): string | undefined {
  const start = findXmlStart(xml, name);
  if (!start) return undefined;
  const gt = xml.indexOf(">", start.nameEnd);
  return gt === -1 ? undefined : xml.slice(start.nameEnd, gt);
}

/**
 * Removes C0 and C1 control characters except tab and newline. Text from deck
 * files (titles, comments, file names) can carry escape sequences that would
 * otherwise drive the terminal the CLI prints to.
 */
export function terminalSafe(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "");
}
