import { describe, expect, it } from "vitest";
import { describeDiff, diffWords, emptyDiff } from "../src/client/editor/remote-changes.js";

describe("agent change display", () => {
  it("diffs headline wording word by word", () => {
    expect(diffWords("Slide files are binary, so nobody sees what changed", "Binary slide files hide what changed")).toEqual([
      { type: "del", text: "Slide " },
      { type: "ins", text: "Binary slide " },
      { type: "same", text: "files " },
      { type: "del", text: "are binary, so nobody sees " },
      { type: "ins", text: "hide " },
      { type: "same", text: "what changed" },
    ]);
    expect(diffWords("Same text", "Same text")).toEqual([{ type: "same", text: "Same text" }]);
    expect(diffWords("", "New")).toEqual([{ type: "ins", text: "New" }]);
    expect(diffWords("Old", "")).toEqual([{ type: "del", text: "Old" }]);
  });

  it("keeps whole texts when they are too long to compare", () => {
    const long = Array.from({ length: 700 }, (_, i) => `w${i}`).join(" ");
    expect(diffWords(long, "short")).toEqual([
      { type: "del", text: long },
      { type: "ins", text: "short" },
    ]);
  });

  it("names title changes in the one-line summary", () => {
    expect(describeDiff(emptyDiff(), true)).toBe("title");
    expect(describeDiff({ ...emptyDiff(), changed: 1, added: 2 }, true)).toBe("title, 2 added, 1 edited");
    expect(describeDiff(emptyDiff())).toBe("changed slide details");
  });
});
