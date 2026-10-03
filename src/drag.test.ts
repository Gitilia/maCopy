import { describe, expect, it } from "vitest";
import { DRAG_THRESHOLD_PX, isDragGesture } from "./drag";

describe("isDragGesture", () => {
  it("treats no movement as a click", () => {
    expect(isDragGesture(10, 10, 10, 10)).toBe(false);
  });

  it("treats a small wobble as a click", () => {
    expect(isDragGesture(0, 0, 3, 4)).toBe(false);
  });

  it("treats movement at the threshold as a drag", () => {
    expect(isDragGesture(0, 0, DRAG_THRESHOLD_PX, 0)).toBe(true);
  });

  it("treats a long move as a drag", () => {
    expect(isDragGesture(100, 100, 100, 140)).toBe(true);
  });
});
