import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checklist,
  changeExpiry,
  teamMonth,
  expiryJob,
  nextNotice,
  validExpiry,
} from "../../deploy/hostinger/mysql/hr-team.mjs";
import { operations, recordRuns } from "../../deploy/hostinger/mysql/operations.mjs";
import { cleanSocialUploads } from "../../deploy/hostinger/mysql/social-media.mjs";
const id = "11111111-1111-4111-8111-111111111111",
  token = "x".repeat(43);
function mock(role = "hr_executive") {
  const calls = [];
  let due = "2026-12-02";
  const c = {
    async execute(sql, args = []) {
      calls.push({ sql, args });
      assert.equal(sql.split("?").length - 1, args.length, sql);
      if (sql.includes("FROM hostinger_sessions")) return [[{ id }]];
      if (sql.startsWith("SELECT role")) return [[{ role }]];
      if (sql.startsWith("SELECT p.id, p.manager_id"))
        return [[{ id }, { id: "child", manager_id: id }, { id: "foreign" }]];
      if (sql.startsWith("SELECT id FROM departments")) return [[]];
      if (sql.startsWith("SELECT p.id,p.full_name name,p.joined_on"))
        return [[{ id, name: "Test" }]];
      if (
        sql.startsWith("SELECT p.id FROM profiles") ||
        sql.startsWith("SELECT id FROM employee_documents")
      )
        return [[{ id }]];
      if (sql.startsWith("SELECT s.phase")) return [[]];
      if (sql.startsWith("SELECT e.document_id"))
        return [
          due && due <= args[0]
            ? [
                {
                  document_id: id,
                  expires: "2027-01-01",
                  user_id: id,
                  title: "License",
                  full_name: "Test",
                },
              ]
            : [],
        ];
      if (sql.startsWith("SELECT DISTINCT r.user_id"))
        return [[{ user_id: id }, { user_id: "hr" }]];
      if (sql.startsWith("UPDATE ihe_hr_expiry")) due = args[0];
      if (sql.startsWith("SELECT user_id,SUM"))
        return [[{ user_id: id, daysWorked: "1.5", unapproved: 1 }]];
      if (sql.startsWith("SELECT assigned_to")) return [[{ user_id: id, total: 3, done: 2 }]];
      if (sql.startsWith("SELECT assignee_id"))
        return [
          [
            { user_id: id, total: 2, status: "approved" },
            { user_id: id, total: 1, status: "submitted" },
          ],
        ];
      if (sql.startsWith("SELECT")) return [[]];
      return [{}];
    },
    beginTransaction() {},
    commit() {},
    rollback() {},
    release() {},
  };
  return {
    calls,
    token,
    pool: { getConnection: async () => c, execute: (sql, args) => c.execute(sql, args) },
  };
}
await test("non-HR denied lifecycle and expiry edits", async () => {
  const x = mock("team_head");
  await assert.rejects(checklist({ ...x, data: {} }), /permission-denied/);
  await assert.rejects(changeExpiry({ ...x, data: { id, expires: null } }), /permission-denied/);
});
await test("HR onboarding and exit changes audited, no account or payroll edits", async () => {
  const x = mock();
  for (const phase of ["onboarding", "exit"])
    await checklist({ ...x, data: { user: id, change: { phase, item: "access", done: true } } });
  assert.equal(x.calls.filter((r) => r.sql.includes("INSERT INTO audit_logs")).length, 2);
  assert.ok(!x.calls.some((r) => /UPDATE profiles|salary_slips/.test(r.sql)));
  await assert.rejects(
    checklist({ ...x, data: { user: id, change: { phase: "exit", item: "unknown", done: true } } }),
  );
});
await test("expiry validates actual dates and schedules first reminder", async () => {
  const x = mock();
  assert.equal(validExpiry.safeParse("2027-02-29").success, false);
  await changeExpiry({ ...x, data: { id, expires: "2027-01-01" } });
  assert.equal(
    x.calls.find((r) => r.sql.startsWith("INSERT INTO ihe_hr_expiry")).args[2],
    "2026-12-02",
  );
  assert.equal(nextNotice("2027-01-01", "2026-12-30"), "2026-12-31");
});
await test("30,7,1,0 day reminders once each to owner and HR, no repeated bell", async () => {
  const x = mock();
  for (const date of ["2026-12-02", "2026-12-25", "2026-12-31", "2027-01-01"]) {
    assert.equal(await expiryJob(x.pool, date), 1);
    assert.equal(await expiryJob(x.pool, date), 0);
  }
  const notices = x.calls.filter((r) => r.sql.startsWith("INSERT INTO notifications"));
  assert.equal(notices.length, 4);
  assert.equal(notices[0].args.length, 10);
});
await test("calendar uses downline and returns no leave reasons", async () => {
  const x = mock("team_member");
  await teamMonth({ ...x, data: { period: "2027-02-01", view: "calendar" } });
  const people = x.calls.find((r) => r.sql.includes("p.joined_on"));
  assert.ok(people.args.includes("child") && !people.args.includes("foreign"));
  assert.ok(!x.calls.some((r) => r.sql.includes("reason")));
});
await test("self report counts approved social and done project tasks only", async () => {
  const x = mock();
  const report = await teamMonth({
    ...x,
    data: { period: "2027-01-01", view: "performance", self: true },
  });
  const r = report.people[0];
  assert.deepEqual([r.days, r.done, r.total, r.pending], [1.5, 4, 6, 1]);
  assert.ok(x.calls.find((row) => row.sql.includes("p.joined_on")).sql.includes("p.id=?"));
});
await test("cleanup Super Admin and confirmation required", async () => {
  await assert.rejects(
    operations({ ...mock(), data: { op: "cleanup", confirm: "CLEAN" } }),
    /permission-denied/,
  );
  await assert.rejects(operations({ ...mock("super_admin"), data: { op: "cleanup" } }));
});
await test("stale upload active again is never removed", async () => {
  const db = {
    async execute(sql) {
      if (sql.startsWith("SELECT")) return [[{ id: "resumed" }]];
      assert.match(sql, /updated_at < TIMESTAMPADD/);
      return [{ affectedRows: 0 }];
    },
  };
  assert.equal((await cleanSocialUploads(db)).expired, 0);
});
await test("monitor records all checks in one statement", async () => {
  const x = mock();
  await recordRuns(x.pool, { Publishing: true, Reminders: false });
  assert.equal(x.calls.length, 1);
  assert.equal(x.calls[0].args.at(-1), 1);
});
