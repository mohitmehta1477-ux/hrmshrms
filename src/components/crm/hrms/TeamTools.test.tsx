import { it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClientProvider, QueryClient } from "@tanstack/react-query";
import { TeamMonth, Checklist, DocumentExpiry } from "./TeamTools";
it("distinguishes scheduled work, pending leave, approved leave and holidays at phone width", async () => {
  vi.stubGlobal("fetch", async () =>
    Response.json({
      people: [
        { id: "a", name: "Asha" },
        { id: "b", name: "Bob" },
      ],
      today: "2027-02-01",
      weekOffs: [0],
      attendance: [],
      holidays: [{ dateKey: "2027-02-03", title: "Holiday" }],
      leaves: [
        { user_id: "a", start_date: "2027-02-01", end_date: "2027-02-01", status: "approved" },
        { user_id: "b", start_date: "2027-02-02", end_date: "2027-02-02", status: "pending" },
      ],
    }),
  );
  try {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <div style={{ width: 350 }}>
          <TeamMonth period="2027-02-01" view="calendar" me="x" />
        </div>
      </QueryClientProvider>,
    );
    await screen.findByText("On leave");
    expect(screen.getByText("Not marked")).toBeDefined();
    expect(screen.getByLabelText("2027-02-02 Upcoming").textContent).toBe("2");
    fireEvent.click(screen.getByText("Leave planning"));
    fireEvent.click(screen.getByLabelText("2027-02-02 1 available"));
    expect(screen.getByText("Pending leave")).toBeDefined();
    expect(screen.getByLabelText("2027-02-03 Holiday")).toBeDefined();
  } finally {
    vi.unstubAllGlobals();
  }
});
it("employee sees expiry without an edit control", () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DocumentExpiry id="a" expires="2001-01-01" manage={false} />
    </QueryClientProvider>,
  );
  expect(screen.getByText(/Expired/)).toBeDefined();
  expect(screen.queryByLabelText("Document expiry")).toBeNull();
});
it("HR can switch to exit and record completion", async () => {
  vi.stubGlobal("fetch", async (_url: string, options: { body: string }) => {
    const body = options.body;
    return Response.json(
      body.includes('"change"')
        ? {
            items: [
              { phase: "exit", item: "access", done: 1, actor: "HR", stamp: "2027-01-01 10:00:00" },
            ],
          }
        : body.includes('"user"')
          ? { items: [] }
          : {
              people: [{ id: "a", name: "Editor", active: 1 }],
              steps: { exit: { access: "Return keys" } },
            },
    );
  });
  try {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Checklist me="hr" />
      </QueryClientProvider>,
    );
    await screen.findByText("Editor");
    fireEvent.change(screen.getByLabelText("Checklist employee"), { target: { value: "a" } });
    fireEvent.click(screen.getByText("Exit"));
    fireEvent.click(await screen.findByLabelText("Return keys"));
    await screen.findByText("1 of 1 complete");
  } finally {
    vi.unstubAllGlobals();
  }
});
it("counts only marked present staff and shows punches, WFH, half days and missing marks separately", async () => {
  const people = Array.from({ length: 15 }, (_, i) => ({ id: String(i), name: "Employee " + i }));
  const attendance = [
    ...Array(10).fill("present"),
    "work_from_home",
    "half_day",
    "absent",
    "leave",
  ].map((status, i) => ({
    user_id: String(i),
    work_date: "2026-12-22",
    status,
    check_in: i === 0 ? "09:15:00" : null,
    check_out: i === 0 ? "18:30:00" : null,
  }));
  vi.stubGlobal("fetch", async () =>
    Response.json({
      people,
      today: "2026-12-22",
      weekOffs: [0],
      attendance,
      holidays: [],
      leaves: [],
    }),
  );
  try {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TeamMonth period="2026-12-01" view="calendar" me="hr" />
      </QueryClientProvider>,
    );
    await screen.findByText("2026-12-22 · 10/15 present");
    for (const label of [
      "Present · 10",
      "WFH · 1",
      "Half day · 1",
      "Absent · 1",
      "Not marked · 1",
      "On leave · 1",
      "In 09:15",
      "Out 18:30",
    ])
      expect(screen.getByText(label)).toBeDefined();
    expect(screen.queryByText("Scheduled")).toBeNull();
    expect(screen.getByLabelText("2026-12-20 Weekly off").textContent).toContain("Off");
    fireEvent.click(screen.getByLabelText("2026-12-21 0 present"));
    expect(screen.getByText("Not marked · 15")).toBeDefined();
    fireEvent.click(screen.getByLabelText("2026-12-23 Upcoming"));
    expect(screen.queryByText("Not marked · 15")).toBeNull();
    fireEvent.click(screen.getByText("Leave planning"));
    expect(screen.getByText("2026-12-23 · 15/15 available")).toBeDefined();
    expect(screen.getByLabelText("2026-12-21 0 available")).toBeDefined();
    fireEvent.click(screen.getByText("Attendance"));
    expect(screen.queryByText("Scheduled")).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});
