import { it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BulkMonth } from "./BulkMonth";
it("previews before assigning, invalidates edited dates and confirms only once", async () => {
  const done = vi.fn();
  const send = vi.fn().mockImplementation(async () =>
    Response.json({
      days: 20,
      capacity: 40,
      schedule: [{ date: "2027-01-04", count: 1 }],
      signature: "token",
    }),
  );
  vi.stubGlobal("fetch", send);
  try {
    show(done);
    fireEvent.change(screen.getByLabelText("Task title"), { target: { value: "Kitchen" } });
    fireEvent.change(screen.getByLabelText("Instructions for every task"), {
      target: { value: "Video" },
    });
    fireEvent.change(screen.getByLabelText("New tasks this month"), { target: { value: "1" } });
    fireEvent.click(screen.getByText("Preview dates"));
    await screen.findByText("Assign 1 task");
    fireEvent.click(screen.getByLabelText("Sat"));
    fireEvent.click(screen.getByText("Preview dates"));
    await screen.findByText("Assign 1 task");
    send.mockImplementationOnce(async () => Response.json({ created: 1 }));
    fireEvent.click(screen.getByText("Assign 1 task"));
    await waitFor(() => expect(done).toHaveBeenCalledWith("2027-01", "emp"));
    expect(send).toHaveBeenCalledTimes(3);
  } finally {
    vi.unstubAllGlobals();
  }
});

function show(done: (month: string, person: string) => Promise<void>) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <BulkMonth
        board={{
          userId: "manager",
          canManage: true,
          isHead: false,
          isSuperAdmin: false,
          tasks: [],
          people: [
            {
              id: "emp",
              name: "Editor",
              designation: "Editor",
              departmentId: "d",
              department: "Social",
            },
          ],
          employeePerformance: [],
          performance: {
            completion: 0,
            onTime: 0,
            quality: 0,
            firstApproval: 0,
            target: 0,
            total: 0,
          },
        }}
        month="2027-01"
        person="emp"
        done={done}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByText("Monthly bulk assignment"));
  expect(screen.queryByText("AI content planner")).toBeNull();
}
it("copies selected briefs only and shows workload before assigning", async () => {
  const send = vi
    .fn()
    .mockImplementationOnce(async () =>
      Response.json({
        prior: "2026-12",
        rows: [
          { id: "one", title: "Lighting", target: 2 },
          { id: "two", title: "Tiles", target: 1 },
        ],
      }),
    )
    .mockImplementationOnce(async () =>
      Response.json({
        days: 2,
        capacity: 3,
        schedule: [{ date: "2027-01-02", count: 1 }],
        slots: [{ date: "2027-01-02", count: 1, existing: 1 }],
        titles: ["Tiles"],
        signature: "test",
      }),
    );
  vi.stubGlobal("fetch", send);
  try {
    show(vi.fn());
    fireEvent.click(screen.getByText("Copy previous month"));
    fireEvent.click(screen.getByText("Load previous month"));
    fireEvent.click(await screen.findByRole("checkbox", { name: /Lighting/ }));
    fireEvent.click(screen.getByText("Preview dates"));
    await screen.findByText("Assign 1 task");
    expect(screen.getByText(/1 existing/)).toBeDefined();
    expect(send.mock.calls[1]?.[1].body).toContain('"copy":["two"]');
  } finally {
    vi.unstubAllGlobals();
  }
});
