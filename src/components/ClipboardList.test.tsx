import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import ClipboardList from "./ClipboardList";
import { makeEntry, resetIdCounter } from "../test/factories";

describe("ClipboardList", () => {
  beforeEach(() => resetIdCounter());

  const defaultProps = {
    selectedIndex: 0,
    showImages: true,
    onSelect: vi.fn(),
    onContextMenu: vi.fn(),
    setSelectedIndex: vi.fn(),
  };

  it("shows empty state when no entries", () => {
    render(<ClipboardList {...defaultProps} entries={[]} />);
    expect(screen.getByText("No clipboard history yet")).toBeInTheDocument();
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
    expect(screen.getByText("Pinned item")).toBeInTheDocument();
  });

  it("calls onSelect when entry is clicked", () => {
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
      <ClipboardList
        {...defaultProps}
        entries={entries}
        onContextMenu={onContextMenu}
      />
    );

    fireEvent.contextMenu(screen.getByText("Right click me"));
    expect(onContextMenu).toHaveBeenCalled();
  });

  it("updates selectedIndex on mouse enter", () => {
    const setSelectedIndex = vi.fn();
    const entries = [
      makeEntry({ content: "First" }),
      makeEntry({ content: "Second" }),
    ];
    render(
      <ClipboardList
        {...defaultProps}
        entries={entries}
        setSelectedIndex={setSelectedIndex}
      />
    );

    fireEvent.mouseEnter(screen.getByText("Second"));
    expect(setSelectedIndex).toHaveBeenCalledWith(1);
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
      makeEntry({
        content: "data:image/png;base64,abc",
        content_type: "image",
      }),
    ];
    render(<ClipboardList {...defaultProps} entries={entries} showImages={true} />);
    const img = screen.getByAltText("Clipboard image");
    expect(img).toBeInTheDocument();
    expect(img).toHaveAttribute("src", "data:image/png;base64,abc");
  });

  it("renders image entries as text when showImages is false", () => {
    const entries = [
      makeEntry({
        content: "data:image/png;base64,abc",
        content_type: "image",
      }),
    ];
    render(<ClipboardList {...defaultProps} entries={entries} showImages={false} />);
    expect(screen.queryByAltText("Clipboard image")).not.toBeInTheDocument();
    expect(screen.getByText("data:image/png;base64,abc")).toBeInTheDocument();
  });

  it("shows relative time for entries", () => {
    const entries = [
      makeEntry({ created_at: new Date().toISOString(), content: "Recent" }),
    ];
    render(<ClipboardList {...defaultProps} entries={entries} />);
    expect(screen.getByText("just now")).toBeInTheDocument();
  });
});
