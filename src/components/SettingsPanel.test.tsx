import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import SettingsPanel from "./SettingsPanel";
import { makeSettings } from "../test/factories";

const mockInvoke = vi.mocked(invoke);

describe("SettingsPanel", () => {
  const defaultProps = {
    settings: makeSettings(),
    onClose: vi.fn(),
    onUpdate: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(makeSettings());
  });

  it("renders the settings title", () => {
    render(<SettingsPanel {...defaultProps} />);
    expect(screen.getByText("Settings")).toBeInTheDocument();
  });

  it("shows launch at login toggle", () => {
    render(<SettingsPanel {...defaultProps} />);
    expect(screen.getByText("Launch at login")).toBeInTheDocument();
  });

  it("shows show images toggle", () => {
    render(<SettingsPanel {...defaultProps} />);
    expect(screen.getByText("Show image previews")).toBeInTheDocument();
  });

  it("shows capture Downloads toggle", () => {
    render(<SettingsPanel {...defaultProps} />);
    expect(screen.getByText("Capture Downloads folder")).toBeInTheDocument();
  });

  it("shows max history buttons", () => {
    render(<SettingsPanel {...defaultProps} />);
    expect(screen.getByText("1K")).toBeInTheDocument();
    expect(screen.getByText("5K")).toBeInTheDocument();
    expect(screen.getByText("10K")).toBeInTheDocument();
    expect(screen.getByText("50K")).toBeInTheDocument();
  });

  it("shows window position buttons", () => {
    render(<SettingsPanel {...defaultProps} />);
    expect(screen.getByText("Near cursor")).toBeInTheDocument();
    expect(screen.getByText("Center")).toBeInTheDocument();
    expect(screen.getByText("Top right")).toBeInTheDocument();
  });

  it("highlights current max history value", () => {
    const settings = makeSettings({ max_history: 50000 });
    render(<SettingsPanel {...defaultProps} settings={settings} />);
    const btn = screen.getByText("50K");
    expect(btn.className).toContain("bg-accent");
  });

  it("calls onClose when close button clicked", () => {
    const onClose = vi.fn();
    render(<SettingsPanel {...defaultProps} onClose={onClose} />);
    const closeBtn = screen.getByText("Settings").parentElement!.querySelector("button")!;
    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("invokes set_setting when toggling show_images", async () => {
    mockInvoke.mockResolvedValue(makeSettings({ show_images: false }));

    render(<SettingsPanel {...defaultProps} />);
    const switches = screen.getAllByRole("switch");
    fireEvent.click(switches[1]);

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("set_setting", {
        key: "show_images",
        value: "false",
      });
    });
  });

  it("invokes set_setting when toggling watch_downloads", async () => {
    mockInvoke.mockResolvedValue(makeSettings({ watch_downloads: false }));

    render(<SettingsPanel {...defaultProps} />);
    const switches = screen.getAllByRole("switch");
    fireEvent.click(switches[2]);

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("set_setting", {
        key: "watch_downloads",
        value: "false",
      });
    });
  });

  it("enables macOS autostart when launching at login is turned on", async () => {
    const { enable } = await import("@tauri-apps/plugin-autostart");
    mockInvoke.mockResolvedValue(makeSettings({ launch_at_login: true }));

    render(<SettingsPanel {...defaultProps} />);
    const switches = screen.getAllByRole("switch");
    fireEvent.click(switches[0]);

    await waitFor(() => {
      expect(enable).toHaveBeenCalled();
      expect(mockInvoke).toHaveBeenCalledWith("set_setting", {
        key: "launch_at_login",
        value: "true",
      });
    });
  });

  it("invokes set_setting when changing max_history", async () => {
    mockInvoke.mockResolvedValue(makeSettings({ max_history: 1000 }));

    render(<SettingsPanel {...defaultProps} />);
    fireEvent.click(screen.getByText("1K"));

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("set_setting", {
        key: "max_history",
        value: "1000",
      });
    });
  });

  it("shows the current hotkey formatted with symbols", () => {
    render(<SettingsPanel {...defaultProps} />);
    expect(screen.getByText("Global hotkey")).toBeInTheDocument();
    expect(screen.getByText("⌃`")).toBeInTheDocument();
  });

  it("enters recording mode when hotkey button clicked", () => {
    render(<SettingsPanel {...defaultProps} />);
    fireEvent.click(screen.getByText("⌃`"));
    expect(screen.getByText("Press shortcut… (Esc to cancel)")).toBeInTheDocument();
  });

  it("invokes set_hotkey when a shortcut is recorded", async () => {
    mockInvoke.mockResolvedValue(makeSettings({ hotkey: "cmd+shift+v" }));

    render(<SettingsPanel {...defaultProps} />);
    fireEvent.click(screen.getByText("⌃`"));
    fireEvent.keyDown(window, { code: "KeyV", key: "v", metaKey: true, shiftKey: true });

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("set_hotkey", { hotkey: "cmd+shift+v" });
    });
  });

  it("cancels recording on Escape", () => {
    render(<SettingsPanel {...defaultProps} />);
    fireEvent.click(screen.getByText("⌃`"));
    fireEvent.keyDown(window, { code: "Escape", key: "Escape" });
    expect(screen.getByText("⌃`")).toBeInTheDocument();
  });

  it("shows error when no modifier is pressed", () => {
    render(<SettingsPanel {...defaultProps} />);
    fireEvent.click(screen.getByText("⌃`"));
    fireEvent.keyDown(window, { code: "KeyV", key: "v" });
    expect(screen.getByText(/Include at least one modifier/)).toBeInTheDocument();
  });

  it("shows clear all button", () => {
    render(<SettingsPanel {...defaultProps} />);
    expect(screen.getByText("Clear All History")).toBeInTheDocument();
  });

  it("invokes clear_all on confirm", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    mockInvoke.mockResolvedValue(undefined);

    render(<SettingsPanel {...defaultProps} />);
    fireEvent.click(screen.getByText("Clear All History"));

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("clear_all");
    });
  });
});
