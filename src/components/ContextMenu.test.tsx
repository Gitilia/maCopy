import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import ContextMenu from "./ContextMenu";
import { makeEntry } from "../test/factories";

describe("ContextMenu", () => {
  const defaultProps = {
    x: 100,
    y: 100,
    entry: makeEntry(),
    onCopy: vi.fn(),
    onPin: vi.fn(),
    onDelete: vi.fn(),
  };

  it("renders Copy, Pin, and Delete actions", () => {
    render(<ContextMenu {...defaultProps} />);
    expect(screen.getByText("Copy")).toBeInTheDocument();
    expect(screen.getByText("Pin")).toBeInTheDocument();
    expect(screen.getByText("Delete")).toBeInTheDocument();
  });

  it("shows Unpin for pinned entries", () => {
    const entry = makeEntry({ pinned: true });
    render(<ContextMenu {...defaultProps} entry={entry} />);
    expect(screen.getByText("Unpin")).toBeInTheDocument();
  });

  it("calls onCopy when Copy is clicked", () => {
    const onCopy = vi.fn();
    render(<ContextMenu {...defaultProps} onCopy={onCopy} />);
    fireEvent.click(screen.getByText("Copy"));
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
});
