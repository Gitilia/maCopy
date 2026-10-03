import { memo, useEffect, useRef } from "react";
import type { ClipboardEntry } from "../types";
import { isDragGesture } from "../drag";

// Cheap, anchored regex — only matches when the *whole* trimmed entry is a
// color literal, so it never lights up mid-paragraph substrings.
const COLOR_RE =
  /^(#[0-9a-f]{3,4}|#[0-9a-f]{6}|#[0-9a-f]{8}|rgba?\([^)]+\)|hsla?\([^)]+\))$/i;

function detectColor(text: string): string | null {
  const t = text.trim();
  if (t.length === 0 || t.length > 32) return null;
  return COLOR_RE.test(t) ? t : null;
}

interface Props {
  entries: ClipboardEntry[];
  selectedIds: Set<number>;
  focusIndex: number;
  showImages: boolean;
  onSelect: (entry: ClipboardEntry, opts?: { plain?: boolean }) => void;
  onCtrlClick: (index: number) => void;
  onShiftClick: (index: number) => void;
  onPlainClick: (index: number) => void;
  onContextMenu: (e: React.MouseEvent, entry: ClipboardEntry) => void;
  onDragStart: (entry: ClipboardEntry) => void;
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
  if (entry.content_type === "image") {
    if (showImages && entry.content.startsWith("data:image")) {
      return (
        <img
          src={entry.content}
          alt="Clipboard image"
          className="h-12 w-16 rounded object-cover bg-surface-active"
          loading="lazy"
          draggable={false}
        />
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-[13px] leading-snug text-text-secondary">
        <span className="inline-block h-8 w-10 rounded bg-surface-active" />
        Image
      </span>
    );
  }

  const display =
    entry.content.length > 160
      ? entry.content.slice(0, 160) + "…"
      : entry.content;

  const color = entry.sensitive ? null : detectColor(entry.content);

  return (
    <span className="inline-flex items-center gap-1.5">
      {color && (
        <span
          className="inline-block h-3 w-3 rounded-full border border-border shrink-0"
          style={{ backgroundColor: color }}
          title={color}
        />
      )}
      <span
        className={`text-[13px] leading-snug line-clamp-2 break-all ${
          entry.sensitive ? "text-text-secondary font-mono tracking-wide" : "text-text-primary"
        }`}
      >
        {display || "(empty)"}
      </span>
    </span>
  );
}

interface RowProps {
  entry: ClipboardEntry;
  index: number;
  isSelected: boolean;
  isFocused: boolean;
  showImages: boolean;
  onSelect: (entry: ClipboardEntry, opts?: { plain?: boolean }) => void;
  onCtrlClick: (index: number) => void;
  onShiftClick: (index: number) => void;
  onContextMenu: (e: React.MouseEvent, entry: ClipboardEntry) => void;
  onDragStart: (entry: ClipboardEntry) => void;
  setFocusIndex: (i: number) => void;
}

const Row = memo(function Row({
  entry,
  index: i,
  isSelected,
  isFocused,
  showImages,
  onSelect,
  onCtrlClick,
  onShiftClick,
  onContextMenu,
  onDragStart,
  setFocusIndex,
}: RowProps) {
  const press = useRef<{
    x: number;
    y: number;
    plain: boolean;
    dragged: boolean;
  } | null>(null);

  return (
    <div
      className={`flex items-start gap-2 px-3 py-2 cursor-grab transition-colors
        ${isSelected ? "bg-accent/10" : ""}
        ${isFocused && !isSelected ? "bg-surface-hover" : ""}
        ${!isSelected && !isFocused ? "hover:bg-surface-hover" : ""}`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        if (e.ctrlKey && !e.metaKey) {
          e.preventDefault();
          return;
        }
        if (e.metaKey) {
          e.preventDefault();
          onCtrlClick(i);
          return;
        }
        if (e.shiftKey) {
          e.preventDefault();
          onShiftClick(i);
          return;
        }
        press.current = {
          x: e.clientX,
          y: e.clientY,
          plain: e.altKey,
          dragged: false,
        };
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={(e) => {
        const p = press.current;
        if (!p || p.dragged) return;
        if (isDragGesture(p.x, p.y, e.clientX, e.clientY)) {
          p.dragged = true;
          e.preventDefault();
          onDragStart(entry);
        }
      }}
      onPointerUp={() => {
        const p = press.current;
        press.current = null;
        if (!p || p.dragged) return;
        onSelect(entry, { plain: p.plain });
      }}
      onPointerCancel={() => {
        press.current = null;
      }}
      onClick={(e) => {
        e.preventDefault();
      }}
      onContextMenu={(e) => onContextMenu(e, entry)}
      onMouseEnter={() => setFocusIndex(i)}
    >
      {/* Left column: shortcut badge or type */}
      <div className="w-6 text-center shrink-0 pt-0.5">
        {entry.sensitive ? (
          <span className="text-[10px] text-danger opacity-80" title="Sensitive — redacted in list">
            ••
          </span>
        ) : i < 9 ? (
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
});

export default function ClipboardList({
  entries,
  selectedIds,
  focusIndex,
  showImages,
  onSelect,
  onCtrlClick,
  onShiftClick,
  onContextMenu,
  onDragStart,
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
      {entries.map((entry, i) => (
        <Row
          key={entry.id}
          entry={entry}
          index={i}
          isSelected={selectedIds.has(entry.id)}
          isFocused={i === focusIndex}
          showImages={showImages}
          onSelect={onSelect}
          onCtrlClick={onCtrlClick}
          onShiftClick={onShiftClick}
          onContextMenu={onContextMenu}
          onDragStart={onDragStart}
          setFocusIndex={setFocusIndex}
        />
      ))}
    </div>
  );
}
