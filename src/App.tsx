import { useState, useEffect, useCallback, useRef } from "react";
import SearchBar from "./components/SearchBar";
import ClipboardList from "./components/ClipboardList";
import SettingsPanel from "./components/SettingsPanel";
import ContextMenu from "./components/ContextMenu";
import type { ClipboardEntry, Settings } from "./types";
import { DISPLAY_LIMIT } from "./types";
import { applyTransform, type TransformId } from "./transforms";
import { defaultTauriBridge, type TauriBridge } from "./tauriBridge";

function entriesFingerprint(entries: ClipboardEntry[]): string {
  return entries.map((e) => `${e.id}:${e.pinned ? 1 : 0}:${e.content_hash}`).join("|");
}

export default function App({ bridge = defaultTauriBridge }: { bridge?: TauriBridge } = {}) {
  const bridgeRef = useRef(bridge);
  bridgeRef.current = bridge;
  const invoke = useCallback<TauriBridge["invoke"]>(
    (cmd, args) =>
      args === undefined
        ? bridgeRef.current.invoke(cmd)
        : bridgeRef.current.invoke(cmd, args),
    []
  );
  const listen = useCallback<TauriBridge["listen"]>(
    (event, handler) => bridgeRef.current.listen(event, handler),
    []
  );
  const getCurrentWindow = useCallback<TauriBridge["getCurrentWindow"]>(
    () => bridgeRef.current.getCurrentWindow(),
    []
  );
  const [entries, setEntries] = useState<ClipboardEntry[]>([]);
  const [query, setQuery] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [anchorIndex, setAnchorIndex] = useState(0);
  const [focusIndex, setFocusIndex] = useState(0);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    entry: ClipboardEntry;
  } | null>(null);

  const resizeTimer = useRef<ReturnType<typeof setTimeout>>();
  const searchTimer = useRef<ReturnType<typeof setTimeout>>();
  const fingerprintRef = useRef("");
  const latestIdRef = useRef<number | null>(null);
  const queryRef = useRef(query);
  queryRef.current = query;

  const loadEntries = useCallback(async (force = false) => {
    try {
      const q = queryRef.current;
      const data: ClipboardEntry[] = q.trim()
        ? await invoke("search_entries", { query: q, limit: DISPLAY_LIMIT })
        : await invoke("get_entries", { limit: DISPLAY_LIMIT });
      const fp = entriesFingerprint(data);
      const maxId = data.reduce((m, e) => Math.max(m, e.id), 0);
      if (!force && fp === fingerprintRef.current) return;
      fingerprintRef.current = fp;
      latestIdRef.current = maxId || null;
      setEntries(data);
    } catch (e) {
      console.error("Failed to load entries:", e);
      // Don't leave a stale unfiltered list when search fails (e.g. bad FTS query).
      if (queryRef.current.trim()) {
        fingerprintRef.current = "";
        setEntries([]);
      }
    }
  }, []);

  const loadSettings = useCallback(async () => {
    try {
      const s: Settings = await invoke("get_settings");
      setSettings(s);
    } catch (e) {
      console.error("Failed to load settings:", e);
    }
  }, []);

  useEffect(() => {
    loadSettings();
    loadEntries(true);
  }, [loadSettings, loadEntries]);

  // Refresh when history changes or the picker becomes visible again.
  useEffect(() => {
    const unsubs: Array<() => void> = [];

    listen("clipboard-changed", () => {
      loadEntries();
    }).then((fn) => unsubs.push(fn));

    listen("open-settings", () => setShowSettings(true)).then((fn) => unsubs.push(fn));

    const win = getCurrentWindow();
    win.onFocusChanged(({ payload: focused }) => {
      if (focused) loadEntries();
    }).then((unlisten) => unsubs.push(unlisten));

    // Cheap fallback: only ask for the latest id while focused, not full rows.
    const cheapPoll = setInterval(async () => {
      try {
        if (document.hidden) return;
        const latest: number | null = await invoke("latest_entry_id");
        if (latest != null && latest !== latestIdRef.current) {
          loadEntries();
        }
      } catch {
        /* ignore */
      }
    }, 2500);

    return () => {
      clearInterval(cheapPoll);
      unsubs.forEach((fn) => fn());
    };
  }, [loadEntries]);

  // Debounced search — typing should not hammer SQLite / IPC.
  useEffect(() => {
    clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => loadEntries(true), 120);
    return () => clearTimeout(searchTimer.current);
  }, [query, loadEntries]);

  // Persist window size on resize (debounced)
  useEffect(() => {
    const handleResize = () => {
      clearTimeout(resizeTimer.current);
      resizeTimer.current = setTimeout(async () => {
        const win = getCurrentWindow();
        const size = await win.innerSize();
        const scaleFactor = await win.scaleFactor();
        const w = Math.round(size.width / scaleFactor);
        const h = Math.round(size.height / scaleFactor);
        invoke("save_window_size", { width: w, height: h });
      }, 500);
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const resolveFullContent = useCallback(async (entry: ClipboardEntry): Promise<string> => {
    if (entry.truncated || entry.content_type === "image") {
      const full: ClipboardEntry = await invoke("get_entry", { id: entry.id });
      return full.content;
    }
    return entry.content;
  }, []);

  // Copy selected entries and paste into previous app
  const pasteEntries = useCallback(
    async (entriesToPaste: ClipboardEntry[], transform: TransformId = "none") => {
      if (entriesToPaste.length === 0) return;
      try {
        if (entriesToPaste.length === 1) {
          const entry = entriesToPaste[0];
          let content = await resolveFullContent(entry);
          let contentType = entry.content_type;
          if (contentType === "text" || transform !== "none") {
            content = applyTransform(content, transform);
            contentType = "text";
          }
          await invoke("paste_and_refocus", {
            content,
            contentType,
          });
          return;
        }
        const parts = await Promise.all(entriesToPaste.map(resolveFullContent));
        const joined = applyTransform(parts.join("\n"), transform);
        await invoke("paste_and_refocus", {
          content: joined,
          contentType: "text",
        });
      } catch (e) {
        console.error("Paste failed:", e);
      }
    },
    [resolveFullContent]
  );

  const pasteSingle = useCallback(
    (entry: ClipboardEntry, transform: TransformId = "none") =>
      pasteEntries([entry], transform),
    [pasteEntries]
  );

  // Copy-only: put on the system clipboard without auto-pasting or hiding
  // the window (Ditto/Pastebot-style "build up a paste elsewhere").
  const copyEntries = useCallback(
    async (entriesToCopy: ClipboardEntry[]) => {
      if (entriesToCopy.length === 0) return;
      try {
        if (entriesToCopy.length === 1) {
          const entry = entriesToCopy[0];
          const content = await resolveFullContent(entry);
          await invoke("copy_to_clipboard", { content, contentType: entry.content_type });
          return;
        }
        const parts = await Promise.all(entriesToCopy.map(resolveFullContent));
        await invoke("copy_to_clipboard", { content: parts.join("\n"), contentType: "text" });
      } catch (e) {
        console.error("Copy failed:", e);
      }
    },
    [resolveFullContent]
  );

  const handleDelete = useCallback(
    async (ids: number[]) => {
      for (const id of ids) {
        await invoke("delete_entry", { id });
      }
      setSelectedIds(new Set());
      fingerprintRef.current = "";
      loadEntries(true);
    },
    [loadEntries]
  );

  const handleTogglePin = useCallback(
    async (id: number) => {
      await invoke("toggle_pin", { id });
      fingerprintRef.current = "";
      loadEntries(true);
    },
    [loadEntries]
  );

  // Selection helpers
  const selectOnly = useCallback((index: number, list: ClipboardEntry[]) => {
    const e = list[index];
    if (e) {
      setSelectedIds(new Set([e.id]));
      setAnchorIndex(index);
      setFocusIndex(index);
    }
  }, []);

  const selectRange = useCallback(
    (from: number, to: number, list: ClipboardEntry[]) => {
      const lo = Math.min(from, to);
      const hi = Math.max(from, to);
      const ids = new Set<number>();
      for (let i = lo; i <= hi; i++) {
        if (list[i]) ids.add(list[i].id);
      }
      setSelectedIds(ids);
      setFocusIndex(to);
    },
    []
  );

  const toggleSelect = useCallback(
    (index: number, list: ClipboardEntry[]) => {
      const e = list[index];
      if (!e) return;
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (next.has(e.id)) next.delete(e.id);
        else next.add(e.id);
        return next;
      });
      setAnchorIndex(index);
      setFocusIndex(index);
    },
    []
  );

  // Keyboard navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Cmd+1-9 quick paste
      if (e.metaKey && !e.shiftKey && e.key >= "1" && e.key <= "9") {
        e.preventDefault();
        const idx = parseInt(e.key) - 1;
        if (idx < entries.length) pasteSingle(entries[idx]);
        return;
      }

      // Cmd+A select all
      if (e.metaKey && e.key === "a" && document.activeElement?.tagName !== "INPUT") {
        e.preventDefault();
        setSelectedIds(new Set(entries.map((en) => en.id)));
        return;
      }

      if (e.key === "ArrowDown") {
        e.preventDefault();
        const next = Math.min(focusIndex + 1, entries.length - 1);
        if (e.shiftKey) {
          selectRange(anchorIndex, next, entries);
        } else {
          selectOnly(next, entries);
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const next = Math.max(focusIndex - 1, 0);
        if (e.shiftKey) {
          selectRange(anchorIndex, next, entries);
        } else {
          selectOnly(next, entries);
        }
      } else if (e.key === "Enter") {
        e.preventDefault();
        const selected = entries.filter((en) => selectedIds.has(en.id));
        if (selected.length > 0) pasteEntries(selected);
        else if (entries[focusIndex]) pasteSingle(entries[focusIndex]);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (document.activeElement?.tagName !== "INPUT") {
          e.preventDefault();
          const ids = Array.from(selectedIds);
          if (ids.length > 0) handleDelete(ids);
        }
      } else if (e.key === "Escape") {
        if (showSettings) {
          setShowSettings(false);
        } else if (selectedIds.size > 1) {
          selectOnly(focusIndex, entries);
        } else {
          getCurrentWindow().hide();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    entries, focusIndex, anchorIndex, selectedIds, showSettings,
    pasteSingle, pasteEntries, handleDelete, selectOnly, selectRange,
  ]);

  // Close the menu on outside pointerdown. Defer listener attachment so the
  // opening gesture (esp. macOS Control+click, which also fires a click) does
  // not immediately dismiss the menu before Pin/Delete can be used.
  useEffect(() => {
    if (!contextMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target;
      if (t instanceof Element && t.closest("[data-context-menu]")) return;
      setContextMenu(null);
    };
    const timer = window.setTimeout(() => {
      document.addEventListener("pointerdown", onPointerDown, true);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [contextMenu]);

  const selectedCount = selectedIds.size;

  return (
    <div className="flex flex-col h-screen w-screen bg-surface overflow-hidden">
      <div className="titlebar-spacer shrink-0" data-tauri-drag-region />

      {showSettings && settings ? (
        <SettingsPanel
          settings={settings}
          bridge={bridge}
          onClose={() => setShowSettings(false)}
          onUpdate={(s) => {
            setSettings(s);
            loadSettings();
          }}
        />
      ) : (
        <>
          <div className="shrink-0 px-2 pb-0">
            <SearchBar
              value={query}
              onChange={(v) => {
                setQuery(v);
                setFocusIndex(0);
                setAnchorIndex(0);
                setSelectedIds(new Set());
              }}
              onOpenSettings={() => setShowSettings(true)}
            />
          </div>

          <div className="flex-1 overflow-y-auto min-h-0">
            <ClipboardList
              entries={entries}
              selectedIds={selectedIds}
              focusIndex={focusIndex}
              showImages={settings?.show_images ?? true}
              onSelect={(entry, opts) =>
                pasteSingle(entry, opts?.plain ? "plain" : "none")
              }
              onCtrlClick={(index) => toggleSelect(index, entries)}
              onShiftClick={(index) => selectRange(anchorIndex, index, entries)}
              onPlainClick={(index) => selectOnly(index, entries)}
              onContextMenu={(e, entry) => {
                e.preventDefault();
                if (!selectedIds.has(entry.id)) {
                  const idx = entries.findIndex((x) => x.id === entry.id);
                  selectOnly(idx, entries);
                }
                setContextMenu({ x: e.clientX, y: e.clientY, entry });
              }}
              onDragStart={(entry) => {
                invoke("start_item_drag", { id: entry.id }).catch((err) => {
                  console.error("Drag failed:", err);
                });
              }}
              setFocusIndex={setFocusIndex}
            />
          </div>

          <div className="shrink-0 px-3 py-1.5 border-t border-border text-[11px] text-text-secondary flex justify-between items-center">
            <span>
              {selectedCount > 1
                ? `${selectedCount} selected`
                : "⌘1-9 paste · drag to drop"}
            </span>
            <span>{entries.length} items</span>
          </div>
        </>
      )}

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          entry={contextMenu.entry}
          selectedCount={selectedCount}
          onPaste={(transform) => {
            const selected = entries.filter((e) => selectedIds.has(e.id));
            pasteEntries(
              selected.length > 0 ? selected : [contextMenu.entry],
              transform ?? "none"
            );
            setContextMenu(null);
          }}
          onCopyOnly={() => {
            const selected = entries.filter((e) => selectedIds.has(e.id));
            copyEntries(selected.length > 0 ? selected : [contextMenu.entry]);
            setContextMenu(null);
          }}
          onPin={() => {
            handleTogglePin(contextMenu.entry.id);
            setContextMenu(null);
          }}
          onDelete={() => {
            const ids = selectedIds.size > 0 ? Array.from(selectedIds) : [contextMenu.entry.id];
            handleDelete(ids);
            setContextMenu(null);
          }}
        />
      )}
    </div>
  );
}
