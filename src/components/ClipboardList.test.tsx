import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import ClipboardList from "./ClipboardList";
import { makeEntry, resetIdCounter } from "../test/factories";

describe("ClipboardList", () => {
  beforeEach(() => resetIdCounter());

  const defaultProps = {
    selectedIds: new Set<number>(),
    focusIndex: 0,
    showImages: true,
    onSelect: vi.fn(),
    onCtrlClick: vi.fn(),
    onShiftClick: vi.fn(),
    onPlainClick: vi.fn(),
    onContextMenu: vi.fn(),
    setFocusIndex: vi.fn(),
  };

  it("shows empty state when no entries", () => {
    render(<ClipboardList {...defaultProps} entries={[]} />);
    expect(screen.getByText("No clipboard history")).toBeInTheDocument();
  });

  it("renders text entries", () => {
    const entries = [makeEntry({ content: "Hello World" })];
    render(<ClipboardList {...defaultProps} entries={entries} />);
    expect(screen.getByText("Hello World")).toBeInTheDocument();
  });

  it("truncates long content", () => {
    const long = "x".repeat(300);
    const entries = [makeEntry({ content: long })];
    render(<ClipboardList {...defaultProps} entries={entries} />);
    expect(screen.getByText(/^x+…$/)).toBeInTheDocument();
  });

  it("shows pin indicator for pinned entries", () => {
    const entries = [makeEntry({ pinned: true, content: "Pinned item" })];
    render(<ClipboardList {...defaultProps} entries={entries} />);
    expect(screen.getByText("PIN")).toBeInTheDocument();
  });

  it("calls onSelect when entry is clicked without modifiers", () => {
    const onSelect = vi.fn();
    const entries = [makeEntry({ content: "Click me" })];
    render(<ClipboardList {...defaultProps} entries={entries} onSelect={onSelect} />);

    fireEvent.click(screen.getByText("Click me"));
    expect(onSelect).toHaveBeenCalledWith(entries[0]);
  });

  it("calls onContextMenu on right-click", () => {
    const onContextMenu = vi.fn();
    const entries = [makeEntry({ content: "Right click me" })];
    render(
      <ClipboardList {...defaultProps} entries={entries} onContextMenu={onContextMenu} />
    );

    fireEvent.contextMenu(screen.getByText("Right click me"));
    expect(onContextMenu).toHaveBeenCalled();
  });

  it("updates focusIndex on mouse enter", () => {
    const setFocusIndex = vi.fn();
    const entries = [
      makeEntry({ content: "First" }),
      makeEntry({ content: "Second" }),
    ];
    render(
      <ClipboardList {...defaultProps} entries={entries} setFocusIndex={setFocusIndex} />
    );

    fireEvent.mouseEnter(screen.getByText("Second"));
    expect(setFocusIndex).toHaveBeenCalledWith(1);
  });

  it("shows cmd+N badges for first 9 entries", () => {
    const entries = Array.from({ length: 3 }, (_, i) =>
      makeEntry({ content: `Item ${i + 1}` })
    );
    render(<ClipboardList {...defaultProps} entries={entries} />);

    expect(screen.getByText("⌘1")).toBeInTheDocument();
    expect(screen.getByText("⌘2")).toBeInTheDocument();
    expect(screen.getByText("⌘3")).toBeInTheDocument();
  });

  it("renders image entries when showImages is true", () => {
    const entries = [
      makeEntry({ content: "data:image/png;base64,abc", content_type: "image" }),
    ];
    render(<ClipboardList {...defaultProps} entries={entries} showImages={true} />);
    const img = screen.getByAltText("Clipboard image");
    expect(img).toBeInTheDocument();
    expect(img).toHaveAttribute("src", "data:image/png;base64,abc");
  });

  it("renders image entries as text when showImages is false", () => {
    const entries = [
      makeEntry({ content: "data:image/png;base64,abc", content_type: "image" }),
    ];
    render(<ClipboardList {...defaultProps} entries={entries} showImages={false} />);
    expect(screen.queryByAltText("Clipboard image")).not.toBeInTheDocument();
    expect(screen.getByText("data:image/png;base64,abc")).toBeInTheDocument();
  });

  it("highlights selected entries", () => {
    const entries = [makeEntry({ content: "Selected" })];
    const selectedIds = new Set([entries[0].id]);
    const { container } = render(
      <ClipboardList {...defaultProps} entries={entries} selectedIds={selectedIds} />
    );
    const row = container.querySelector(".divide-y > div");
    expect(row?.className).toContain("bg-accent/10");
  });

  it("calls onCtrlClick when Cmd+Click is used", () => {
    const onCtrlClick = vi.fn();
    const entries = [makeEntry({ content: "Ctrl item" })];
    render(
      <ClipboardList {...defaultProps} entries={entries} onCtrlClick={onCtrlClick} />
    );
    fireEvent.click(screen.getByText("Ctrl item"), { metaKey: true });
    expect(onCtrlClick).toHaveBeenCalledWith(0);
  });

  it("calls onShiftClick when Shift+Click is used", () => {
    const onShiftClick = vi.fn();
    const entries = [makeEntry({ content: "Shift item" })];
    render(
      <ClipboardList {...defaultProps} entries={entries} onShiftClick={onShiftClick} />
    );
    fireEvent.click(screen.getByText("Shift item"), { shiftKey: true });
    expect(onShiftClick).toHaveBeenCalledWith(0);
  });

  it("applies focused style to focusIndex entry", () => {
    const entries = [makeEntry({ content: "A" }), makeEntry({ content: "B" })];
    const { container } = render(
      <ClipboardList {...defaultProps} entries={entries} focusIndex={1} />
    );
    const rows = container.querySelectorAll(".divide-y > div");
    expect(rows[1]?.className).toContain("bg-surface-hover");
  });

  it("shows type badge for entries beyond first 9", () => {
    const entries = Array.from({ length: 10 }, (_, i) =>
      makeEntry({ content: `Item ${i + 1}` })
    );
    render(<ClipboardList {...defaultProps} entries={entries} />);
    expect(screen.getByText("TXT")).toBeInTheDocument();
  });

  it("shows IMG badge for image entries", () => {
    const entries = Array.from({ length: 10 }, (_, i) =>
      makeEntry({
        content: `Item ${i + 1}`,
        content_type: i === 9 ? "image" : "text",
      })
    );
    render(<ClipboardList {...defaultProps} entries={entries} showImages={false} />);
    expect(screen.getByText("IMG")).toBeInTheDocument();
  });
});
