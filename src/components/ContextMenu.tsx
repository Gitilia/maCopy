import type { ClipboardEntry } from "../types";

interface Props {
  x: number;
  y: number;
  entry: ClipboardEntry;
  selectedCount: number;
  onCopy: () => void;
  onPin: () => void;
  onDelete: () => void;
}

export default function ContextMenu({
  x,
  y,
  entry,
  selectedCount,
  onCopy,
  onPin,
  onDelete,
}: Props) {
  const adjustedX = Math.min(x, window.innerWidth - 170);
  const adjustedY = Math.min(y, window.innerHeight - 130);
  const multi = selectedCount > 1;

  return (
    <div
      className="fixed z-50 bg-surface border border-border rounded-lg shadow-xl py-1 min-w-[160px] text-[13px]"
      style={{ left: adjustedX, top: adjustedY }}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        className="w-full text-left px-3 py-1.5 text-text-primary hover:bg-surface-hover transition-colors"
        onClick={onCopy}
      >
        {multi ? `Paste ${selectedCount} items` : "Paste"}
      </button>
      {!multi && (
        <button
          className="w-full text-left px-3 py-1.5 text-text-primary hover:bg-surface-hover transition-colors"
          onClick={onPin}
        >
          {entry.pinned ? "Unpin" : "Pin"}
        </button>
      )}
      <div className="border-t border-border my-1" />
      <button
        className="w-full text-left px-3 py-1.5 text-danger hover:bg-surface-hover transition-colors"
        onClick={onDelete}
      >
        {multi ? `Delete ${selectedCount} items` : "Delete"}
      </button>
    </div>
  );
}
