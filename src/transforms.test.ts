import { describe, it, expect } from "vitest";
import { applyTransform, toPlainText } from "./transforms";

describe("transforms", () => {
  it("strips html for plain paste", () => {
    expect(toPlainText("<b>Hi</b>&nbsp;there")).toBe("Hi there");
  });

  it("pretty-prints json", () => {
    expect(applyTransform('{"a":1}', "json")).toContain('\n  "a": 1');
  });

  it("collapses whitespace", () => {
    expect(applyTransform("a   b\n\n\nc", "collapse")).toBe("a b\n\nc");
  });

  it("single line", () => {
    expect(applyTransform("a\nb\tc", "oneline")).toBe("a b c");
  });
});
