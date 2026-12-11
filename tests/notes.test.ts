import { describe, expect, it } from "vitest";
import { formatNotesHtml, notesPlainText } from "../src/shared/notes.js";

describe("speaker notes formatting", () => {
  it("turns marked lines into lists, nested by indent", () => {
    const html = formatNotesHtml(
      ["- Open with the **number**", "  - 42 % in two years", "  - not the method", "- Then the ask", "* Star works too"].join("\n"),
    );
    expect(html).toBe(
      "<ul><li>Open with the <strong>number</strong><ul><li>42 % in two years</li><li>not the method</li></ul></li><li>Then the ask</li><li>Star works too</li></ul>",
    );
  });

  it("numbers, cues, paragraphs and continuation lines", () => {
    const html = formatNotesHtml(
      ["# Demo", "1. Log in", "2. Show the *live* chart", "   wait for the reload", "", "Back to the slides.", "Ask for questions."].join("\n"),
    );
    expect(html).toBe(
      "<h4>Demo</h4><ol><li>Log in</li><li>Show the <em>live</em> chart<br>wait for the reload</li></ol><p>Back to the slides.<br>Ask for questions.</p>",
    );
  });

  it("starts a numbered list where it was written, and switches list kinds", () => {
    expect(formatNotesHtml("3. third\n4. fourth\n- loose")).toBe(
      '<ol start="3"><li>third</li><li>fourth</li></ol><ul><li>loose</li></ul>',
    );
  });

  it("never lets notes carry markup", () => {
    const html = formatNotesHtml('- <img src=x onerror="alert(1)"> **<b>x</b>**');
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(html).toContain("<strong>&lt;b&gt;x&lt;/b&gt;</strong>");
  });

  it("leaves arithmetic and lone stars alone", () => {
    expect(formatNotesHtml("2*3*4 and a * b")).toBe("<p>2*3*4 and a * b</p>");
    expect(formatNotesHtml("")).toBe("");
  });

  it("gives plain text for PowerPoint without the bold marks", () => {
    expect(notesPlainText("- The **number** first\n- __then__ the ask")).toBe("- The number first\n- then the ask");
  });
});
