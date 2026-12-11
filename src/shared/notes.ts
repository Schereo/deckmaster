/**
 * Speaker notes are plain text with a little structure, so they read at a
 * glance while presenting:
 * - "- ", "* " or "• " starts a point; two more spaces (or a tab) nest it
 * - "1. " or "1) " starts a numbered point
 * - "# " starts a short cue line, such as "# Demo" or "# Transition"
 * - **bold** marks the word to stress; *word* is emphasis
 * - a blank line ends a list or paragraph
 *
 * Everything else shows as written. The text is escaped: notes never carry
 * markup into the page.
 */

const MAX_LEVEL = 3;

function escapeText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function inline(text: string): string {
  return escapeText(text)
    .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, "<strong>$1</strong>")
    .replace(/__(?=\S)(.+?)(?<=\S)__/g, "<strong>$1</strong>")
    .replace(/(^|[\s([{"'„“‘])\*(?=[^\s*])(.+?)(?<=[^\s*])\*(?=$|[\s.,;:!?)\]}"'“”’…-])/g, "$1<em>$2</em>");
}

/** Leading spaces; a tab counts as two. */
function indentOf(line: string): number {
  const lead = /^[ \t]*/.exec(line)?.[0] ?? "";
  return lead.replace(/\t/g, "  ").length;
}

const BULLET = /^[ \t]*(?:[-*•–])\s+(.*)$/;
const NUMBERED = /^[ \t]*(\d{1,3})[.)]\s+(.*)$/;
const CUE = /^#{1,3}\s+(.*)$/;

interface OpenList {
  ordered: boolean;
  /** Its last item is still open, so a deeper list nests inside it. */
  itemOpen: boolean;
}

/** Notes as HTML: lists, cues and paragraphs (see above). Empty notes give "". */
export function formatNotesHtml(text: string | null | undefined): string {
  const lines = (text ?? "").replace(/\r\n?/g, "\n").split("\n");
  let out = "";
  const lists: OpenList[] = [];
  let para: string[] = [];

  const closeItem = (list: OpenList): void => {
    if (list.itemOpen) out += "</li>";
    list.itemOpen = false;
  };
  const closeList = (): void => {
    const list = lists.pop();
    if (!list) return;
    closeItem(list);
    out += list.ordered ? "</ol>" : "</ul>";
  };
  const closeLists = (): void => {
    while (lists.length) closeList();
  };
  const flushPara = (): void => {
    if (para.length) out += `<p>${para.join("<br>")}</p>`;
    para = [];
  };

  for (const raw of lines) {
    const line = raw.replace(/\s+$/, "");
    if (!line.trim()) {
      flushPara();
      closeLists();
      continue;
    }

    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    if (bullet || numbered) {
      flushPara();
      const ordered = Boolean(numbered);
      const content = bullet ? bullet[1] : numbered![2];
      // Deeper by at most one level at a time, as written lists are meant.
      const level = Math.min(MAX_LEVEL, Math.floor(indentOf(line) / 2), lists.length);
      while (lists.length > level + 1) closeList();
      const top = lists[lists.length - 1];
      if (lists.length === level + 1 && top && top.ordered !== ordered) closeList();
      if (lists.length === level + 1) {
        closeItem(lists[lists.length - 1]);
      } else {
        const start = numbered && numbered[1] !== "1" ? ` start="${Number(numbered[1])}"` : "";
        out += ordered ? `<ol${start}>` : "<ul>";
        lists.push({ ordered, itemOpen: false });
      }
      out += `<li>${inline(content)}`;
      lists[lists.length - 1].itemOpen = true;
      continue;
    }

    const cue = CUE.exec(line.trim());
    if (cue) {
      flushPara();
      closeLists();
      out += `<h4>${inline(cue[1])}</h4>`;
      continue;
    }

    const list = lists[lists.length - 1];
    if (list?.itemOpen) {
      // A line under a point, without a marker of its own, belongs to it.
      out += `<br>${inline(line.trim())}`;
      continue;
    }
    para.push(inline(line.trim()));
  }
  flushPara();
  closeLists();
  return out;
}

/** Notes for places that show plain text (PowerPoint): without the ** marks. */
export function notesPlainText(text: string | null | undefined): string {
  return (text ?? "")
    .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, "$1")
    .replace(/__(?=\S)(.+?)(?<=\S)__/g, "$1")
    .trim();
}
