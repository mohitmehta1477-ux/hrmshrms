import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  staff,
  visibleFilter,
  STAFF,
  isHr,
  day,
  indiaNow,
  marks,
  uuid,
  usersWithRoles,
  monthEnd,
} from "./hr-shared.mjs";
import { withTransaction } from "./transaction.mjs";
import { readHrPolicy } from "./hr-payroll.mjs";
import { monthRange, workDone } from "./social-rules.mjs";
import { socialSqlDate } from "./social.mjs";

const steps = {
  onboarding: {
    identity: "Verify joining documents",
    offer: "Signed offer and joining date",
    team: "Set designation and reporting manager",
    access: "Issue CRM and email access",
    equipment: "Issue equipment",
    induction: "Complete orientation and policy briefing",
    setup: "Check shift and payroll setup",
  },
  exit: {
    notice: "Confirm last working day",
    handover: "Reassign tasks and complete handover",
    equipment: "Collect equipment",
    access: "Revoke account and device access",
    settle: "Confirm final settlement",
    letter: "Issue exit documents",
  },
};
const employee =
  "EXISTS(SELECT 1 FROM user_roles ur WHERE ur.user_id=p.id AND ur.role IN (" +
  marks(STAFF.length) +
  "))";
function hrOnly(a) {
  if (!isHr(a)) throw Error("permission-denied");
}
const dateOK = (v) =>
  /^([2-9][0-9]{3})-(0[1-9]|1[0-2])-[0-3][0-9]$/.test(v) &&
  Number.isFinite(Date.parse(v)) &&
  new Date(v).toISOString().slice(0, 10) === v;
export const validExpiry = z.string().refine(dateOK);
const audit = (c, a, id, type, item, value) =>
  c.execute(
    "INSERT INTO audit_logs (id,actor_id,entity_type,entity_id,entity_label,action,field_name,new_value) VALUES (?,?,?,?,?,'update',?,?)",
    [randomUUID(), a.id, type, id, type, item, JSON.stringify(value)],
  );
export async function checklist({ pool, token, data }) {
  const d = z
    .object({
      user: uuid.optional(),
      change: z
        .object({ phase: z.enum(["onboarding", "exit"]), item: z.string(), done: z.boolean() })
        .strict()
        .optional(),
    })
    .strict()
    .parse(data);
  return withTransaction(pool, async (c) => {
    const a = await staff(c, token);
    hrOnly(a);
    if (!d.user) {
      if (d.change) throw Error("permission-denied");
      const [people] = await c.execute(
        "SELECT p.id,p.full_name name,p.employee_code code,p.is_active active FROM profiles p WHERE " +
          employee +
          " ORDER BY p.is_active DESC,p.full_name",
        STAFF,
      );
      return { people, steps };
    }
    const [who] = await c.execute(
      "SELECT p.id FROM profiles p WHERE p.id=? AND " + employee + (d.change ? " FOR UPDATE" : ""),
      [d.user, ...STAFF],
    );
    if (!who.length) throw Error("permission-denied");
    if (d.change) {
      const { phase, item, done } = d.change;
      if (!Object.hasOwn(steps[phase], item)) throw Error("permission-denied");
      await c.execute(
        "INSERT INTO ihe_hr_steps(user_id,phase,item,done,changed_by,changed_at) VALUES(?,?,?,?,?,UTC_TIMESTAMP(6)) ON DUPLICATE KEY UPDATE done=VALUES(done),changed_by=VALUES(changed_by),changed_at=VALUES(changed_at)",
        [d.user, phase, item, Number(done), a.id],
      );
      await audit(c, a, d.user, "hr_checklist", phase + "." + item, done);
    }
    const [items] = await c.execute(
      "SELECT s.phase,s.item,s.done,p.full_name actor,s.changed_at stamp FROM ihe_hr_steps s LEFT JOIN profiles p ON p.id=s.changed_by WHERE s.user_id=?",
      [d.user],
    );
    return { items };
  });
}
const shift = (date, n) => new Date(Date.parse(date) + n * 86400000).toISOString().slice(0, 10);
export async function putExpiry(c, a, id, date) {
  hrOnly(a);
  if (date)
    await c.execute(
      "INSERT INTO ihe_hr_expiry(document_id,expires,next_notice,updated_by) VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE next_notice=IF(expires=VALUES(expires),next_notice,VALUES(next_notice)),expires=VALUES(expires),updated_by=VALUES(updated_by)",
      [id, date, shift(date, -30), a.id],
    );
  else await c.execute("DELETE FROM ihe_hr_expiry WHERE document_id=?", [id]);
  await audit(c, a, id, "document_expiry", "expires", date);
}
export async function changeExpiry({ pool, token, data }) {
  const d = z.object({ id: uuid, expires: validExpiry.nullable() }).strict().parse(data);
  return withTransaction(pool, async (c) => {
    const a = await staff(c, token);
    hrOnly(a);
    const [rows] = await c.execute("SELECT id FROM employee_documents WHERE id=? FOR UPDATE", [
      d.id,
    ]);
    if (!rows.length) throw Error("permission-denied");
    await putExpiry(c, a, d.id, d.expires);
    return { ok: true };
  });
}
// One reminder per applicable window. On recovery skip missed windows.
export function nextNotice(expiry, today) {
  return [7, 1, 0].map((n) => shift(expiry, -n)).find((x) => x > today) ?? null;
}
export async function expiryJob(pool, today = indiaNow().today) {
  return withTransaction(pool, async (c) => {
    const [due] = await c.execute(
      "SELECT e.document_id,e.expires,d.user_id,d.title,p.full_name FROM ihe_hr_expiry e JOIN employee_documents d ON d.id=e.document_id JOIN profiles p ON p.id=d.user_id WHERE e.next_notice<=? AND p.is_active=1 ORDER BY e.next_notice,e.document_id LIMIT 40 FOR UPDATE",
      [today],
    );
    if (!due.length) return 0;
    const recipients = await usersWithRoles(c, ["hr_head", "hr_executive", "super_admin"]);
    for (const r of due) {
      const expiry = day(r.expires);
      const title =
        expiry < today
          ? "Document expired"
          : expiry === today
            ? "Document expires today"
            : "Document expiry reminder";
      const ids = [...new Set([...recipients, r.user_id])];
      await c.execute(
        "INSERT INTO notifications(id,user_id,title,body,link,is_read) VALUES " +
          ids.map(() => "(?,?,?,?,?,0)").join(","),
        ids.flatMap((id) => [
          randomUUID(),
          id,
          title,
          (r.full_name + " · " + r.title).slice(0, 180) + " · " + expiry,
          id === r.user_id ? "/my-hr" : "/hrms",
        ]),
      );
      await c.execute("UPDATE ihe_hr_expiry SET next_notice=? WHERE document_id=?", [
        nextNotice(expiry, today),
        r.document_id,
      ]);
    }
    return due.length;
  });
}
export async function teamMonth({ pool, token, data }) {
  const { period, view, self } = z
    .object({
      period: z.string().refine((v) => dateOK(v) && v.endsWith("-01")),
      view: z.enum(["calendar", "performance"]),
      self: z.boolean().default(false),
    })
    .strict()
    .parse(data);
  const a = await staff(pool, token),
    scope = self ? { sql: "p.id=?", params: [a.id] } : await visibleFilter(pool, a, "p.id");
  const [people] = await pool.execute(
    "SELECT p.id,p.full_name name,p.joined_on joined,d.name team FROM profiles p LEFT JOIN departments d ON d.id=p.department_id WHERE p.is_active=1 AND " +
      employee +
      " AND " +
      scope.sql +
      " ORDER BY p.full_name,p.id",
    [...STAFF, ...scope.params],
  );
  const end = monthEnd(period),
    ids = people.map((p) => p.id);
  const result = {
    people: people.map((r) => ({ ...r, joined: day(r.joined) })),
    today: indiaNow().today,
  };
  const filter = marks(ids.length) || "NULL";
  if (view === "calendar") {
    const { weekOffs } = await readHrPolicy(pool);
    const [holidays] = await pool.execute(
      "SELECT holiday_date dateKey,title FROM holidays WHERE holiday_date>=? AND holiday_date<?",
      [period, end],
    );
    const [leaves] = await pool.execute(
      "SELECT user_id,start_date,end_date,status FROM leave_requests WHERE user_id IN (" +
        filter +
        ") AND start_date<? AND end_date>=? AND status IN ('pending','approved')",
      [...ids, end, period],
    );
    const [attendance] = await pool.execute(
      "SELECT user_id,work_date,status,check_in,check_out,approved_at IS NOT NULL AS approved,CAST(updated_at AS CHAR) AS stamp FROM attendance WHERE user_id IN (" +
        filter +
        ") AND work_date>=? AND work_date<?",
      [...ids, period, end],
    );
    return { ...result, weekOffs, holidays, leaves, attendance };
  }
  const [attendance] = await pool.execute(
    "SELECT user_id,SUM(CASE WHEN approved_at IS NULL THEN 0 WHEN status IN ('present','work_from_home') THEN 1 WHEN status='half_day' THEN 0.5 ELSE 0 END) daysWorked, SUM(approved_at IS NULL) unapproved FROM attendance WHERE user_id IN (" +
      filter +
      ") AND work_date>=? AND work_date<? GROUP BY user_id",
    [...ids, period, end],
  );
  const [projects] = await pool.execute(
    "SELECT assigned_to user_id,COUNT(*) total,SUM(status='done') done FROM project_tasks WHERE assigned_to IN (" +
      filter +
      ") AND due_date>=? AND due_date<? GROUP BY assigned_to",
    [...ids, period, end],
  );
  const range = monthRange(period.slice(0, 7));
  const [social] = await pool.execute(
    "SELECT assignee_id user_id,status,COUNT(*) total FROM hostinger_social_tasks WHERE assignee_id IN (" +
      filter +
      ") AND deadline>=? AND deadline<? GROUP BY assignee_id,status",
    [...ids, socialSqlDate(range.start), socialSqlDate(range.end)],
  );
  const map = new Map(
    result.people.map((p) => [p.id, { ...p, days: 0, pending: 0, total: 0, done: 0 }]),
  );
  for (const r of attendance) {
    const row = map.get(r.user_id);
    if (row) {
      row.days = Number(r.daysWorked);
      row.pending = Number(r.unapproved);
    }
  }
  for (const r of [...projects, ...social]) {
    const row = map.get(r.user_id);
    if (row) {
      row.total += Number(r.total);
      row.done += Number(r.done ?? (workDone(r.status) ? r.total : 0));
    }
  }
  return { people: [...map.values()] };
}
