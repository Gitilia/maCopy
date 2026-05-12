import { useEffect, useRef } from "react";
import type { ClipboardEntry } from "../types";

interface Props {
  entries: ClipboardEntry[];
  selectedIds: Set<number>;
  focusIndex: number;
  showImages: boolean;
  onSelect: (entry: ClipboardEntry) => void;
  onCtrlClick: (index: number) => void;
  onShiftClick: (index: number) => void;
  onPlainClick: (index: number) => void;
  onContextMenu: (e: React.MouseEvent, entry: ClipboardEntry) => void;
  setFocusIndex: (i: number) => void;
}

function timeAgo(dateStr: string): string {
  const seconds = Math.floor(
    (Date.now() - new Date(dateStr).getTime()) / 1000
  );
  if (seconds < 60) return "now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
  return `${Math.floor(seconds / 86400)}d`;
}

function TypeBadge({ type }: { type: string }) {
  const label = type === "image" ? "IMG" : type === "file" ? "FILE" : "TXT";
  const color =
    type === "image"
      ? "text-purple-400"
      : type === "file"
        ? "text-orange-400"
        : "text-text-secondary";
  return (
    <span className={`text-[9px] font-semibold tracking-wide ${color} uppercase`}>
      {label}
    </span>
  );
}

function EntryPreview({
  entry,
  showImages,
}: {
  entry: ClipboardEntry;
  showImages: boolean;
}) {
  if (entry.content_type === "image" && showImages) {
    return (
      <img
        src={entry.content}
        alt="Clipboard image"
        className="max-h-12 max-w-full rounded object-contain"
      />
    );
  }

  const display =
    entry.content.length > 160
      ? entry.content.slice(0, 160) + "…"
      : entry.content;

  return (
    <span className="text-[13px] leading-snug text-text-primary line-clamp-2 break-all">
      {display}
    </span>
  );
}

export default function ClipboardList({
  entries,
  selectedIds,
  focusIndex,
  showImages,
  onSelect,
  onCtrlClick,
  onShiftClick,
  onPlainClick,
  onContextMenu,
  setFocusIndex,
}: Props) {
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = listRef.current?.children[focusIndex] as HTMLElement | undefined;
    el?.scrollIntoView?.({ block: "nearest" });
  }, [focusIndex]);

  if (entries.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-text-secondary gap-1 py-12">
        <svg className="w-8 h-8 opacity-40" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
        </svg>
        <span className="text-sm">No clipboard history</span>
      </div>
    );
  }

  return (
    <div ref={listRef} className="divide-y divide-border">
      {entries.map((entry, i) => {
        const isSelected = selectedIds.has(entry.id);
        const isFocused = i === focusIndex;

        return (
          <div
            key={entry.id}
            className={`flex items-start gap-2 px-3 py-2 cursor-pointer transition-colors
              ${isSelected ? "bg-accent/10" : ""}
              ${isFocused && !isSelected ? "bg-surface-hover" : ""}
              ${!isSelected && !isFocused ? "hover:bg-surface-hover" : ""}`}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey) {
                onCtrlClick(i);
              } else if (e.shiftKey) {
                onShiftClick(i);
              } else {
                onSelect(entry);
              }
            }}
            onContextMenu={(e) => onContextMenu(e, entry)}
            onMouseEnter={() => setFocusIndex(i)}
          >
            {/* Left column: shortcut badge or type */}
            <div className="w-6 text-center shrink-0 pt-0.5">
              {i < 9 ? (
                <span className="text-[10px] font-mono text-text-secondary opacity-60">
                  ⌘{i + 1}
                </span>
              ) : (
                <TypeBadge type={entry.content_type} />
              )}
            </div>

            {/* Content */}
            <div className="flex-1 min-w-0">
              <EntryPreview entry={entry} showImages={showImages} />
            </div>

            {/* Right column: meta */}
            <div className="shrink-0 flex flex-col items-end gap-0.5 pt-0.5">
              {entry.pinned && (
                <span className="text-[9px] font-semibold text-pin tracking-wide">PIN</span>
              )}
              <span className="text-[10px] text-text-secondary tabular-nums">
                {timeAgo(entry.created_at)}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
