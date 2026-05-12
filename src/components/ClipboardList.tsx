import { useEffect, useRef } from "react";
import type { ClipboardEntry } from "../types";

interface Props {
  entries: ClipboardEntry[];
  selectedIndex: number;
  showImages: boolean;
  onSelect: (entry: ClipboardEntry) => void;
  onContextMenu: (e: React.MouseEvent, entry: ClipboardEntry) => void;
  setSelectedIndex: (i: number) => void;
}

function timeAgo(dateStr: string): string {
  const seconds = Math.floor(
    (Date.now() - new Date(dateStr).getTime()) / 1000
  );
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

function EntryIcon({ type }: { type: string }) {
  if (type === "image") {
    return (
      <svg className="w-4 h-4 text-text-secondary shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
      </svg>
    );
  }
  if (type === "file") {
    return (
      <svg className="w-4 h-4 text-text-secondary shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
      </svg>
    );
  }
  return (
    <svg className="w-4 h-4 text-text-secondary shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
    </svg>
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
        className="max-h-16 max-w-full rounded object-contain mt-1"
      />
    );
  }

  const display =
    entry.content.length > 200
      ? entry.content.slice(0, 200) + "…"
      : entry.content;

  return (
    <span className="text-sm text-text-primary line-clamp-2 break-all">
      {display}
    </span>
  );
}

export default function ClipboardList({
  entries,
  selectedIndex,
  showImages,
  onSelect,
  onContextMenu,
  setSelectedIndex,
}: Props) {
  const listRef = useRef<HTMLDivElement>(null);

  // Scroll selected entry into view
  useEffect(() => {
    const el = listRef.current?.children[selectedIndex] as HTMLElement | undefined;
    el?.scrollIntoView?.({ block: "nearest" });
  }, [selectedIndex]);

  if (entries.length === 0) {
    return (
      <div className="flex items-center justify-center h-full text-text-secondary text-sm">
        No clipboard history yet
      </div>
    );
  }

  return (
    <div ref={listRef} className="py-1">
      {entries.map((entry, i) => (
        <div
          key={entry.id}
          className={`group flex items-start gap-2.5 px-3 py-2 cursor-pointer transition-colors
            ${i === selectedIndex ? "bg-surface-active" : "hover:bg-surface-hover"}`}
          onClick={() => onSelect(entry)}
          onContextMenu={(e) => onContextMenu(e, entry)}
          onMouseEnter={() => setSelectedIndex(i)}
        >
          {/* Number badge for first 9 items */}
          <div className="w-5 text-center shrink-0 mt-0.5">
            {i < 9 ? (
              <span className="text-[10px] font-medium text-text-secondary bg-surface-hover rounded px-1 py-0.5">
                ⌘{i + 1}
              </span>
            ) : (
              <EntryIcon type={entry.content_type} />
            )}
          </div>

          <div className="flex-1 min-w-0">
            <EntryPreview entry={entry} showImages={showImages} />
          </div>

          <div className="shrink-0 flex items-center gap-1.5 mt-0.5">
            {entry.pinned && (
              <svg className="w-3.5 h-3.5 text-pin" fill="currentColor" viewBox="0 0 20 20">
                <path d="M9.828.722a.5.5 0 01.354.146l4.95 4.95a.5.5 0 01-.707.707l-.71-.71-2.828 2.828.707 5.657a.5.5 0 01-.854.39L7.5 11.45l-3.24 3.24a.5.5 0 01-.707-.707l3.24-3.24L3.56 7.5a.5.5 0 01.39-.854l5.657.707 2.828-2.828-.71-.71a.5.5 0 01.103-.611z" />
              </svg>
            )}
            <span className="text-[10px] text-text-secondary whitespace-nowrap">
              {timeAgo(entry.created_at)}
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}
