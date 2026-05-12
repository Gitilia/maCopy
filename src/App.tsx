import { useState, useEffect, useCallback, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { getCurrentWindow } from "@tauri-apps/api/window";
import SearchBar from "./components/SearchBar";
import ClipboardList from "./components/ClipboardList";
import SettingsPanel from "./components/SettingsPanel";
import ContextMenu from "./components/ContextMenu";
import type { ClipboardEntry, Settings } from "./types";

export default function App() {
  const [entries, setEntries] = useState<ClipboardEntry[]>([]);
  const [query, setQuery] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    entry: ClipboardEntry;
  } | null>(null);

  const pollRef = useRef<ReturnType<typeof setInterval>>();

  const loadEntries = useCallback(async () => {
    try {
      const data: ClipboardEntry[] = query.trim()
        ? await invoke("search_entries", { query, limit: settings?.max_history ?? 500 })
        : await invoke("get_entries", { limit: settings?.max_history ?? 500 });
      setEntries(data);
    } catch (e) {
      console.error("Failed to load entries:", e);
    }
  }, [query, settings?.max_history]);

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
  }, [loadSettings]);

  // Poll for new entries while window is visible
  useEffect(() => {
    loadEntries();
    pollRef.current = setInterval(loadEntries, 1000);
    return () => clearInterval(pollRef.current);
  }, [loadEntries]);

  // Listen for the tray "Settings…" menu click
  useEffect(() => {
    const unlisten = listen("open-settings", () => setShowSettings(true));
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  const copyAndClose = useCallback(async (entry: ClipboardEntry) => {
    try {
      if (entry.content_type === "image") {
        // For images stored as data URIs, copy the raw base64 URI text
        await writeText(entry.content);
      } else {
        await writeText(entry.content);
      }
      await getCurrentWindow().hide();
    } catch (e) {
      console.error("Copy failed:", e);
    }
  }, []);

  const handleDelete = useCallback(
    async (id: number) => {
      await invoke("delete_entry", { id });
      loadEntries();
    },
    [loadEntries]
  );

  const handleTogglePin = useCallback(
    async (id: number) => {
      await invoke("toggle_pin", { id });
      loadEntries();
    },
    [loadEntries]
  );

  // Keyboard navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Cmd+1 through Cmd+9 for quick paste
      if (e.metaKey && e.key >= "1" && e.key <= "9") {
        e.preventDefault();
        const idx = parseInt(e.key) - 1;
        if (idx < entries.length) {
          copyAndClose(entries[idx]);
        }
        return;
      }

      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((i) => Math.min(i + 1, entries.length - 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((i) => Math.max(i - 1, 0));
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (entries[selectedIndex]) copyAndClose(entries[selectedIndex]);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        // Only handle Delete/Backspace when search is not focused
        if (document.activeElement?.tagName !== "INPUT") {
          e.preventDefault();
          if (entries[selectedIndex]) handleDelete(entries[selectedIndex].id);
        }
      } else if (e.key === "Escape") {
        if (showSettings) {
          setShowSettings(false);
        } else {
          getCurrentWindow().hide();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [entries, selectedIndex, copyAndClose, handleDelete, showSettings]);

  // Close context menu on any click
  useEffect(() => {
    const close = () => setContextMenu(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, []);

  return (
    <div className="flex flex-col h-screen w-screen bg-surface rounded-xl border border-border overflow-hidden shadow-2xl">
      {showSettings && settings ? (
        <SettingsPanel
          settings={settings}
          onClose={() => setShowSettings(false)}
          onUpdate={(s) => {
            setSettings(s);
            loadSettings();
          }}
        />
      ) : (
        <>
          {/* Drag handle + search */}
          <div className="shrink-0 pt-2 px-3" data-tauri-drag-region>
            <SearchBar
              value={query}
              onChange={(v) => {
                setQuery(v);
                setSelectedIndex(0);
              }}
            />
          </div>

          {/* Entry list */}
          <div className="flex-1 overflow-y-auto min-h-0">
            <ClipboardList
              entries={entries}
              selectedIndex={selectedIndex}
              showImages={settings?.show_images ?? true}
              onSelect={copyAndClose}
              onContextMenu={(e, entry) => {
                e.preventDefault();
                setContextMenu({ x: e.clientX, y: e.clientY, entry });
              }}
              setSelectedIndex={setSelectedIndex}
            />
          </div>

          {/* Hint bar */}
          <div className="shrink-0 px-3 py-1.5 border-t border-border text-[11px] text-text-secondary flex justify-between">
            <span>⌘1-9 quick paste</span>
            <span>{entries.length} items</span>
          </div>
        </>
      )}

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          entry={contextMenu.entry}
          onCopy={() => copyAndClose(contextMenu.entry)}
          onPin={() => handleTogglePin(contextMenu.entry.id)}
          onDelete={() => handleDelete(contextMenu.entry.id)}
        />
      )}
    </div>
  );
}
