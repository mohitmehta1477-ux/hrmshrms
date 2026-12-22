import { render, fireEvent, screen, cleanup } from "@testing-library/react";
import { it, expect, afterEach, vi } from "vitest";
import { day, useDeskFilters } from "./DeskFilters";
const rows = Array.from({ length: 10000 }, (_, i) => ({
  name: "Q" + i,
  created_at: i === 0 ? "2026-12-19T18:31:00Z" : "2026-12-19T18:00:00Z",
  amount: i,
  status: i % 2 ? "Paid" : "Draft",
}));
const now = new Date("2026-12-20T06:00:00Z");
function View({ user = "owner", canSee = true }) {
  const f = useDeskFilters(rows, {
    desk: "quotes",
    user,
    search: (r) => [r.name],
    placeholder: "Name",
    quick: [["Status", "Paid", "Paid"]],
    fields: { Status: { read: (r) => r.status } },
    now,
    amount: canSee ? (r) => r.amount : undefined,
  });
  return (
    <>
      {f.controls}
      <output data-testid="first">{f.items[0]?.name}</output>
      {f.pager}
    </>
  );
}
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});
const click = (s: string) => fireEvent.click(screen.getByText(s));
const choose = (s: string, value: string) =>
  fireEvent.change(screen.getByLabelText(s), { target: { value } });
it("pages 10k records, resets page, combines saved filters without storing search", () => {
  const view = render(<View />);
  click("Next");
  expect(screen.getByText(/21–40 of/)).toBeTruthy();
  choose("Sort by", "Highest amount");
  expect(screen.getByTestId("first").textContent).toBe("Q9999");
  choose("Per page", "100");
  click("Paid");
  expect(screen.getByText(/1–100 of 5000/)).toBeTruthy();
  choose("Search quotes", "Q9999");
  expect(screen.getByText(/1–1 of 1 matches/)).toBeTruthy();
  click("More filters");
  vi.spyOn(window, "prompt").mockReturnValue("Collections");
  click("Save filters");
  click("Clear all");
  click("Collections");
  expect(screen.getByText(/1–100 of 5000/)).toBeTruthy();
  view.unmount();
  render(<View user="other" canSee={false} />);
  expect(screen.queryByText("Collections")).toBeNull();
  expect(screen.queryByText("Highest amount")).toBeNull();
});
it("filters creation dates in IST and handles inverted ranges", () => {
  expect(day("2026-12-19 18:30:00")).toBe("2026-12-20");
  render(<View />);
  click("More filters");
  choose("Created date · IST", "Today");
  expect(screen.getByText(/1–1 of 1 matches/)).toBeTruthy();
  choose("Created date · IST", "Custom");
  choose("From", "2026-12-20");
  choose("To", "2026-12-19");
  expect(screen.getByRole("alert")).toBeTruthy();
});
