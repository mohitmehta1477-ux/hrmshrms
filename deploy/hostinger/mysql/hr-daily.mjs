import { randomUUID } from "node:crypto";
import { z } from "zod";
import { withTransaction } from "./transaction.mjs";
import { staff, isHr, indiaNow, marks, STAFF, uuid, date } from "./hr-shared.mjs";
import { readHrPolicy } from "./hr-payroll.mjs";

const time = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/)
  .nullable();
const row = z
  .object({
    id: uuid,
    version: z.string().max(40).nullable(),
    status: z.enum([
      "present",
      "absent",
      "half_day",
      "work_from_home",
      "leave",
      "week_off",
      "holiday",
    ]),
    start: time,
    end: time,
  })
  .strict();
const schema = z
  .object({ date, mode: z.enum(["save", "approve"]), rows: z.array(row).min(1).max(60) })
  .strict();

export async function dailySheet({ pool, token, data }) {
  const actor = await staff(pool, token);
  if (!isHr(actor)) throw Error("permission-denied");
  const { date: work, mode, rows } = schema.parse(data);
  const ids = rows.map((r) => r.id).toSorted();
  if (new Set(ids).size !== ids.length || work !== indiaNow().today) throw Error("daily-stale");
  const list = marks(ids.length);
  return withTransaction(pool, async (c) => {
    const [people] = await c.execute(
      `SELECT p.id FROM profiles p WHERE p.id IN (${list}) AND p.is_active=1 AND (p.joined_on IS NULL OR p.joined_on<=?) AND EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id=p.id AND ur.role IN (${marks(STAFF.length)})) ORDER BY p.id FOR UPDATE`,
      [...ids, work, ...STAFF],
    );
    if (people.length !== ids.length) throw Error("daily-stale");
    const [closed] = await c.execute(
      `SELECT user_id FROM salary_slips WHERE period_month=? AND user_id IN (${list}) AND status IN ('finalised','paid') FOR UPDATE`,
      [work.slice(0, 7) + "-01", ...ids],
    );
    if (closed.length) throw Error("payroll-closed");
    const [holidays] = await c.execute("SELECT id FROM holidays WHERE holiday_date=? FOR UPDATE", [
      work,
    ]);
    if (holidays.length || (await readHrPolicy(c)).weekOffs.includes(new Date(work).getUTCDay()))
      throw Error("daily-off");
    const [leave] = await c.execute(
      `SELECT user_id,status FROM leave_requests WHERE user_id IN (${list}) AND start_date<=? AND end_date>=? AND status IN ('approved','pending') FOR UPDATE`,
      [...ids, work, work],
    );
    const [saved] = await c.execute(
      `SELECT user_id,status,check_in,check_out,approved_at,CAST(updated_at AS CHAR) AS stamp FROM attendance WHERE user_id IN (${list}) AND work_date=? ORDER BY user_id FOR UPDATE`,
      [...ids, work],
    );
    const byId = new Map(saved.map((r) => [r.user_id, r]));
    for (const r of rows) {
      const old = byId.get(r.id);
      if (old?.approved_at || (old?.stamp ?? null) !== r.version) throw Error("daily-stale");
      if (
        leave.some(
          (l) =>
            l.user_id === r.id &&
            !(mode === "approve" && l.status === "approved" && old?.status === "leave"),
        )
      )
        throw Error("daily-leave");
      if (mode === "approve") {
        if (
          !old ||
          old.status !== r.status ||
          (old.check_in || null) !== r.start ||
          (old.check_out || null) !== r.end ||
          Boolean(old.check_in) !== Boolean(old.check_out)
        )
          throw Error("daily-stale");
      } else if (
        (r.end && !r.start) ||
        (["absent", "leave", "week_off", "holiday"].includes(r.status) && (r.start || r.end))
      )
        throw Error("daily-time");
    }
    if (work !== indiaNow().today) throw Error("daily-stale");
    if (mode === "approve") {
      const [result] = await c.execute(
        `UPDATE attendance SET approved_by=?,approved_at=UTC_TIMESTAMP(6),updated_at=UTC_TIMESTAMP(6) WHERE work_date=? AND approved_at IS NULL AND user_id IN (${list})`,
        [actor.id, work, ...ids],
      );
      if (result.affectedRows !== ids.length) throw Error("daily-stale");
    } else {
      for (const r of rows) {
        if (byId.has(r.id))
          await c.execute(
            "UPDATE attendance SET status=?,check_in=?,check_out=?,marked_by=?,updated_at=UTC_TIMESTAMP(6) WHERE user_id=? AND work_date=? AND approved_at IS NULL",
            [r.status, r.start, r.end, actor.id, r.id, work],
          );
        else
          await c.execute(
            "INSERT INTO attendance(id,user_id,work_date,status,check_in,check_out,marked_by) VALUES(?,?,?,?,?,?,?)",
            [randomUUID(), r.id, work, r.status, r.start, r.end, actor.id],
          );
      }
    }
    return { count: rows.length };
  });
}
