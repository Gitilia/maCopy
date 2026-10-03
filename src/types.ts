export interface ClipboardEntry {
  id: number;
  content: string;
  content_type: "text" | "image" | "file";
  created_at: string;
  pinned: boolean;
  content_hash: string;
  /** True when `content` is a preview stub — fetch full via get_entry before paste. */
  truncated?: boolean;
  /** Preview is redacted (password/card/banking); full value still pastes. */
  sensitive?: boolean;
}

export interface Settings {
  launch_at_login: boolean;
  show_images: boolean;
  max_history: number;
  window_position: "cursor" | "center" | "top-right" | "top-left" | "bottom-right" | "bottom-left";
  window_width: number;
  window_height: number;
  hotkey: string;
  watch_downloads: boolean;
}

/** How many history rows to request for the picker UI. */
export const DISPLAY_LIMIT = 150;
