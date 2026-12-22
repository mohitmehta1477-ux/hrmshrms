import { createHostingerPool } from './pool.mjs';
import { createDatabaseRateLimiter } from './rate-limit.mjs';
import { createAccountHandler } from './account-handler.mjs';
import {heartbeat,growthJobs} from './growth-jobs.mjs';
import { createLeadMailer } from './lead-email.mjs';
import { createEmailDispatcher } from './email-dispatcher.mjs';
import { drainSocialPublishing } from './social-publishing.mjs';
import { runSocialRecurring } from './social-workflow.mjs';
import { runSocialReminders } from './social-reminders.mjs';
import { refreshSocialAnalytics } from './social-reports.mjs';
import { cleanSocialUploads } from './social-media.mjs';
import { renewSocialTokens } from './social-connect.mjs';
import { runAdsJobs } from './ads.mjs';
import { createBiometricWebHandler } from '../biometric/web-handler.mjs';

import {receive} from './studio-inbox.mjs';
import {recordRuns} from './operations.mjs';
import {expiryJob} from './hr-team.mjs';
let handler;
let socialQueueDown = false;

/**
 * Node-only entry loaded at request time by /api/hostinger/account when CRM_BACKEND=hostinger.
 * One shared MySQL pool per process; all settings come from private host environment values.
 */
export function getAccountHandler(env = process.env) {
  if (!handler) {
    const origin = env.HOSTINGER_APP_ORIGIN;
    if (!origin) throw new Error('hostinger-origin-not-configured');
    const pool = createHostingerPool(env);
    const sendEmail = createLeadMailer(env);
    const dispatcher = createEmailDispatcher(pool, sendEmail);
    // Social jobs keep all their state in MySQL, so a restart resumes them and two processes cannot repeat one. They start with this
    // handler (at launch, or on the scheduler's first call) and run every minute; the scheduler's call also runs a pass without any login.
    // Due social posts go out on the same one-minute timer; nothing is sent until Super Admin switches posting on.
    const social = createEmailDispatcher(pool, { fetch: globalThis.fetch, origin }, async (db, deps) => {
      const results={};
      const monitor=async(name,run)=>{
        try{const value=await run();results[name]=!value?.tablesMissing&&value?.ready!==false;}
        catch{results[name]=false;if(!socialQueueDown)console.error("hostinger job unavailable",name);}
      };
      await monitor('Publishing',async()=>{
        const pass=await drainSocialPublishing(db,deps);
        await heartbeat(db,'publishing',pass.enabled?'Sent '+pass.published+' · failed '+pass.failed:'Automatic posting off or key missing');
        return pass;
      });
      socialQueueDown=!results.Publishing;
      await monitor('Recurring tasks',()=>runSocialRecurring(db));
      await monitor('Reminders',()=>runSocialReminders(db));
      await monitor('Upload cleanup',()=>cleanSocialUploads(db));
      await monitor('Token renewal',()=>renewSocialTokens(db,{fetch:deps.fetch}));
      await monitor('Growth',()=>growthJobs(db,deps.fetch));
      await monitor('Ad sync',async()=>{
        const pass=await runAdsJobs(db,{fetch:deps.fetch});
        await heartbeat(db,'ads',pass.ready?'Sync cycle completed':'Check tables');return pass;
      });
      await monitor('Analytics',()=>refreshSocialAnalytics(db,{fetch:deps.fetch,minAgeMinutes:360}));
      await monitor('Document expiry',()=>expiryJob(db));
      try{await recordRuns(db,results)}catch{console.error('hostinger job status unavailable')}
    });
    const main = dispatcher.wrap(createAccountHandler({ pool, origin, consumeRateLimit: createDatabaseRateLimiter(pool), setupToken: env.HOSTINGER_SETUP_TOKEN ?? '', sendEmail, cronToken: env.HOSTINGER_LEAD_JOB_TOKEN ?? '', runJobs: () => social.wake() }));
    handler=req=>new URL(req.url).pathname==='/api/public/social-webhook'?receive(pool,req,env):main(req);
  }
  return handler;
}

let biometricHandler;
let biometricPool;
/** Biometric capture for standard Nitro startup; only reached when BIOMETRIC_CAPTURE=on. */
export function getBiometricHandler(env = process.env) {
  if (!biometricHandler) {
    biometricHandler = createBiometricWebHandler(() => (biometricPool ??= createHostingerPool(env)), env);
    console.log('biometric capture active (server route)');
  }
  return biometricHandler;
}
