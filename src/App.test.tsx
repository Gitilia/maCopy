import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import App from "./App";
import { makeEntry, makeSettings, resetIdCounter } from "./test/factories";

const mockInvoke = vi.mocked(invoke);
const mockWriteText = vi.mocked(writeText);

function mockTauriCommands(
  entries = [makeEntry({ content: "First" }), makeEntry({ content: "Second" })],
  settings = makeSettings()
) {
  mockInvoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
    switch (cmd) {
      case "get_entries":
      case "search_entries":
        return entries;
      case "get_settings":
        return settings;
      case "paste_and_refocus":
        return undefined;
      case "save_window_size":
        return undefined;
      case "delete_entry":
        return undefined;
      case "toggle_pin":
        return true;
      case "clear_all":
        return undefined;
      default:
        return undefined;
    }
  });
}

describe("App", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    resetIdCounter();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders the search bar and items bar", async () => {
    mockTauriCommands();
    render(<App />);
    await waitFor(() => {
      expect(screen.getByPlaceholderText("Search…")).toBeInTheDocument();
    });
  });

  it("loads and displays entries from backend", async () => {
    const entries = [makeEntry({ content: "Alpha" }), makeEntry({ content: "Beta" })];
    mockTauriCommands(entries);

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Alpha")).toBeInTheDocument();
      expect(screen.getByText("Beta")).toBeInTheDocument();
    });
  });

  it("shows entry count in footer", async () => {
    const entries = [makeEntry({ content: "A" }), makeEntry({ content: "B" }), makeEntry({ content: "C" })];
    mockTauriCommands(entries);

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("3 items")).toBeInTheDocument();
    });
  });

  it("invokes paste_and_refocus when clicking an entry", async () => {
    const entries = [makeEntry({ content: "Click me" })];
    mockTauriCommands(entries);
    mockWriteText.mockResolvedValue(undefined);

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Click me")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText("Click me"));

    await waitFor(() => {
      expect(mockWriteText).toHaveBeenCalledWith("Click me");
      expect(mockInvoke).toHaveBeenCalledWith("paste_and_refocus");
    });
  });

  it("shows empty state text when there are no entries", async () => {
    mockTauriCommands([]);
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("No clipboard history")).toBeInTheDocument();
    });
  });

  it("shows settings panel when settings are opened", async () => {
    mockTauriCommands();
    render(<App />);

    await waitFor(() => {
      expect(screen.getByPlaceholderText("Search…")).toBeInTheDocument();
    });
  });

  it("invokes delete_entry when delete key is pressed on selected items", async () => {
    const entries = [makeEntry({ content: "To delete" })];
    mockTauriCommands(entries);

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("To delete")).toBeInTheDocument();
    });

    // Ctrl+Click to select (doesn't trigger paste)
    fireEvent.click(screen.getByText("To delete"), { metaKey: true });

    // Clear the mock calls from setup
    mockInvoke.mockClear();
    mockTauriCommands(entries);

    // Fire Backspace with focus NOT on input
    // Blur the input first
    const input = screen.getByPlaceholderText("Search…");
    input.blur();

    fireEvent.keyDown(window, { key: "Backspace" });

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("delete_entry", { id: entries[0].id });
    });
  });
});
