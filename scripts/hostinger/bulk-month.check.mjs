// Run with node --import tsx --test scripts/hostinger/bulk-month.check.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { bulkMonth, distribute } from "../../deploy/hostinger/mysql/social-bulk.mjs";
const now = new Date("2026-12-20T00:00:00Z");
const data = {
  month: "2027-01",
  quantity: 60,
  daily: 3,
  weekdays: [1, 2, 3, 4, 5, 6],
  title: "Kitchen Reel",
  instructions: "Final edit",
  assigneeId: "10101010-1234-4123-8123-123456789abc",
  category: "social_media",
  priority: "medium",
  workType: "reels",
};
function fake({ manager = true, report = true, fail = false } = {}) {
  const writes = [],
    holidays = [{ holiday_date: "2027-01-26" }];
  const load = [],
    previous = [];
  const c = {
    async execute(sql, args) {
      if (sql.startsWith("SELECT id FROM profiles WHERE id=")) return [[{ id: data.assigneeId }]];
      if (sql.startsWith("SELECT DATE_FORMAT"))
        return [
          load.map((r) => ({
            due_day: new Date(Date.parse(r.deadline.replace(" ", "T") + "Z") + 19800000)
              .toISOString()
              .slice(0, 10),
            target: r.target,
          })),
        ];
      if (sql.startsWith("SELECT deadline,target")) return [load];
      if (sql.startsWith("SELECT t.id,t.title")) {
        assert.equal(args[2], "2026-11-30 18:30:00.000");
        assert.equal(args[3], "2026-12-31 18:30:00.000");
        return [previous];
      }
      if (sql.includes("FROM hostinger_sessions")) return [[{ id: "boss" }]];
      if (sql.startsWith("SELECT role")) return [[{ role: "team_member" }]];
      if (sql.includes("FROM app_settings"))
        return [[{ value: args[0] === "hr_policy" ? { weekOffs: [0, 6] } : { id: "dep" } }]];
      if (sql.includes("FROM departments")) return [[{ id: "dep", head_id: "head" }]];
      if (sql.startsWith("SELECT department_id"))
        return [[{ department_id: "dep", designation_id: "a", is_active: 1 }]];
      if (sql.includes("FROM designations")) return [manager ? [{}] : []];
      if (sql.startsWith("SELECT id,manager_id"))
        return [[{ id: data.assigneeId, manager_id: report ? "boss" : "other" }]];
      if (sql.startsWith("SELECT p.id")) return [[{ id: data.assigneeId, department_id: "dep" }]];
      if (sql.includes("FROM holidays")) return [holidays];
      if (sql.includes("FROM leave_requests"))
        return [[{ start_date: "2027-01-04", end_date: "2027-01-04" }]];
      if (sql.includes("FROM ihe_growth_log"))
        return [writes.filter((x) => x.sql.includes("ihe_growth_log"))];
      if (sql.startsWith("INSERT INTO ")) {
        if (fail && writes.length === 8) throw Error("simulated failure");
        writes.push({ sql, args });
        return [{}];
      }
      throw Error(sql);
    },
    beginTransaction() {
      this.previous = writes.length;
    },
    commit() {},
    rollback() {
      writes.splice(this.previous);
    },
    release() {},
  };
  const run = (patch = {}) =>
    bulkMonth(
      {
        pool: { getConnection: async () => c },
        token: "a".repeat(43),
        data:
          patch.mode || patch.copy
            ? { month: data.month, assigneeId: data.assigneeId, ...patch }
            : { ...data, daily: 4, ...patch },
      },
      now,
    );
  return {
    run,
    writes,
    holidays,
    load,
    previous,
    pool: { execute: (sql, args) => c.execute(sql, args), getConnection: async () => c },
  };
}
await test("60 tasks across 25 working days, no Sunday or holiday", () => {
  const r = distribute(data, now, [0], new Set(["2027-01-26"]), []);
  assert.equal(r.days, 25);
  assert.equal(
    r.schedule.reduce((sum, x) => sum + x.count, 0),
    60,
  );
  assert.ok(
    r.schedule.every(
      (x) => x.count <= 3 && new Date(x.date).getUTCDay() !== 0 && x.date !== "2027-01-26",
    ),
  );
});
await test("never truncates 60 to 50", () => {
  const result = distribute({ ...data, daily: 2 }, now, [], new Set(["2027-01-26"]), []);
  assert.equal(result.capacity, 50);
  assert.deepEqual(result.schedule, []);
});
await test("IST month boundary and leap year", () => {
  const r = distribute(
    { ...data, month: "2028-02", quantity: 1 },
    new Date("2028-02-28T18:30:00Z"),
    [],
    new Set(),
    [],
  );
  assert.deepEqual(r.schedule, [{ date: "2028-02-29", count: 1 }]);
});
await test("preview reads only, excludes leave and Saturday, assigns separately, one notification and retry deduplication", async () => {
  const { run, writes } = fake();
  const p = await run();
  assert.equal(writes.length, 0);
  assert.equal(p.days, 19);
  assert.ok(!p.schedule.some((x) => x.date === "2027-01-04"));
  assert.equal((await run({ confirm: p.signature })).created, 60);
  const batches = writes.filter((x) => x.sql.startsWith("INSERT INTO hostinger_social_tasks "));
  assert.equal(batches.length, 3);
  const tasks = batches.flatMap((x) =>
    Array.from({ length: x.args.length / 11 }, (_, i) => ({
      args: x.args.slice(i * 11, i * 11 + 11),
    })),
  );
  assert.equal(new Set(tasks.map((x) => x.args[4])).size, 60);
  assert.ok(tasks.every((x) => x.args.at(-1) === 1 && x.args[9].endsWith("18:29:59.000")));
  assert.equal(writes.filter((x) => x.sql.startsWith("INSERT INTO notifications")).length, 1);
  assert.match((await run({ confirm: p.signature })).problem, /already/);
});
await test("outside reporting line and non-manager refused", async () => {
  for (const options of [{ manager: false }, { report: false }])
    await assert.rejects(fake(options).run(), /permission-denied/);
});
await test("changed leave calendar invalidates preview", async () => {
  const { run, holidays, writes } = fake();
  const p = await run();
  holidays.push({ holiday_date: "2027-01-05" });
  assert.match((await run({ confirm: p.signature })).problem, /Preview/);
  assert.equal(writes.length, 0);
});
await test("partial failures roll back", async () => {
  const { run, writes } = fake({ fail: true });
  const p = await run();
  await assert.rejects(run({ confirm: p.signature }), /simulated/);
  assert.equal(writes.length, 0);
});
await test("reject invalid quantities and empty working days", async () => {
  for (const patch of [{ quantity: 101 }, { daily: 0 }, { weekdays: [] }, { month: "2027-13" }])
    await assert.rejects(fake().run(patch));
});
await test("existing targets consume daily capacity and invalidate stale confirmation", async () => {
  const { load, run, writes } = fake();
  const p = await run();
  load.push(
    { deadline: "2027-01-04 18:30:00.000", target: 2 },
    { deadline: "2027-01-05 11:00:00.000", target: 1 },
  );
  assert.match((await run({ confirm: p.signature })).problem, /Preview/);
  assert.equal(writes.length, 0);
  const next = await run();
  assert.equal(next.capacity, p.capacity - 3);
  assert.equal(next.slots.find((x) => x.date === "2027-01-05").existing, 3);
  assert.ok(next.slots.every((x) => x.existing + x.count <= 4));
});
await test("December into January copy keeps approved brief only, strips numbering and splits targets", async () => {
  const { run, previous, writes } = fake();
  const id = "12345678-beef-4123-8123-123456789abc";
  previous.push({
    id,
    title: "Cabinet · 12-05 · 2/3",
    target: 2,
    category: "marketing",
    priority: "high",
    workType: "graphic_design",
    instructions: "Make images",
  });
  const old = await run({ mode: "previous" });
  assert.equal(old.prior, "2026-12");
  assert.equal(old.rows[0].title, "Cabinet");
  const input = { copy: [id], daily: 2, weekdays: [1, 2, 3, 4, 5] };
  const p = await run(input);
  assert.equal(writes.length, 0);
  assert.equal((await run({ ...input, confirm: p.signature })).created, 2);
  const row = writes.find((x) => x.sql.startsWith("INSERT INTO hostinger_social_tasks "));
  assert.deepEqual(row.args.slice(5, 8), ["marketing", "high", "Make images"]);
  assert.equal(row.args.length, 22);
  assert.ok(!row.sql.includes("status"));
});
await test("no access to other employees’ source tasks or invented IDs", async () => {
  await assert.rejects(fake({ report: false }).run({ mode: "previous" }), /permission-denied/);
  const { run, previous } = fake();
  previous.push({ id: "other", title: "Kitchen", target: 1 });
  assert.match(
    (await run({ copy: [data.assigneeId], daily: 3, weekdays: [1] })).problem,
    /changed/,
  );
});
await test("100 tasks take four chunks and four inserts per chunk plus log and notification", async () => {
  const { run, writes } = fake();
  const input = { quantity: 100, daily: 6 };
  const p = await run(input);
  assert.equal((await run({ ...input, confirm: p.signature })).created, 100);
  assert.equal(writes.length, 18);
  for (const w of writes) assert.equal(w.args.length, w.sql.split("?").length - 1);
});
await test("real account handler accepts large Hindi previews only for the planner and enforces login", async () => {
  const { createAccountHandler } = await import("../../deploy/hostinger/mysql/account-handler.mjs");
  const { pool, writes } = fake();
  const origin = "https://crm.example.invalid";
  const handler = createAccountHandler({ pool, origin, consumeRateLimit: async () => true });
  const request = (action, login = true) =>
    handler(
      new Request(origin + "/api/hostinger/account", {
        method: "POST",
        headers: {
          origin,
          "content-type": "application/json",
          "x-crm-upload": "social",
          cookie: login ? "__Host-crm_session=" + "a".repeat(43) : "",
        },
        body: JSON.stringify({
          action,
          data: {
            ...data,
            month: "2099-01",
            daily: 8,
            instructions: "रसोई में स्टोरेज ".repeat(450),
          },
        }),
      }),
    );
  assert.equal((await request("social-bulk-month", false)).status, 401);
  assert.equal((await request("team")).status, 400);
  const reply = await request("social-bulk-month");
  assert.equal(reply.status, 200);
  assert.equal((await reply.json()).titles.length, 60);
  assert.equal(writes.length, 0);
});
await test("distribution stays within capacity for varied demand and prebooked days", () => {
  for (let i = 1; i <= 100; i++) {
    const load = new Map(
      Array.from({ length: 31 }, (_, j) => [
        "2027-01-" + String(j + 1).padStart(2, "0"),
        (i + j) % 6,
      ]),
    );
    const plan = distribute({ ...data, daily: 5, quantity: i }, now, [], new Set(), [], load);
    assert.equal(
      plan.schedule.reduce((n, x) => n + x.count, 0),
      plan.capacity >= i ? i : 0,
    );
    assert.ok(plan.slots.every((r) => r.count + r.existing <= 5));
  }
});
await test("concurrent plans serialize on the employee and the second stale plan cannot write", async () => {
  const shared = [];
  let gate = Promise.resolve();
  const create = async (title) => {
    const { pool, writes, load } = fake();
    const original = await pool.getConnection();
    let unlock;
    const c = {
      ...original,
      async execute(sql, args) {
        if (sql.startsWith("SELECT id FROM profiles WHERE id=")) {
          assert.match(sql, /FOR UPDATE/);
          const prior = gate;
          gate = new Promise((resolve) => {
            unlock = resolve;
          });
          await prior;
          load.push(...shared);
        }
        return original.execute(sql, args);
      },
      commit() {
        for (const row of writes.filter((w) =>
          w.sql.startsWith("INSERT INTO hostinger_social_tasks "),
        ))
          shared.push({ deadline: row.args[9], target: 1 });
        unlock?.();
      },
    };
    const run = (confirm) =>
      bulkMonth(
        {
          pool: { getConnection: async () => c },
          token: "a".repeat(43),
          data: { ...data, title, daily: 1, quantity: 1, confirm },
        },
        now,
      );
    const p = await run(undefined);
    return () => run(p.signature);
  };
  const first = await create("Kitchen A"),
    second = await create("Kitchen B");
  const results = await Promise.all([first(), second()]);
  assert.equal(shared.length, 1);
  assert.equal(results.filter((r) => r.created === 1).length, 1);
  assert.ok(results.some((r) => r.problem?.includes("Preview")));
});
await test("retired planner requests cannot generate or assign anything", async () => {
  const { run, writes } = fake();
  await assert.rejects(run({ mode: "ideas" }));
  await assert.rejects(run({ topics: ["Kitchen"] }));
  assert.equal(writes.length, 0);
});
