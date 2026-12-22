import { randomUUID } from "node:crypto";
import { socialSqlDate } from "./social.mjs";
import { dayEnd } from "./social-rules.mjs";

// SQL identifiers are fixed here. All task data stays in bound parameters.
async function insert(c, table, rows) {
  if (!rows.length) return;
  const tuple = "(" + rows[0].map(() => "?").join(",") + ")";
  await c.execute(
    "INSERT INTO " + table + " VALUES " + rows.map(() => tuple).join(","),
    rows.flat(),
  );
}
export async function saveBatch(c, actor, person, units, schedule, now) {
  const tasks = [];
  for (const { date, count } of schedule) {
    const start = socialSqlDate(Math.max(now.getTime(), Date.parse(date + "T00:00:00+05:30")));
    const end = socialSqlDate(dayEnd(date));
    for (let i = 0; i < count; i++) {
      const unit = units[tasks.length];
      const suffix = " · " + date.slice(5) + " · " + (tasks.length + 1) + "/" + units.length;
      tasks.push({
        ...unit,
        id: randomUUID(),
        title: unit.title.slice(0, 200 - suffix.length) + suffix,
        start,
        end,
      });
    }
  }
  if (tasks.length !== units.length) throw Error("invalid-schedule");
  for (let i = 0; i < tasks.length; i += 25) {
    const rows = tasks.slice(i, i + 25);
    await insert(
      c,
      "hostinger_social_tasks (id,department_id,manager_id,assignee_id,title,category,priority,instructions,start_at,deadline,target)",
      rows.map((t) => [
        t.id,
        person.department_id,
        actor.id,
        person.id,
        t.title,
        t.category,
        t.priority,
        t.instructions,
        t.start,
        t.end,
        1,
      ]),
    );
    await insert(
      c,
      "hostinger_social_task_extras (task_id)",
      rows.map((t) => [t.id]),
    );
    await insert(
      c,
      "hostinger_social_events (id,task_id,actor_id,action,note)",
      rows.map((t) => [randomUUID(), t.id, actor.id, "assigned", t.instructions]),
    );
    await insert(
      c,
      "hostinger_social_task_types (task_id,work_type)",
      rows.filter((t) => t.workType !== "other").map((t) => [t.id, t.workType]),
    );
  }
  return tasks.length;
}
