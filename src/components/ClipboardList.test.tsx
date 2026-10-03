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
    onDragStart: vi.fn(),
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

    const el = screen.getByText("Click me");
    fireEvent.pointerDown(el, { button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerUp(el);
    expect(onSelect).toHaveBeenCalledWith(entries[0], { plain: false });
  });

  it("requests plain paste when Alt is held", () => {
    const onSelect = vi.fn();
    const entries = [makeEntry({ content: "Rich stuff" })];
    render(<ClipboardList {...defaultProps} entries={entries} onSelect={onSelect} />);
    const el = screen.getByText("Rich stuff");
    fireEvent.pointerDown(el, { altKey: true, button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerUp(el);
    expect(onSelect).toHaveBeenCalledWith(entries[0], { plain: true });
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

  it("renders image entries when showImages is true and content is a data URI", () => {
    const entries = [
      makeEntry({ content: "data:image/png;base64,abc", content_type: "image" }),
    ];
    render(<ClipboardList {...defaultProps} entries={entries} showImages={true} />);
    const img = screen.getByAltText("Clipboard image");
    expect(img).toBeInTheDocument();
    expect(img).toHaveAttribute("src", "data:image/png;base64,abc");
  });

  it("renders thumbnail data URI for truncated oversized-image list rows", () => {
    // Backend list preview swaps full PNG for thumbnail; truncated stays true.
    const entries = [
      makeEntry({
        content: "data:image/png;base64,thumbpreview",
        content_type: "image",
        truncated: true,
      }),
    ];
    render(<ClipboardList {...defaultProps} entries={entries} showImages={true} />);
    expect(screen.getByAltText("Clipboard image")).toHaveAttribute(
      "src",
      "data:image/png;base64,thumbpreview"
    );
  });

  it("renders image stub when blob was omitted from list payload", () => {
    const entries = [
      makeEntry({ content: "", content_type: "image", truncated: true }),
    ];
    render(<ClipboardList {...defaultProps} entries={entries} showImages={true} />);
    expect(screen.queryByAltText("Clipboard image")).not.toBeInTheDocument();
    expect(screen.getByText("Image")).toBeInTheDocument();
  });

  it("renders image stub when showImages is false", () => {
    const entries = [
      makeEntry({ content: "data:image/png;base64,abc", content_type: "image" }),
    ];
    render(<ClipboardList {...defaultProps} entries={entries} showImages={false} />);
    expect(screen.queryByAltText("Clipboard image")).not.toBeInTheDocument();
    expect(screen.getByText("Image")).toBeInTheDocument();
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
    fireEvent.pointerDown(screen.getByText("Ctrl item"), { metaKey: true, button: 0 });
    expect(onCtrlClick).toHaveBeenCalledWith(0);
  });

  it("does not multi-select on Control+Click (macOS context-menu gesture)", () => {
    const onCtrlClick = vi.fn();
    const onSelect = vi.fn();
    const entries = [makeEntry({ content: "Control item" })];
    render(
      <ClipboardList
        {...defaultProps}
        entries={entries}
        onCtrlClick={onCtrlClick}
        onSelect={onSelect}
      />
    );
    fireEvent.pointerDown(screen.getByText("Control item"), { ctrlKey: true, button: 0 });
    expect(onCtrlClick).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("calls onShiftClick when Shift+Click is used", () => {
    const onShiftClick = vi.fn();
    const entries = [makeEntry({ content: "Shift item" })];
    render(
      <ClipboardList {...defaultProps} entries={entries} onShiftClick={onShiftClick} />
    );
    fireEvent.pointerDown(screen.getByText("Shift item"), { shiftKey: true, button: 0 });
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

  it("shows a color swatch for a hex color entry", () => {
    const entries = [makeEntry({ content: "#3366ff" })];
    const { container } = render(<ClipboardList {...defaultProps} entries={entries} />);
    expect(container.querySelector(".rounded-full")).toBeTruthy();
  });

  it("does not show a color swatch for ordinary text", () => {
    const entries = [makeEntry({ content: "Just some notes" })];
    const { container } = render(<ClipboardList {...defaultProps} entries={entries} />);
    expect(container.querySelector(".rounded-full")).toBeFalsy();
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

  it("calls onDragStart instead of onSelect when the pointer moves", () => {
    const onSelect = vi.fn();
    const onDragStart = vi.fn();
    const entries = [makeEntry({ content: "Drag me" })];
    render(
      <ClipboardList
        {...defaultProps}
        entries={entries}
        onSelect={onSelect}
        onDragStart={onDragStart}
      />
    );
    const el = screen.getByText("Drag me");
    fireEvent.pointerDown(el, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(el, { clientX: 40, clientY: 10 });
    fireEvent.pointerUp(el);
    expect(onDragStart).toHaveBeenCalledWith(entries[0]);
    expect(onSelect).not.toHaveBeenCalled();
  });
});
