import { staff, isSuper, iso } from "./hr-shared.mjs";
import { cleanSocialUploads } from "./social-media.mjs";
import { z } from "zod";
import { randomUUID } from "node:crypto";
export async function recordRuns(db, results) {
  const names = Object.keys(results);
  if (!names.length) return;
  const now = new Date().toISOString().slice(0, 23).replace("T", " ");
  await db.execute(
    "INSERT INTO ihe_job_status(job_name,checked_at,last_success,failures) VALUES " +
      names.map(() => "(?,?,?,?)").join(",") +
      " ON DUPLICATE KEY UPDATE checked_at=VALUES(checked_at),last_success=COALESCE(VALUES(last_success),last_success),failures=IF(VALUES(failures)=0,0,failures+1)",
    names.flatMap((n) => [n, now, results[n] ? now : null, results[n] ? 0 : 1]),
  );
}
export async function operations({ pool, token, data }) {
  const a = await staff(pool, token);
  if (!isSuper(a)) throw Error("permission-denied");
  const d = z
    .union([
      z.object({ op: z.literal("status") }).strict(),
      z.object({ op: z.literal("cleanup"), confirm: z.literal("CLEAN") }).strict(),
    ])
    .parse(data);
  if (d.op === "cleanup") {
    const r = await cleanSocialUploads(pool);
    await pool.execute(
      "INSERT INTO audit_logs(id,actor_id,entity_type,entity_label,action,new_value) VALUES(?,?,'storage','Stale uploads','cleanup',?)",
      [randomUUID(), a.id, String(r.expired)],
    );
    return { expired: r.expired };
  }
  const [[disk]] = await pool.execute(
    "SELECT COUNT(*) files,COALESCE(SUM(size),0) bytes FROM hostinger_social_file_store",
  );
  const [[parts]] = await pool.execute(
    "SELECT COUNT(*) ongoing,COALESCE(SUM(received),0) bytes,COALESCE(SUM(updated_at<TIMESTAMPADD(HOUR,-24,UTC_TIMESTAMP(6))),0) stale FROM hostinger_social_uploads WHERE status='uploading'",
  );
  const [jobs] = await pool.execute(
    "SELECT job_name,checked_at,last_success,failures,TIMESTAMPDIFF(MINUTE,checked_at,UTC_TIMESTAMP()) age FROM ihe_job_status ORDER BY job_name",
  );
  const [[queue]] = await pool.execute(
    "SELECT COUNT(*) late FROM hostinger_social_publish_jobs WHERE status='pending' AND run_at<TIMESTAMPADD(MINUTE,-10,UTC_TIMESTAMP())",
  );
  return {
    files: Number(disk.files),
    bytes: Number(disk.bytes),
    parts: Number(parts.bytes),
    ongoing: Number(parts.ongoing),
    stale: Number(parts.stale),
    late: Number(queue.late),
    jobs: jobs.map((r) => ({
      name: r.job_name,
      checked: iso(r.checked_at),
      last: iso(r.last_success),
      failures: Number(r.failures),
      age: Number(r.age),
    })),
  };
}
