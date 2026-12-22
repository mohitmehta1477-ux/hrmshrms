import { describe, expect, it } from 'vitest';
import { actorKey, createDatabaseRateLimiter } from '../../deploy/hostinger/mysql/rate-limit.mjs';
import { checkSession, SessionCheckError } from '../../src/lib/crm/session-check';

describe('session isolation', () => {
  it('keeps login and writes limited without blocking recovery, polling or logout', async () => {
    const counts = new Map<string, number>();
    const limiter = createDatabaseRateLimiter({ execute: async (sql: string, [key]: [string]) => {
      if (sql.startsWith('INSERT')) counts.set(key, (counts.get(key) ?? 0) + 1);
      return [[{ attempts: counts.get(key) }]];
    } });
    const hit = (action: string) => limiter(actorKey('staff',action));
    for (let i=0;i<10;i++) expect(await limiter('login:staff')).toBe(true);
    expect(await limiter('login:staff')).toBe(false);
    for (const [action,limit] of Object.entries({'update-lead':120, notifications:600, leads:600, me:120})) {
      for (let i=0;i<limit;i++) expect(await hit(action)).toBe(true);
      expect(await hit(action)).toBe(false);
    }
    expect(await hit('sign-out')).toBe(true);
    expect(await limiter(actorKey('other','me'))).toBe(true);
  });
  it('handles three devices polling the dashboard for 15 minutes', async () => {
    const groups = new Map<string,number>();
    for(let i=0;i<3*15;i++) {
      for(const action of ['me','me','notifications','escalations','my-approvals','leads','leads','activities','team']) {
        const key=actorKey('staff',action);
        groups.set(key,(groups.get(key)??0)+1);
      }
    }
    expect([...groups.values()]).toEqual([90,135,180]);
  });
  it('returns verified users and passes through confirmed unauthenticated sessions',async()=>{
    expect(await checkSession(async()=> 'staff')).toBe('staff');
    expect(await checkSession(async()=> null)).toBeNull();
  });
  it.each([429,503,0])('never converts a temporary %s into a sign-out',async(status)=>{
    await expect(checkSession(async()=>{throw Object.assign(new Error('offline'),{status});})).rejects.toThrow(SessionCheckError);
  });
});

describe('session recovery', () => {
  it('recovers after a network error and a brief server outage', async () => {
    let calls = 0;
    const id = await checkSession(async () => {
      calls++;
      if (calls === 1) throw new TypeError('offline');
      if (calls === 2) throw Object.assign(new Error(), { status: 503 });
      return 'staff';
    });
    expect(id).toBe('staff');
    expect(calls).toBe(3);
  });
  it.each([403, 429])('does not retry HTTP %s', async status => {
    let calls = 0;
    await expect(checkSession(async () => {
      calls++;
      throw Object.assign(new Error(), { status });
    })).rejects.toThrow(SessionCheckError);
    expect(calls).toBe(1);
  });
});
