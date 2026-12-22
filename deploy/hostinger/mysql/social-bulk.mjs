import { createHash } from "node:crypto";
import { saveBatch } from "./social-bulk-write.mjs";
import { z } from "zod";
import { withTransaction } from "./transaction.mjs";
import {
  socialScope,
  socialTeamMember,
  socialSqlDate,
  socialIso,
  socialNotify,
  socialBriefShape,
} from "./social.mjs";
import { dayEnd, monthRange } from "./social-rules.mjs";
import { readHrPolicy } from "./hr-payroll.mjs";

const schema = z
  .object({
    month: z.string().refine((v) => !!monthRange(v) && v >= "2000-01" && v < "9999-01"),
    title: socialBriefShape.title.max(175),
    category: socialBriefShape.category,
    workType: socialBriefShape.workType,
    instructions: socialBriefShape.instructions,
    priority: socialBriefShape.priority,
    assigneeId: z.string().uuid(),
    quantity: z.number().int().min(1).max(100),
    daily: z.number().int().min(1).max(100),
    weekdays: z.array(z.number().int().min(1).max(6)).min(1).max(6),
    confirm: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
  })
  .strict();
const base = schema.pick({ month: true, assigneeId: true });
const copySchema = base.extend({
  copy: z.array(z.string().uuid()).min(1).max(100),
  daily: schema.shape.daily,
  weekdays: schema.shape.weekdays,
  confirm: schema.shape.confirm,
});
async function previous(c, person, month, page = 0, ids = []) {
  const first = monthRange(month).start;
  const prior = new Date(first.getTime() - 86400000).toISOString().slice(0, 7);
  const [rows] = await c.execute(
    `SELECT t.id,t.title,t.category,t.priority,t.instructions,t.target,COALESCE(ty.work_type,'other') workType
    FROM hostinger_social_tasks t LEFT JOIN hostinger_social_task_types ty ON ty.task_id=t.id
    WHERE t.department_id=? AND t.assignee_id=? AND t.deadline>=? AND t.deadline<? ${ids.length ? "AND t.id IN (" + ids.map(() => "?").join(",") + ")" : ""} ORDER BY t.deadline,t.id LIMIT 101 OFFSET ${page * 100}`,
    [
      person.department_id,
      person.id,
      socialSqlDate(monthRange(prior).start),
      socialSqlDate(first),
      ...ids,
    ],
  );
  if (!rows.length) return { problem: "No tasks due in " + prior + " for this employee." };
  return {
    prior,
    more: rows.length > 100,
    page,
    rows: rows.slice(0, 100).map((r) => ({
      ...r,
      title: r.title.replace(/ · [0-9]{2}-[0-9]{2} · [0-9]+\/[0-9]+$/, ""),
      target: Number(r.target),
    })),
  };
}
const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function distribute(d, now, offs, holidays, leaves, load = new Map()) {
  const dates = [];
  for (let i = 1; i <= 31; i++) {
    const date = d.month + "-" + String(i).padStart(2, "0"),
      end = dayEnd(date);
    if (!end || end <= now) continue;
    const weekday = new Date(date + "T00:00:00Z").getUTCDay();
    if (
      !weekday ||
      !d.weekdays.includes(weekday) ||
      offs.includes(weekday) ||
      holidays.has(date) ||
      leaves.some((r) => r.start_date <= date && date <= r.end_date)
    )
      continue;
    dates.push(date);
  }

  const slots = dates.map((date) => ({ date, existing: load.get(date) ?? 0, count: 0 }));
  const capacity = slots.reduce((total, x) => total + Math.max(0, d.daily - x.existing), 0);
  if (capacity >= d.quantity) {
    // Fill the least busy days first. Space ties across the month.
    let left = d.quantity;
    while (left > 0) {
      const min = Math.min(...slots.map((x) => x.existing + x.count));
      const group = slots.filter((x) => x.existing + x.count === min);
      const take = Math.min(left, group.length);
      for (let i = 0; i < take; i++) group[Math.floor((i * group.length) / take)].count++;
      left -= take;
    }
  }
  const schedule = slots.filter((x) => x.count).map(({ date, count }) => ({ date, count }));
  return { days: dates.length, capacity, schedule, slots };
}
async function authorize(c, token, id) {
  const actor = await socialScope(c, token);
  if (!actor.manager || actor.id === id) throw Error("permission-denied");
  return { actor, person: await socialTeamMember(c, actor, id) };
}
export async function bulkMonth({ pool, token, data }, now = new Date()) {
  if (data?.mode === "previous") {
    const d = base
      .extend({ mode: z.literal("previous"), page: z.number().int().min(0).max(9999).default(0) })
      .parse(data);
    return withTransaction(pool, async (c) =>
      previous(c, (await authorize(c, token, d.assigneeId)).person, d.month, d.page),
    );
  }
  const { confirm, ...d } = (data?.copy ? copySchema : schema).parse(data);
  if (d.workType === "ad_campaign") d.category = "marketing";
  d.weekdays = [...new Set(d.weekdays)].toSorted((a, b) => a - b);
  return withTransaction(pool, async (c) => {
    const { actor, person } = await authorize(c, token, d.assigneeId);
    if (confirm) await c.execute("SELECT id FROM profiles WHERE id=? FOR UPDATE", [person.id]);
    let units;
    if (d.copy) {
      d.copy = d.copy.toSorted();
      const old = await previous(c, person, d.month, 0, d.copy);
      if (old.problem) return old;
      const ids = new Set(d.copy);
      const selected = old.rows.filter((r) => ids.has(r.id));
      if (selected.length !== d.copy.length)
        return { problem: "Source tasks changed. Reload previous month." };
      if (selected.reduce((n, r) => n + r.target, 0) > 100)
        return { problem: "Choose at most 100 units per batch." };
      units = selected.flatMap((r) => Array.from({ length: r.target }, () => r));
      d.quantity = units.length;
    } else {
      units = Array.from({ length: d.quantity }, () => ({
        title: d.title,
        category: d.category,
        priority: d.priority,
        instructions: d.instructions,
        workType: d.workType,
      }));
    }
    const range = monthRange(d.month);
    // Preview returns at most 31 rows. At confirmation use a current locking read
    // after the employee lock so a parallel assignment cannot reuse old capacity.
    const scopeSql =
      " FROM hostinger_social_tasks WHERE department_id=? AND assignee_id=? AND deadline>=? AND deadline<?";
    const [assigned] = await c.execute(
      confirm
        ? "SELECT deadline,target" + scopeSql + " FOR UPDATE"
        : "SELECT DATE_FORMAT(DATE_ADD(deadline, INTERVAL 330 MINUTE),'%Y-%m-%d') AS due_day,SUM(target) AS target" +
            scopeSql +
            " GROUP BY due_day",
      [person.department_id, person.id, socialSqlDate(range.start), socialSqlDate(range.end)],
    );
    const load = new Map();
    for (const row of assigned) {
      const date =
        row.due_day ??
        new Date(Date.parse(socialIso(row.deadline)) + 19800000).toISOString().slice(0, 10);
      load.set(date, (load.get(date) ?? 0) + Number(row.target));
    }
    const { weekOffs } = await readHrPolicy(c);
    const start = d.month + "-01",
      end = new Date(monthRange(d.month).end.getTime() + 19800000 - 1).toISOString().slice(0, 10);
    const [holidays] = await c.execute(
      "SELECT holiday_date FROM holidays WHERE holiday_date BETWEEN ? AND ?",
      [start, end],
    );
    const [leaves] = await c.execute(
      "SELECT start_date,end_date FROM leave_requests WHERE user_id=? AND status='approved' AND end_date>=? AND start_date<=?",
      [person.id, start, end],
    );
    const result = distribute(
      d,
      now,
      weekOffs,
      new Set(holidays.map((r) => r.holiday_date)),
      leaves,
      load,
    );
    const ref = hash(d),
      signature = hash([ref, actor.id, result.slots, d.copy ? units : null]);
    const [prev] = await c.execute(
      "SELECT id FROM ihe_growth_log WHERE kind='bulk-month' AND ref=?",
      [ref],
    );
    if (prev.length)
      return { problem: "This exact plan was already assigned. Check Monthly progress." };
    if (!confirm)
      return {
        ...result,
        signature,
        titles: result.schedule.length ? units.map((r) => r.title) : [],
      };
    if (confirm !== signature || !result.schedule.length)
      return { problem: "Dates or capacity changed. Preview again." };
    try {
      await c.execute("INSERT INTO ihe_growth_log(kind,ref,detail) VALUES('bulk-month',?,?)", [
        ref,
        d.month + " · " + d.quantity + " individual tasks",
      ]);
    } catch (error) {
      if (error.code === "ER_DUP_ENTRY")
        return { problem: "Already assigned. Check Monthly progress." };
      throw error;
    }
    const created = await saveBatch(c, actor, person, units, result.schedule, now);
    await socialNotify(
      c,
      person.id,
      "Work planned for " + d.month,
      created + " tasks assigned. Open My month to see your dates.",
    );
    return { created };
  });
}
