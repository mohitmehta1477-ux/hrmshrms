import { it, expect, vi, beforeEach, afterEach } from "vitest";
import { runExtraAction } from "../../deploy/hostinger/mysql/account-extra.mjs";
const date = "2026-12-22",
  id = "11111111-1111-4111-8111-111111111111";
const row = { id, status: "present", version: null, start: null, end: null };
const record = {
  user_id: id,
  status: "present",
  stamp: "version",
  check_in: "09:00",
  check_out: "17:00",
};
const approval = {
  mode: "approve",
  date,
  rows: [{ ...row, version: "version", start: "09:00", end: "17:00" }],
};
const save = { mode: "save", date, rows: [row] };
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-22T08:00:00Z"));
});
afterEach(() => vi.useRealTimers());
function fixture(role = "hr_executive", saved: object[] = [], block = "") {
  const execute = vi.fn(async (sql: string, params: unknown[]) => {
    if (sql.includes("FROM hostinger_sessions")) return [[{ id: "hr" }]];
    if (sql.startsWith("SELECT role")) return [[{ role }]];
    if (sql.includes("FROM profiles p")) return block === "inactive" ? [[]] : [[{ id }]];
    if (sql.includes("FROM attendance")) return [saved];
    if (sql.includes("FROM salary_slips") && block === "closed") return [[{ user_id: id }]];
    if (sql.includes("FROM leave_requests") && block === "leave")
      return [[{ user_id: id, status: "approved" }]];
    if (sql.includes("FROM holidays") && block === "off") return [[{ id }]];
    if (sql.startsWith("UPDATE attendance")) return [{ affectedRows: params.length - 2 }];
    return [[]];
  });
  const c = {
    execute,
    beginTransaction: vi.fn(),
    commit: vi.fn(),
    rollback: vi.fn(),
    release: vi.fn(),
  };
  const pool = { execute, getConnection: async () => c };
  return {
    ...c,
    run: (data: object) => runExtraAction("hr-daily", { pool, token: "x".repeat(43), data }),
  };
}
it.each(["hr_executive", "hr_head", "super_admin"])(
  "allows %s to save and approve only today",
  async (role) => {
    const a = fixture(role);
    expect(await a.run(save)).toMatchObject({ body: { count: 1 } });
    expect(a.commit).toHaveBeenCalledOnce();
    const b = fixture(role, [record]);
    await b.run(approval);
    expect(b.execute).toHaveBeenCalledWith(
      expect.stringContaining("WHERE work_date=? AND approved_at IS NULL"),
      ["hr", date, id],
    );
  },
);
it.each(["team_head", "team_member", "sales_executive"])(
  "refuses %s on the server",
  async (role) => {
    const a = fixture(role);
    await expect(a.run(save)).rejects.toThrow("permission-denied");
    expect(a.beginTransaction).not.toHaveBeenCalled();
  },
);
it.each(["inactive", "closed", "leave", "off"])("rolls back %s", async (flag) => {
  const a = fixture("hr_head", [], flag);
  await expect(a.run(save)).rejects.toThrow();
  expect(a.rollback).toHaveBeenCalledOnce();
});
it("rejects changed dates, missing punches, stale edits and approved records", async () => {
  await expect(fixture().run({ ...save, date: "2026-12-21" })).rejects.toThrow("daily-stale");
  await expect(fixture("hr_head", [record]).run(save)).rejects.toThrow("daily-stale");
  await expect(
    fixture("hr_head", [{ ...record, check_out: null }]).run({
      ...approval,
      rows: [{ ...approval.rows[0], end: null }],
    }),
  ).rejects.toThrow("daily-stale");
  await expect(
    fixture("hr_head", [{ ...record, approved_at: "today" }]).run(approval),
  ).rejects.toThrow("daily-stale");
});
