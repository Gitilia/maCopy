import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import SettingsPanel from "./SettingsPanel";
import { makeSettings } from "../test/factories";
import type { TauriBridge } from "../tauriBridge";

function makeSettingsBridge() {
  const invoke = vi.fn(async () => makeSettings() as unknown);
  const enable = vi.fn(async () => undefined);
  const disable = vi.fn(async () => undefined);
  const isEnabled = vi.fn(async () => false);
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
    autostart: { enable, disable, isEnabled },
  };
  return { bridge, invoke, enable, disable, isEnabled };
}

describe("SettingsPanel", () => {
  const defaultProps = {
    settings: makeSettings(),
    onClose: vi.fn(),
    onUpdate: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders the settings title", () => {
    const { bridge } = makeSettingsBridge();
    render(<SettingsPanel {...defaultProps} bridge={bridge} />);
    expect(screen.getByText("Settings")).toBeInTheDocument();
  });

  it("shows launch at login toggle", () => {
    const { bridge } = makeSettingsBridge();
    render(<SettingsPanel {...defaultProps} bridge={bridge} />);
    expect(screen.getByText("Launch at login")).toBeInTheDocument();
  });

  it("shows show images toggle", () => {
    const { bridge } = makeSettingsBridge();
    render(<SettingsPanel {...defaultProps} bridge={bridge} />);
    expect(screen.getByText("Show image previews")).toBeInTheDocument();
  });

  it("shows capture Downloads toggle", () => {
    const { bridge } = makeSettingsBridge();
    render(<SettingsPanel {...defaultProps} bridge={bridge} />);
    expect(screen.getByText("Capture Downloads folder")).toBeInTheDocument();
  });

  it("shows max history buttons", () => {
    const { bridge } = makeSettingsBridge();
    render(<SettingsPanel {...defaultProps} bridge={bridge} />);
    expect(screen.getByText("1K")).toBeInTheDocument();
    expect(screen.getByText("5K")).toBeInTheDocument();
    expect(screen.getByText("10K")).toBeInTheDocument();
    expect(screen.getByText("50K")).toBeInTheDocument();
  });

  it("shows window position buttons", () => {
    const { bridge } = makeSettingsBridge();
    render(<SettingsPanel {...defaultProps} bridge={bridge} />);
    expect(screen.getByText("Near cursor")).toBeInTheDocument();
    expect(screen.getByText("Center")).toBeInTheDocument();
    expect(screen.getByText("Top right")).toBeInTheDocument();
  });

  it("highlights current max history value", () => {
    const { bridge } = makeSettingsBridge();
    const settings = makeSettings({ max_history: 50000 });
    render(<SettingsPanel {...defaultProps} settings={settings} bridge={bridge} />);
    const btn = screen.getByText("50K");
    expect(btn.className).toContain("bg-accent");
  });

  it("calls onClose when close button clicked", () => {
    const { bridge } = makeSettingsBridge();
    const onClose = vi.fn();
    render(<SettingsPanel {...defaultProps} onClose={onClose} bridge={bridge} />);
    const closeBtn = screen.getByText("Settings").parentElement!.querySelector("button")!;
    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("invokes set_setting when toggling show_images", async () => {
    const { bridge, invoke } = makeSettingsBridge();
    invoke.mockResolvedValue(makeSettings({ show_images: false }));

    render(<SettingsPanel {...defaultProps} bridge={bridge} />);
    const switches = screen.getAllByRole("switch");
    fireEvent.click(switches[1]);

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("set_setting", {
        key: "show_images",
        value: "false",
      });
    });
  });

  it("invokes set_setting when toggling watch_downloads", async () => {
    const { bridge, invoke } = makeSettingsBridge();
    invoke.mockResolvedValue(makeSettings({ watch_downloads: false }));

    render(<SettingsPanel {...defaultProps} bridge={bridge} />);
    const switches = screen.getAllByRole("switch");
    fireEvent.click(switches[2]);

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("set_setting", {
        key: "watch_downloads",
        value: "false",
      });
    });
  });

  it("enables macOS autostart when launching at login is turned on", async () => {
    const { bridge, invoke, enable } = makeSettingsBridge();
    invoke.mockResolvedValue(makeSettings({ launch_at_login: true }));

    render(<SettingsPanel {...defaultProps} bridge={bridge} />);
    const switches = screen.getAllByRole("switch");
    fireEvent.click(switches[0]);

    await waitFor(() => {
      expect(enable).toHaveBeenCalled();
      expect(invoke).toHaveBeenCalledWith("set_setting", {
        key: "launch_at_login",
        value: "true",
      });
    });
  });

  it("invokes set_setting when changing max_history", async () => {
    const { bridge, invoke } = makeSettingsBridge();
    invoke.mockResolvedValue(makeSettings({ max_history: 1000 }));

    render(<SettingsPanel {...defaultProps} bridge={bridge} />);
    fireEvent.click(screen.getByText("1K"));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("set_setting", {
        key: "max_history",
        value: "1000",
      });
    });
  });

  it("shows the current hotkey formatted with symbols", () => {
    const { bridge } = makeSettingsBridge();
    render(<SettingsPanel {...defaultProps} bridge={bridge} />);
    expect(screen.getByText("Global hotkey")).toBeInTheDocument();
    expect(screen.getByText("⌃`")).toBeInTheDocument();
  });

  it("enters recording mode when hotkey button clicked", () => {
    const { bridge } = makeSettingsBridge();
    render(<SettingsPanel {...defaultProps} bridge={bridge} />);
    fireEvent.click(screen.getByText("⌃`"));
    expect(screen.getByText("Press shortcut… (Esc to cancel)")).toBeInTheDocument();
  });

  it("invokes set_hotkey when a shortcut is recorded", async () => {
    const { bridge, invoke } = makeSettingsBridge();
    invoke.mockResolvedValue(makeSettings({ hotkey: "cmd+shift+v" }));

    render(<SettingsPanel {...defaultProps} bridge={bridge} />);
    fireEvent.click(screen.getByText("⌃`"));
    fireEvent.keyDown(window, { code: "KeyV", key: "v", metaKey: true, shiftKey: true });

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("set_hotkey", { hotkey: "cmd+shift+v" });
    });
  });

  it("cancels recording on Escape", () => {
    const { bridge } = makeSettingsBridge();
    render(<SettingsPanel {...defaultProps} bridge={bridge} />);
    fireEvent.click(screen.getByText("⌃`"));
    fireEvent.keyDown(window, { code: "Escape", key: "Escape" });
    expect(screen.getByText("⌃`")).toBeInTheDocument();
  });

  it("shows error when no modifier is pressed", () => {
    const { bridge } = makeSettingsBridge();
    render(<SettingsPanel {...defaultProps} bridge={bridge} />);
    fireEvent.click(screen.getByText("⌃`"));
    fireEvent.keyDown(window, { code: "KeyV", key: "v" });
    expect(screen.getByText(/Include at least one modifier/)).toBeInTheDocument();
  });

  it("shows clear all button", () => {
    const { bridge } = makeSettingsBridge();
    render(<SettingsPanel {...defaultProps} bridge={bridge} />);
    expect(screen.getByText("Clear All History")).toBeInTheDocument();
  });

  it("invokes clear_all on confirm", async () => {
    const { bridge, invoke } = makeSettingsBridge();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    invoke.mockResolvedValue(undefined);

    render(<SettingsPanel {...defaultProps} bridge={bridge} />);
    fireEvent.click(screen.getByText("Clear All History"));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("clear_all");
    });
  });
});
