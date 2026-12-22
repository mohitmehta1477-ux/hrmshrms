import { it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TeamMonth } from "./TeamTools";
const today = "2026-12-22";
const data = {
  today,
  people: ["Anu", "Ravi", "Neha", "Sim", "Kiran", "Manu"].map((name) => ({ id: name, name })),
  weekOffs: [0],
  holidays: [],
  leaves: [{ user_id: "Neha", start_date: today, end_date: today, status: "approved" }],
  attendance: [
    { user_id: "Ravi", work_date: today, stamp: "1", check_in: "09:30", status: "present" },
    { user_id: "Sim", work_date: today, stamp: "2", status: "absent" },
    { user_id: "Manu", work_date: today, stamp: "3", status: "present", approved: 1 },
  ],
};
function setup(self = false) {
  const post = vi.fn();
  vi.stubGlobal("fetch", async (_url: string, options: RequestInit) => {
    if (typeof options.body !== "string") throw Error("Expected JSON");
    const body = JSON.parse(options.body);
    if (body.action === "hr-daily") {
      post(body.data);
      return Response.json({ count: body.data.rows.length });
    }
    return Response.json(self ? { ...data, people: data.people.slice(-1) } : data);
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TeamMonth period="2026-12-01" me="Manu" view="calendar" daily self={self} />
    </QueryClientProvider>,
  );
  return post;
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it("marks only empty staff, allows individual edits, and saves only reviewed changes", async () => {
  const post = setup();
  fireEvent.click(await screen.findByText("Mark All Present"));
  expect(screen.getByLabelText("Anu status")).toHaveValue("present");
  expect(screen.getByLabelText("Sim status")).toHaveValue("absent");
  expect(screen.getByLabelText("Ravi in")).toHaveValue("09:30");
  expect(screen.getByLabelText("Neha status")).toBeDisabled();
  expect(screen.getByLabelText("Manu status")).toBeDisabled();
  expect(screen.getByText("Approve Today (1)")).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Kiran status"), { target: { value: "half_day" } });
  fireEvent.change(screen.getByLabelText("Anu in"), { target: { value: "10:00" } });
  fireEvent.click(screen.getByText("Save All (2)"));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith({
      date: today,
      mode: "save",
      rows: [
        expect.objectContaining({ id: "Anu", start: "10:00", status: "present" }),
        expect.objectContaining({ id: "Kiran", status: "half_day" }),
      ],
    }),
  );
});
it("approves saved records only after confirmation and skips an open punch", async () => {
  const post = setup();
  vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  const approve = await screen.findByText("Approve Today (1)");
  fireEvent.click(approve);
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(approve);
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith({
      date: today,
      mode: "approve",
      rows: [expect.objectContaining({ id: "Sim", version: "2" })],
    }),
  );
});
it("shows personal approval status without bulk actions", async () => {
  setup(true);
  await screen.findByText("Approved");
  expect(screen.queryByText("Mark All Present")).toBeNull();
});
