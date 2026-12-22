// Both callers have already locked the intake rows and checked for an
// original owner. Advance in the lead transaction, never on a failed insert.
const key = 'lead_auto_rotation_v1';

export async function rotateLead(connection, candidates) {
  if (!candidates.length) return null;
  const ids = candidates.map(({ id }) => id).toSorted();
  await connection.execute("INSERT INTO app_settings (`key`, value) VALUES (?, '{}') ON DUPLICATE KEY UPDATE `key` = `key`", [key]);
  const [rows] = await connection.execute('SELECT value FROM app_settings WHERE `key` = ? FOR UPDATE', [key]);
  const value = rows[0].value;
  const state = typeof value === 'string' ? JSON.parse(value) : value;
  // If an employee drops out, continue at the next eligible ID.
  const owner = ids.find(id => id > (state?.last ?? '')) ?? ids[0];
  await connection.execute('UPDATE app_settings SET value = ?, updated_at = UTC_TIMESTAMP(6) WHERE `key` = ?', [JSON.stringify({ last: owner }), key]);
  return owner;
}
