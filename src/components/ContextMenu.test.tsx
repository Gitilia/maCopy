import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import ContextMenu from "./ContextMenu";
import { makeEntry } from "../test/factories";

describe("ContextMenu", () => {
  const defaultProps = {
    x: 100,
    y: 100,
    entry: makeEntry(),
    selectedCount: 1,
    onCopy: vi.fn(),
    onPin: vi.fn(),
    onDelete: vi.fn(),
  };

  it("renders Paste, Pin, and Delete actions", () => {
    render(<ContextMenu {...defaultProps} />);
    expect(screen.getByText("Paste")).toBeInTheDocument();
    expect(screen.getByText("Pin")).toBeInTheDocument();
    expect(screen.getByText("Delete")).toBeInTheDocument();
  });

  it("shows Unpin for pinned entries", () => {
    const entry = makeEntry({ pinned: true });
    render(<ContextMenu {...defaultProps} entry={entry} />);
    expect(screen.getByText("Unpin")).toBeInTheDocument();
  });

  it("shows multi-select labels when count > 1", () => {
    render(<ContextMenu {...defaultProps} selectedCount={3} />);
    expect(screen.getByText("Paste 3 items")).toBeInTheDocument();
    expect(screen.getByText("Delete 3 items")).toBeInTheDocument();
  });

  it("calls onCopy when Paste is clicked", () => {
    const onCopy = vi.fn();
    render(<ContextMenu {...defaultProps} onCopy={onCopy} />);
    fireEvent.click(screen.getByText("Paste"));
    expect(onCopy).toHaveBeenCalledOnce();
  });

  it("calls onPin when Pin is clicked", () => {
    const onPin = vi.fn();
    render(<ContextMenu {...defaultProps} onPin={onPin} />);
    fireEvent.click(screen.getByText("Pin"));
    expect(onPin).toHaveBeenCalledOnce();
  });

  it("calls onDelete when Delete is clicked", () => {
    const onDelete = vi.fn();
    render(<ContextMenu {...defaultProps} onDelete={onDelete} />);
    fireEvent.click(screen.getByText("Delete"));
    expect(onDelete).toHaveBeenCalledOnce();
  });

  it("is positioned at the given coordinates", () => {
    const { container } = render(<ContextMenu {...defaultProps} x={200} y={150} />);
    const menu = container.firstChild as HTMLElement;
    expect(menu.style.left).toBe("200px");
    expect(menu.style.top).toBe("150px");
  });

  it("hides Pin button when multiple items are selected", () => {
    render(<ContextMenu {...defaultProps} selectedCount={3} />);
    expect(screen.queryByText("Pin")).not.toBeInTheDocument();
    expect(screen.queryByText("Unpin")).not.toBeInTheDocument();
  });

  it("stops click propagation", () => {
    const parentClick = vi.fn();
    const { container } = render(
      <div onClick={parentClick}>
        <ContextMenu {...defaultProps} />
      </div>
    );
    const menu = container.querySelector(".fixed")!;
    fireEvent.click(menu);
    expect(parentClick).not.toHaveBeenCalled();
  });
});
