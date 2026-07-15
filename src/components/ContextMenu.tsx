import type { ClipboardEntry } from "../types";
import { TRANSFORMS, type TransformId } from "../transforms";

interface Props {
  x: number;
  y: number;
  entry: ClipboardEntry;
  selectedCount: number;
  onPaste: (transform?: TransformId) => void;
  onCopyOnly: () => void;
  onPin: () => void;
  onDelete: () => void;
}

export default function ContextMenu({
  x,
  y,
  entry,
  selectedCount,
  onPaste,
  onCopyOnly,
  onPin,
  onDelete,
}: Props) {
  const adjustedX = Math.min(x, window.innerWidth - 200);
  const adjustedY = Math.min(y, window.innerHeight - 280);
  const multi = selectedCount > 1;

  // Fire actions on mousedown (same race as list paste) so blur/hide cannot
  // cancel the click before onClick runs.
  const act =
    (fn: () => void) =>
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      fn();
    };

  return (
    <div
      data-context-menu
      className="fixed z-50 bg-surface border border-border rounded-lg shadow-xl py-1 min-w-[180px] text-[13px] max-h-[70vh] overflow-y-auto"
      style={{ left: adjustedX, top: adjustedY }}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <button
        type="button"
        className="w-full text-left px-3 py-1.5 text-text-primary hover:bg-surface-hover transition-colors"
        onMouseDown={act(() => onPaste("none"))}
      >
        {multi ? `Paste ${selectedCount} items` : "Paste"}
      </button>
      <button
        type="button"
        className="w-full text-left px-3 py-1.5 text-text-primary hover:bg-surface-hover transition-colors"
        onMouseDown={act(() => onPaste("plain"))}
      >
        Paste plain
        <span className="float-right text-[10px] text-text-secondary ml-2">⌥ click</span>
      </button>
      <button
        type="button"
        className="w-full text-left px-3 py-1.5 text-text-primary hover:bg-surface-hover transition-colors"
        onMouseDown={act(onCopyOnly)}
      >
        {multi ? `Copy ${selectedCount} items` : "Copy"}
        <span className="float-right text-[10px] text-text-secondary ml-2">no auto-paste</span>
      </button>

      {!multi && (
        <>
          <div className="border-t border-border my-1" />
          <div className="px-3 pt-1 pb-0.5 text-[10px] uppercase tracking-wide text-text-secondary">
            Transform
          </div>
          {TRANSFORMS.filter((t) => t.id !== "none" && t.id !== "plain").map((t) => (
            <button
              type="button"
              key={t.id}
              className="w-full text-left px-3 py-1.5 text-text-primary hover:bg-surface-hover transition-colors"
              onMouseDown={act(() => onPaste(t.id))}
            >
              {t.label}
            </button>
          ))}
          <div className="border-t border-border my-1" />
          <button
            type="button"
            className="w-full text-left px-3 py-1.5 text-text-primary hover:bg-surface-hover transition-colors"
            onMouseDown={act(onPin)}
          >
            {entry.pinned ? "Unpin" : "Pin"}
          </button>
        </>
      )}
      <div className="border-t border-border my-1" />
      <button
        type="button"
        className="w-full text-left px-3 py-1.5 text-danger hover:bg-surface-hover transition-colors"
        onMouseDown={act(onDelete)}
      >
        {multi ? `Delete ${selectedCount} items` : "Delete"}
      </button>
    </div>
  );
}
