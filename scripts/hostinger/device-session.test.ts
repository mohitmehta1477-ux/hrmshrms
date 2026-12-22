import { it, expect, vi } from "vitest";
import {
  createSession,
  renewDevice,
  resolveSession,
  signOut,
} from "../../deploy/hostinger/mysql/auth.mjs";
it("a remembered device renews only after the database accepts the guarded update", async () => {
  const now = new Date("2026-12-20T00:00:00Z");
  const device = createSession(now, true);
  expect(device.expiresAt.toISOString()).toBe("2027-01-19T00:00:00.000Z");
  const execute = vi
    .fn()
    .mockResolvedValueOnce([{ affectedRows: 0 }])
    .mockResolvedValueOnce([{ affectedRows: 1 }]);
  expect(await renewDevice({ execute }, device.token, now)).toBeNull();
  expect(await renewDevice({ execute }, device.token, now)).toContain("HttpOnly; Secure");
  expect(execute).toHaveBeenCalledWith(
    expect.stringContaining("revoked_at IS NULL AND expires_at > UTC_TIMESTAMP"),
    [expect.any(String), device.tokenHash],
  );
});
it("three devices for the same user are independent on sign-out", async () => {
  const devices = [createSession(), createSession(), createSession()];
  const live = new Set(devices.map((s) => s.tokenHash));
  const pool = {
    execute(sql: string, [key]: string[]) {
      if (
        sql.startsWith("UPDATE hostinger_sessions SET revoked_at") &&
        sql.includes("WHERE token_hash = ?")
      )
        live.delete(key);
      if (sql.startsWith("SELECT role")) return [[{ role: "sales_head" }]];
      return [live.has(key) ? [{ id: "one" }] : []];
    },
  };
  const sessions = () =>
    Promise.all(devices.map(async (d) => (await resolveSession(pool, d.token))?.id));
  expect(await sessions()).toEqual(["one", "one", "one"]);
  await signOut(pool, devices[1].token);
  expect(await sessions()).toEqual(["one", undefined, "one"]);
});
