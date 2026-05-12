import { useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Settings } from "../types";

interface Props {
  settings: Settings;
  onClose: () => void;
  onUpdate: (settings: Settings) => void;
}

export default function SettingsPanel({ settings, onClose, onUpdate }: Props) {
  const updateSetting = useCallback(
    async (key: string, value: string) => {
      await invoke("set_setting", { key, value });
      const updated: Settings = await invoke("get_settings");
      onUpdate(updated);
    },
    [onUpdate]
  );

  const handleClearAll = useCallback(async () => {
    if (confirm("Clear all clipboard history? This cannot be undone.")) {
      await invoke("clear_all");
    }
  }, []);

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-border" data-tauri-drag-region>
        <h2 className="text-base font-semibold text-text-primary">Settings</h2>
        <button
          onClick={onClose}
          className="text-text-secondary hover:text-text-primary transition-colors"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      {/* Settings body */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
        {/* Launch at login */}
        <ToggleRow
          label="Launch at login"
          checked={settings.launch_at_login}
          onChange={(v) => updateSetting("launch_at_login", String(v))}
        />

        {/* Show images */}
        <ToggleRow
          label="Show images in history"
          checked={settings.show_images}
          onChange={(v) => updateSetting("show_images", String(v))}
        />

        {/* Max history */}
        <div>
          <label className="block text-sm font-medium text-text-primary mb-2">
            Max history size
          </label>
          <div className="flex gap-2">
            {[100, 500, 1000].map((n) => (
              <button
                key={n}
                onClick={() => updateSetting("max_history", String(n))}
                className={`flex-1 py-1.5 rounded-lg text-sm font-medium transition-colors
                  ${
                    settings.max_history === n
                      ? "bg-accent text-white"
                      : "bg-surface-hover text-text-primary hover:bg-surface-active"
                  }`}
              >
                {n}
              </button>
            ))}
          </div>
        </div>

        {/* Danger zone */}
        <div className="pt-3 border-t border-border">
          <button
            onClick={handleClearAll}
            className="w-full py-2 rounded-lg text-sm font-medium text-white bg-danger hover:opacity-90 transition-opacity"
          >
            Clear All History
          </button>
        </div>
      </div>
    </div>
  );
}

function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex items-center justify-between cursor-pointer">
      <span className="text-sm text-text-primary">{label}</span>
      <button
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative w-10 h-6 rounded-full transition-colors ${
          checked ? "bg-accent" : "bg-surface-active"
        }`}
      >
        <span
          className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white shadow transition-transform ${
            checked ? "translate-x-4" : ""
          }`}
        />
      </button>
    </label>
  );
}
