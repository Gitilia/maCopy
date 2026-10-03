export const DRAG_THRESHOLD_PX = 8;

/** True once the pointer has moved far enough that this is a drag, not a click. */
export function isDragGesture(
  startX: number,
  startY: number,
  x: number,
  y: number,
  threshold = DRAG_THRESHOLD_PX
): boolean {
  const dx = x - startX;
  const dy = y - startY;
  return dx * dx + dy * dy >= threshold * threshold;
}
