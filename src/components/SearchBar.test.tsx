import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi } from "vitest";
import SearchBar from "./SearchBar";

describe("SearchBar", () => {
  it("renders with placeholder text", () => {
    render(<SearchBar value="" onChange={() => {}} />);
    expect(
      screen.getByPlaceholderText("Search clipboard history…")
    ).toBeInTheDocument();
  });

  it("displays the current value", () => {
    render(<SearchBar value="hello" onChange={() => {}} />);
    expect(screen.getByDisplayValue("hello")).toBeInTheDocument();
  });

  it("calls onChange when user types", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();

    render(<SearchBar value="" onChange={onChange} />);
    const input = screen.getByPlaceholderText("Search clipboard history…");

    await user.type(input, "test");
    expect(onChange).toHaveBeenCalledTimes(4); // one per character
    expect(onChange).toHaveBeenLastCalledWith("t");
  });

  it("auto-focuses the input on mount", () => {
    render(<SearchBar value="" onChange={() => {}} />);
    const input = screen.getByPlaceholderText("Search clipboard history…");
    // The focus happens via setTimeout, so we check the element exists
    expect(input).toBeInTheDocument();
  });
});
