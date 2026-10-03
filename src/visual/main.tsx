import { useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import ClipboardList from "../components/ClipboardList";
import ContextMenu from "../components/ContextMenu";
import SearchBar from "../components/SearchBar";
import type { ClipboardEntry } from "../types";
import { applyTransform, type TransformId } from "../transforms";
import "../index.css";

const DEMO: ClipboardEntry[] = [
  {
    id: 1,
    content: "••••••••  (password)",
    content_type: "text",
    created_at: new Date().toISOString(),
    pinned: true,
    content_hash: "a",
    truncated: true,
    sensitive: true,
  },
  {
    id: 2,
    content: "•••• •••• •••• 1111  (card)",
    content_type: "text",
    created_at: new Date(Date.now() - 60_000).toISOString(),
    pinned: false,
    content_hash: "b",
    truncated: true,
    sensitive: true,
  },
  {
    id: 3,
    content: "Meeting notes — ship maCopy v0.1",
    content_type: "text",
    created_at: new Date(Date.now() - 3_600_000).toISOString(),
    pinned: false,
    content_hash: "c",
    truncated: false,
    sensitive: false,
  },
  {
    id: 4,
    content: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI5NiIgaGVpZ2h0PSI2NCI+PHJlY3Qgd2lkdGg9Ijk2IiBoZWlnaHQ9IjY0IiBmaWxsPSIjNjM2NmYxIi8+PHRleHQgeD0iNDgiIHk9IjM4IiBmb250LXNpemU9IjEyIiBmaWxsPSJ3aGl0ZSIgdGV4dC1hbmNob3I9Im1pZGRsZSI+dGh1bWI8L3RleHQ+PC9zdmc+",
    content_type: "image",
    created_at: new Date(Date.now() - 7200_000).toISOString(),
    pinned: false,
    content_hash: "d",
    truncated: true,
    sensitive: false,
  },
];

function VisualApp() {
  const [query, setQuery] = useState("");
  const [focusIndex, setFocusIndex] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set([1]));
  const [banner, setBanner] = useState("Ready — watch the headed walkthrough");
  const [menu, setMenu] = useState<{ x: number; y: number; entry: ClipboardEntry } | null>(
    null
  );
  const [lastPaste, setLastPaste] = useState("");

  const entries = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return DEMO;
    return DEMO.filter((e) => e.content.toLowerCase().includes(q));
  }, [query]);

  const paste = (entry: ClipboardEntry, transform: TransformId = "none") => {
    // Simulate paste of *stored* secret (not the redacted preview)
    const full =
      entry.id === 1
        ? "Tr0ub4dor&3xY!"
        : entry.id === 2
          ? "4111111111111111"
          : entry.content;
    const out = applyTransform(full, transform);
    setLastPaste(out);
    setBanner(`Paste (${transform}): ${out.slice(0, 48)}${out.length > 48 ? "…" : ""}`);
    setMenu(null);
  };

  return (
    <div className="flex flex-col h-screen w-screen bg-surface overflow-hidden">
      <div className="shrink-0 px-3 py-2 border-b border-border flex items-center justify-between gap-2">
        <div>
          <div className="text-[11px] uppercase tracking-wide text-text-secondary">
            Visual test page
          </div>
          <div className="text-[13px] text-text-primary" data-testid="banner">
            {banner}
          </div>
        </div>
        <button
          data-testid="open-menu"
          className="text-[12px] px-2 py-1 rounded bg-accent text-white"
          onClick={() => setMenu({ x: 220, y: 160, entry: entries[0] ?? DEMO[0] })}
        >
          Open context menu
        </button>
      </div>

      <div className="shrink-0 px-2 py-2">
        <SearchBar value={query} onChange={setQuery} />
      </div>

      <div className="flex-1 overflow-y-auto min-h-0" data-testid="list">
        <ClipboardList
          entries={entries}
          selectedIds={selectedIds}
          focusIndex={focusIndex}
          showImages
          onSelect={(entry, opts) => paste(entry, opts?.plain ? "plain" : "none")}
          onCtrlClick={(i) => {
            const e = entries[i];
            if (!e) return;
            setSelectedIds((prev) => {
              const next = new Set(prev);
              if (next.has(e.id)) next.delete(e.id);
              else next.add(e.id);
              return next;
            });
            setBanner(`Toggled select #${e.id}`);
          }}
          onShiftClick={(i) => {
            setFocusIndex(i);
            setBanner(`Range focus → ${i}`);
          }}
          onPlainClick={(i) => setFocusIndex(i)}
          onContextMenu={(e, entry) => {
            e.preventDefault();
            setMenu({ x: e.clientX, y: e.clientY, entry });
          }}
          onDragStart={(entry) => setBanner(`Drag ${entry.content_type} #${entry.id}`)}
          setFocusIndex={setFocusIndex}
        />
      </div>

      <div className="shrink-0 px-3 py-2 border-t border-border text-[11px] text-text-secondary flex justify-between">
        <span>⌥ click = plain · right-click = transforms</span>
        <span data-testid="last-paste">{lastPaste ? `last: ${lastPaste}` : `${entries.length} items`}</span>
      </div>

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          entry={menu.entry}
          selectedCount={selectedIds.size}
          onPaste={(t) => paste(menu.entry, t ?? "none")}
          onCopyOnly={() => setBanner("Copied to clipboard (demo)")}
          onPin={() => setBanner("Pin toggled (demo)")}
          onDelete={() => {
            setBanner("Delete (demo — not persisted)");
            setMenu(null);
          }}
        />
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<VisualApp />);
