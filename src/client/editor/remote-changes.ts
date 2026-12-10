/**
 * Finds what changed between two versions of a slide's HTML, so the editor can
 * point at the elements someone else (usually an AI agent) just added or edited,
 * and say what their text was before.
 *
 * Elements are addressed by their path of element-child indexes below the
 * slide root. The slide's own HTML comes first inside the rendered slide
 * (chrome is appended after it), so the same path finds the element on the
 * canvas.
 */

export type RemoteChangeKind = "added" | "changed";

export interface RemoteChange {
  path: number[];
  kind: RemoteChangeKind;
  /** Lower-case tag, e.g. "h2". */
  tag: string;
  /** Text before the change; set for edits whose text changed. */
  before?: string;
  /** Text after the change; set for added elements and for text edits. */
  after?: string;
}

export interface SlideDiff {
  changes: RemoteChange[];
  added: number;
  changed: number;
  removed: number;
  /** Text of removed elements (those that had any). */
  removedTexts: string[];
  /** So much changed that pointing at single elements would not help. */
  rewritten: boolean;
}

/** Beyond this many marked elements the slide counts as rewritten. */
const MAX_MARKS = 24;
/** Children lists longer than this are compared by position only (keeps the LCS cheap). */
const MAX_LCS_CHILDREN = 200;
/** Texts are cut to this length for display. */
const MAX_TEXT = 400;

/**
 * Inline elements: an edit inside one is shown on the block around it, so a
 * changed word in `<h2>… <em>word</em></h2>` shows the whole heading before and after.
 */
const INLINE_TAGS = new Set([
  "a", "abbr", "b", "bdi", "bdo", "br", "cite", "code", "data", "dfn", "em", "i", "kbd", "mark",
  "q", "s", "samp", "small", "span", "strong", "sub", "sup", "time", "u", "var", "wbr",
]);

export function emptyDiff(): SlideDiff {
  return { changes: [], added: 0, changed: 0, removed: 0, removedTexts: [], rewritten: false };
}

function parseFragment(html: string): HTMLElement {
  // DOMParser documents are inert: no scripts run, no images load.
  const doc = new DOMParser().parseFromString("<!doctype html><html><body></body></html>", "text/html");
  doc.body.innerHTML = html;
  return doc.body;
}

const squash = (text: string): string => text.replace(/\s+/g, " ").trim();

function textOf(el: Element): string {
  const text = squash(el.textContent ?? "");
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text;
}

function fullKey(el: Element): string {
  return squash(el.outerHTML);
}

/** The element itself, without its child elements: tag, attributes and its own text. */
function ownKey(el: Element): string {
  const attrs = Array.from(el.attributes)
    .map((a) => `${a.name}=${a.value}`)
    .sort()
    .join("\u0001");
  // Child elements leave a space, so an added or removed child does not count
  // as an edit of its parent (the child gets its own mark).
  let text = "";
  el.childNodes.forEach((node) => {
    text += node.nodeType === 3 ? node.textContent ?? "" : " ";
  });
  return `${el.tagName}\u0003${attrs}\u0003${squash(text)}`;
}

/** Pairs of indexes (a, b) of a longest common subsequence of equal items. */
function lcsPairs<T>(a: T[], b: T[], limit = MAX_LCS_CHILDREN): Array<[number, number]> {
  const n = a.length;
  const m = b.length;
  if (n === 0 || m === 0) return [];
  if (n > limit || m > limit) {
    const pairs: Array<[number, number]> = [];
    for (let i = 0; i < Math.min(n, m); i++) if (a[i] === b[i]) pairs.push([i, i]);
    return pairs;
  }
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const pairs: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      pairs.push([i, j]);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i++;
    } else {
      j++;
    }
  }
  return pairs;
}

interface Walk {
  out: SlideDiff;
  /** New element → its old counterpart, for every element both versions share. */
  pairs: Map<Element, Element>;
  paths: Map<Element, number[]>;
  /** Edited elements (new side), before they are lifted to their block. */
  edited: Element[];
}

function diffChildren(oldParent: Element, newParent: Element, path: number[], walk: Walk): void {
  const oldKids = Array.from(oldParent.children);
  const newKids = Array.from(newParent.children);
  const pairs = lcsPairs(oldKids.map(fullKey), newKids.map(fullKey));

  // Walk the gaps between unchanged children. Inside a gap, old and new
  // children of the same tag are taken as the same element, edited.
  let oi = 0;
  let ni = 0;
  const anchors: Array<[number, number]> = [...pairs, [oldKids.length, newKids.length]];
  for (const [oa, na] of anchors) {
    const oldGap = oldKids.slice(oi, oa);
    for (let index = ni; index < na; index++) {
      const el = newKids[index];
      const childPath = [...path, index];
      walk.paths.set(el, childPath);
      const matchAt = oldGap.findIndex((old) => old.tagName === el.tagName);
      if (matchAt < 0) {
        const text = textOf(el);
        walk.out.changes.push({
          path: childPath,
          kind: "added",
          tag: el.tagName.toLowerCase(),
          ...(text ? { after: text } : {}),
        });
        walk.out.added++;
        continue;
      }
      const [old] = oldGap.splice(matchAt, 1);
      walk.pairs.set(el, old);
      if (ownKey(old) !== ownKey(el)) walk.edited.push(el);
      diffChildren(old, el, childPath, walk);
    }
    for (const old of oldGap) {
      walk.out.removed++;
      const text = textOf(old);
      if (text) walk.out.removedTexts.push(text);
    }
    if (oa < oldKids.length) {
      walk.pairs.set(newKids[na], oldKids[oa]);
      walk.paths.set(newKids[na], [...path, na]);
    }
    oi = oa + 1;
    ni = na + 1;
  }
}

export function diffSlideHtml(oldHtml: string, newHtml: string): SlideDiff {
  const out = emptyDiff();
  if (squash(oldHtml) === squash(newHtml)) return out;
  const walk: Walk = { out, pairs: new Map(), paths: new Map(), edited: [] };
  diffChildren(parseFragment(oldHtml), parseFragment(newHtml), [], walk);

  // Edits inside inline elements are shown on their block, once per block.
  const blocks = new Set<Element>();
  for (const el of walk.edited) {
    let block: Element = el;
    while (INLINE_TAGS.has(block.tagName.toLowerCase()) && block.parentElement && walk.pairs.has(block.parentElement)) {
      block = block.parentElement;
    }
    blocks.add(block);
  }
  // A block inside another marked block needs no mark of its own: its text is
  // part of the outer one's before/after.
  const nested = (el: Element): boolean => {
    for (let up = el.parentElement; up; up = up.parentElement) if (blocks.has(up)) return true;
    return false;
  };
  for (const block of blocks) {
    if (nested(block)) continue;
    const old = walk.pairs.get(block);
    const path = walk.paths.get(block);
    if (!old || !path) continue;
    const before = textOf(old);
    const after = textOf(block);
    out.changes.push({
      path,
      kind: "changed",
      tag: block.tagName.toLowerCase(),
      ...(before !== after ? { before, after } : {}),
    });
    out.changed++;
  }
  out.changes.sort((a, b) => comparePaths(a.path, b.path));

  if (out.changes.length > MAX_MARKS) out.rewritten = true;
  return out;
}

function comparePaths(a: number[], b: number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return a.length - b.length;
}

/** The element at `path` below `root`, or null when the structure differs. */
export function elementAtPath(root: Element, path: number[]): Element | null {
  let el: Element | null = root;
  for (const index of path) {
    el = el?.children[index] ?? null;
    if (!el) return null;
  }
  return el;
}

/** One line for the editor, e.g. "title, 2 added, 1 edited, 1 removed". */
export function describeDiff(diff: SlideDiff, titleChanged = false): string {
  const parts: string[] = [];
  if (titleChanged) parts.push("title");
  if (diff.rewritten) {
    parts.push("rewrote the slide");
  } else {
    if (diff.added) parts.push(`${diff.added} added`);
    if (diff.changed) parts.push(`${diff.changed} edited`);
    if (diff.removed) parts.push(`${diff.removed} removed`);
  }
  return parts.length ? parts.join(", ") : "changed slide details";
}

export interface TextDiffPart {
  type: "same" | "del" | "ins";
  text: string;
}

/** Above this many words per side, a text diff shows old and new whole. */
const MAX_DIFF_WORDS = 600;

/** Word-level difference of two texts, for showing an edit as struck/added words. */
export function diffWords(before: string, after: string): TextDiffPart[] {
  // Each word keeps the whitespace after it, so spaces never match on their own.
  const words = (text: string): string[] => text.match(/\s+|\S+\s*/g) ?? [];
  const a = words(before);
  const b = words(after);
  const parts: TextDiffPart[] = [];
  const push = (type: TextDiffPart["type"], text: string): void => {
    const last = parts[parts.length - 1];
    if (last && last.type === type) last.text += text;
    else parts.push({ type, text });
  };
  if (a.length > MAX_DIFF_WORDS || b.length > MAX_DIFF_WORDS) {
    if (before) push("del", before);
    if (after) push("ins", after);
    return parts;
  }
  const key = (w: string): string => w.trim();
  const pairs = lcsPairs(a.map(key), b.map(key), MAX_DIFF_WORDS);
  let i = 0;
  let j = 0;
  for (const [pi, pj] of [...pairs, [a.length, b.length] as [number, number]]) {
    while (i < pi) push("del", a[i++]);
    while (j < pj) push("ins", b[j++]);
    if (pi < a.length) {
      // The new text's spacing wins.
      push("same", b[pj]);
      i = pi + 1;
      j = pj + 1;
    }
  }
  return parts;
}
