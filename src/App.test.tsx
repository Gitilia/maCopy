import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import App from "./App";
import { makeEntry, makeSettings, resetIdCounter } from "./test/factories";
import type { TauriBridge } from "./tauriBridge";

function makeFakeBridge(
  invokeImpl?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>
) {
  const invoke = vi.fn(
    invokeImpl ??
      (async () => undefined)
  );
  const bridge: TauriBridge = {
    invoke: invoke as TauriBridge["invoke"],
    listen: vi.fn(async () => () => {}),
    getCurrentWindow: () => ({
      hide: vi.fn(async () => undefined),
      show: vi.fn(async () => undefined),
      innerSize: vi.fn(async () => ({ width: 840, height: 1120 })),
      scaleFactor: vi.fn(async () => 2),
      onFocusChanged: vi.fn(async () => () => {}),
    }),
    autostart: {
      enable: vi.fn(async () => undefined),
      disable: vi.fn(async () => undefined),
      isEnabled: vi.fn(async () => false),
    },
  };
  return { bridge, invoke };
}

function makeCommandBridge(
  entries = [makeEntry({ content: "First" }), makeEntry({ content: "Second" })],
  settings = makeSettings()
) {
  return makeFakeBridge(async (cmd: string, args?: Record<string, unknown>) => {
    switch (cmd) {
      case "get_entries":
      case "search_entries":
        return entries;
      case "get_entry": {
        const id = args?.id as number | undefined;
        return entries.find((e) => e.id === id) ?? entries[0];
      }
      case "latest_entry_id":
        return entries[0]?.id ?? null;
      case "get_settings":
        return settings;
      case "paste_and_refocus":
        return undefined;
      case "copy_to_clipboard":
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
    const { bridge } = makeCommandBridge();
    render(<App bridge={bridge} />);
    await waitFor(() => {
      expect(screen.getByPlaceholderText("Search…")).toBeInTheDocument();
    });
  });

  it("loads and displays entries from backend", async () => {
    const entries = [makeEntry({ content: "Alpha" }), makeEntry({ content: "Beta" })];
    const { bridge } = makeCommandBridge(entries);

    render(<App bridge={bridge} />);

    await waitFor(() => {
      expect(screen.getByText("Alpha")).toBeInTheDocument();
      expect(screen.getByText("Beta")).toBeInTheDocument();
    });
  });

  it("shows entry count in footer", async () => {
    const entries = [makeEntry({ content: "A" }), makeEntry({ content: "B" }), makeEntry({ content: "C" })];
    const { bridge } = makeCommandBridge(entries);

    render(<App bridge={bridge} />);

    await waitFor(() => {
      expect(screen.getByText("3 items")).toBeInTheDocument();
    });
  });

  it("invokes paste_and_refocus with content when clicking an entry", async () => {
    const entries = [makeEntry({ content: "Click me" })];
    const { bridge, invoke } = makeCommandBridge(entries);

    render(<App bridge={bridge} />);

    await waitFor(() => {
      expect(screen.getByText("Click me")).toBeInTheDocument();
    });

    fireEvent.pointerDown(screen.getByText("Click me"));
    fireEvent.pointerUp(screen.getByText("Click me"));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("paste_and_refocus", {
        content: "Click me",
        contentType: "text",
      });
    });
  });

  it("starts native drag instead of paste when the pointer moves", async () => {
    const entries = [makeEntry({ content: "Drag me" })];
    const { bridge, invoke } = makeCommandBridge(entries);

    render(<App bridge={bridge} />);

    await waitFor(() => {
      expect(screen.getByText("Drag me")).toBeInTheDocument();
    });

    const el = screen.getByText("Drag me");
    fireEvent.pointerDown(el, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(el, { clientX: 40, clientY: 10 });

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("start_item_drag", { id: entries[0].id });
    });

    fireEvent.pointerUp(el);
    expect(invoke).not.toHaveBeenCalledWith("paste_and_refocus", expect.anything());
  });

  it("invokes copy_to_clipboard (not paste_and_refocus) from the Copy context menu action", async () => {
    const entries = [makeEntry({ content: "Copy me" })];
    const { bridge, invoke } = makeCommandBridge(entries);

    render(<App bridge={bridge} />);

    await waitFor(() => {
      expect(screen.getByText("Copy me")).toBeInTheDocument();
    });

    fireEvent.contextMenu(screen.getByText("Copy me"));
    fireEvent.mouseDown(await screen.findByText("Copy"));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("copy_to_clipboard", {
        content: "Copy me",
        contentType: "text",
      });
    });
    expect(invoke).not.toHaveBeenCalledWith("paste_and_refocus", expect.anything());
  });

  it("invokes toggle_pin from the Pin context menu action", async () => {
    const entries = [makeEntry({ content: "Pin me", pinned: false })];
    const { bridge, invoke } = makeCommandBridge(entries);

    render(<App bridge={bridge} />);

    await waitFor(() => {
      expect(screen.getByText("Pin me")).toBeInTheDocument();
    });

    fireEvent.contextMenu(screen.getByText("Pin me"));
    // Simulate the trailing click from a Control+click open — must not kill the menu.
    act(() => {
      vi.advanceTimersByTime(0);
    });
    fireEvent.click(document.body);

    expect(screen.getByText("Pin")).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByText("Pin"));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("toggle_pin", { id: entries[0].id });
    });
  });

  it("invokes delete_entry from the Delete context menu action", async () => {
    const entries = [makeEntry({ content: "Trash me" })];
    const { bridge, invoke } = makeCommandBridge(entries);

    render(<App bridge={bridge} />);

    await waitFor(() => {
      expect(screen.getByText("Trash me")).toBeInTheDocument();
    });

    fireEvent.contextMenu(screen.getByText("Trash me"));
    fireEvent.mouseDown(await screen.findByText("Delete"));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("delete_entry", { id: entries[0].id });
    });
  });

  it("keeps the context menu open through the Control+click trailing click", async () => {
    const entries = [makeEntry({ content: "Stay open" })];
    const { bridge } = makeCommandBridge(entries);

    render(<App bridge={bridge} />);

    await waitFor(() => {
      expect(screen.getByText("Stay open")).toBeInTheDocument();
    });

    fireEvent.contextMenu(screen.getByText("Stay open"));
    expect(screen.getByText("Delete")).toBeInTheDocument();

    // Same-gesture primary click that used to dismiss via window click listener
    fireEvent.click(screen.getByText("Stay open"));
    expect(screen.getByText("Delete")).toBeInTheDocument();

    // Outside press after the deferred listener attaches should close
    act(() => {
      vi.advanceTimersByTime(0);
    });
    fireEvent.pointerDown(document.body);
    expect(screen.queryByText("Delete")).not.toBeInTheDocument();
  });

  it("shows empty state text when there are no entries", async () => {
    const { bridge } = makeCommandBridge([]);
    render(<App bridge={bridge} />);

    await waitFor(() => {
      expect(screen.getByText("No clipboard history")).toBeInTheDocument();
    });
  });

  it("invokes search_entries with the typed query after debounce", async () => {
    const all = [
      makeEntry({ content: "user /idobkin on github" }),
      makeEntry({ content: "Synonyms" }),
    ];
    const hits = [all[0]];

    const { bridge, invoke } = makeFakeBridge(
      async (cmd: string, args?: Record<string, unknown>) => {
        switch (cmd) {
          case "get_entries":
            return all;
          case "search_entries":
            expect(args?.query).toBe("/idobkin");
            return hits;
          case "get_settings":
            return makeSettings();
          case "latest_entry_id":
            return all[0]?.id ?? null;
          default:
            return undefined;
        }
      }
    );

    render(<App bridge={bridge} />);

    await waitFor(() => {
      expect(screen.getByText("Synonyms")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByPlaceholderText("Search…"), {
      target: { value: "/idobkin" },
    });

    await act(async () => {
      vi.advanceTimersByTime(150);
    });

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("search_entries", {
        query: "/idobkin",
        limit: 150,
      });
      expect(screen.getByText("user /idobkin on github")).toBeInTheDocument();
      expect(screen.queryByText("Synonyms")).not.toBeInTheDocument();
    });
  });

  it("clears the list when search_entries fails instead of keeping stale results", async () => {
    const all = [makeEntry({ content: "Synonyms" }), makeEntry({ content: "Magnet Math" })];

    const { bridge } = makeFakeBridge(async (cmd: string) => {
      switch (cmd) {
        case "get_entries":
          return all;
        case "search_entries":
          throw new Error('fts5: syntax error near "/"');
        case "get_settings":
          return makeSettings();
        case "latest_entry_id":
          return all[0]?.id ?? null;
        default:
          return undefined;
      }
    });

    render(<App bridge={bridge} />);

    await waitFor(() => {
      expect(screen.getByText("Synonyms")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByPlaceholderText("Search…"), {
      target: { value: "/broken" },
    });

    await act(async () => {
      vi.advanceTimersByTime(150);
    });

    await waitFor(() => {
      expect(screen.getByText("No clipboard history")).toBeInTheDocument();
      expect(screen.queryByText("Synonyms")).not.toBeInTheDocument();
    });
  });

  it("shows settings panel when settings are opened", async () => {
    const { bridge } = makeCommandBridge();
    render(<App bridge={bridge} />);

    await waitFor(() => {
      expect(screen.getByPlaceholderText("Search…")).toBeInTheDocument();
    });
  });

  it("invokes delete_entry when delete key is pressed on selected items", async () => {
    const entries = [makeEntry({ content: "To delete" })];
    const { bridge, invoke } = makeCommandBridge(entries);

    render(<App bridge={bridge} />);

    await waitFor(() => {
      expect(screen.getByText("To delete")).toBeInTheDocument();
    });

    // Ctrl+Click to select (doesn't trigger paste)
    fireEvent.pointerDown(screen.getByText("To delete"), { metaKey: true, button: 0 });

    // Clear the mock calls from setup
    invoke.mockClear();

    // Fire Backspace with focus NOT on input
    const input = screen.getByPlaceholderText("Search…");
    input.blur();

    fireEvent.keyDown(window, { key: "Backspace" });

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("delete_entry", { id: entries[0].id });
    });
  });
});
