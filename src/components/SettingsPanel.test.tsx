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
    expect(screen.getByText("Show images in history")).toBeInTheDocument();
  });

  it("shows max history buttons", () => {
    render(<SettingsPanel {...defaultProps} />);
    expect(screen.getByText("100")).toBeInTheDocument();
    expect(screen.getByText("500")).toBeInTheDocument();
    expect(screen.getByText("1000")).toBeInTheDocument();
  });

  it("highlights current max history value", () => {
    const settings = makeSettings({ max_history: 1000 });
    render(<SettingsPanel {...defaultProps} settings={settings} />);
    const btn = screen.getByText("1000");
    expect(btn.className).toContain("bg-accent");
  });

  it("calls onClose when close button clicked", () => {
    const onClose = vi.fn();
    render(<SettingsPanel {...defaultProps} onClose={onClose} />);
    // The close button is the SVG button in the header
    const closeBtn = screen.getByText("Settings").parentElement!.querySelector("button")!;
    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("invokes set_setting when toggling show_images", async () => {
    mockInvoke.mockResolvedValue(makeSettings({ show_images: false }));

    render(<SettingsPanel {...defaultProps} />);
    const switches = screen.getAllByRole("switch");
    // Second switch is "Show images"
    fireEvent.click(switches[1]);

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("set_setting", {
        key: "show_images",
        value: "false",
      });
    });
  });

  it("invokes set_setting when changing max_history", async () => {
    mockInvoke.mockResolvedValue(makeSettings({ max_history: 100 }));

    render(<SettingsPanel {...defaultProps} />);
    fireEvent.click(screen.getByText("100"));

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("set_setting", {
        key: "max_history",
        value: "100",
      });
    });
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
