/**
 * Finds what changed between two versions of a slide's HTML, so the editor can
 * point at the elements someone else (usually an AI agent) just added or edited.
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
}

export interface SlideDiff {
  changes: RemoteChange[];
  added: number;
  changed: number;
  removed: number;
  /** So much changed that pointing at single elements would not help. */
  rewritten: boolean;
}

/** Beyond this many marked elements the slide counts as rewritten. */
const MAX_MARKS = 24;
/** Children lists longer than this are compared by position only (keeps the LCS cheap). */
const MAX_LCS_CHILDREN = 200;

function parseFragment(html: string): HTMLElement {
  // DOMParser documents are inert: no scripts run, no images load.
  const doc = new DOMParser().parseFromString("<!doctype html><html><body></body></html>", "text/html");
  doc.body.innerHTML = html;
  return doc.body;
}

const squash = (text: string): string => text.replace(/\s+/g, " ").trim();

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

/** Pairs of indexes (old, new) of a longest common subsequence of equal keys. */
function lcsPairs(a: string[], b: string[]): Array<[number, number]> {
  const n = a.length;
  const m = b.length;
  if (n === 0 || m === 0) return [];
  if (n > MAX_LCS_CHILDREN || m > MAX_LCS_CHILDREN) {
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

function diffChildren(oldParent: Element, newParent: Element, path: number[], out: SlideDiff): void {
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
    const newGap: Array<[Element, number]> = newKids.slice(ni, na).map((el, k) => [el, ni + k]);
    for (const [el, index] of newGap) {
      const matchAt = oldGap.findIndex((old) => old.tagName === el.tagName);
      const childPath = [...path, index];
      if (matchAt < 0) {
        out.changes.push({ path: childPath, kind: "added" });
        out.added++;
        continue;
      }
      const [old] = oldGap.splice(matchAt, 1);
      if (ownKey(old) !== ownKey(el)) {
        out.changes.push({ path: childPath, kind: "changed" });
        out.changed++;
      }
      diffChildren(old, el, childPath, out);
    }
    out.removed += oldGap.length;
    oi = oa + 1;
    ni = na + 1;
  }
}

export function diffSlideHtml(oldHtml: string, newHtml: string): SlideDiff {
  const out: SlideDiff = { changes: [], added: 0, changed: 0, removed: 0, rewritten: false };
  if (squash(oldHtml) === squash(newHtml)) return out;
  diffChildren(parseFragment(oldHtml), parseFragment(newHtml), [], out);

  // Added subtrees are marked once at their top. Changes nested inside an
  // edited element keep their own mark, so edited text deep inside shows.
  if (out.changes.length > MAX_MARKS) out.rewritten = true;
  return out;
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

/** One line for the editor, e.g. "2 added, 1 edited, 1 removed". */
export function describeDiff(diff: SlideDiff): string {
  if (diff.rewritten) return "rewrote the slide";
  const parts: string[] = [];
  if (diff.added) parts.push(`${diff.added} added`);
  if (diff.changed) parts.push(`${diff.changed} edited`);
  if (diff.removed) parts.push(`${diff.removed} removed`);
  return parts.length ? parts.join(", ") : "changed slide details";
}
