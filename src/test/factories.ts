import type { ClipboardEntry, Settings } from "../types";

let nextId = 1;

export function makeEntry(overrides: Partial<ClipboardEntry> = {}): ClipboardEntry {
  const id = nextId++;
  return {
    id,
    content: `Test entry ${id}`,
    content_type: "text",
    created_at: new Date().toISOString(),
    pinned: false,
    content_hash: `hash_${id}`,
    truncated: false,
    sensitive: false,
    ...overrides,
  };
}

export function makeSettings(overrides: Partial<Settings> = {}): Settings {
  return {
    launch_at_login: false,
    show_images: true,
    max_history: 10000,
    window_position: "cursor",
    window_width: 420,
    window_height: 560,
    hotkey: "ctrl+`",
    watch_downloads: true,
    ...overrides,
  };
}

export function resetIdCounter() {
  nextId = 1;
}
