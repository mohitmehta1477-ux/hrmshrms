# Interior Home Expert • HR and operations update

## Install

This release builds on the Hostinger Studio CRM with manual planning. No AI planning. Back up the existing database, private media and existing code before any migration. Compare with unmerged custom changes. Use a separate test copy first. Keep all secrets outside Git.

1. On an existing Studio database import IHE-HR-Performance.sql from this delivery. It creates three tables if missing and checks existing index names and prefixes before adding up to four indexes. Schedule off-peak. Tables can also be installed independently with deploy/hostinger/mysql/hr-team-schema.sql, followed by hr-team-indexes.sql. The latter needs CREATE INDEX and PREPARE permissions. New installations still need the base schema and other documented setup. all-additive-tables.sql includes the three tables. No lead, sales or finance data migration.
2. Merge the update files into the repository root, or use the complete source. Do not replace entire subfolders with partial folders. Review changes and deploy the Hostinger build using npm run build:hostinger and npm start. Keep existing credentials, storage paths and HTTPS origin unchanged.
3. Keep the existing scheduler POST to /api/public/hostinger-lead-jobs every five minutes with Authorization header Bearer followed by your private HOSTINGER_LEAD_JOB_TOKEN. Never include the token in the URL. The minute timer and this call both run the jobs. Test with a non-production employee first.

## Daily use

- HRMS → Employees & Hierarchy → Onboarding & exit checklist. HR and Super Admin select an employee, including inactive staff. Mark or reopen individual steps. Each change records the actor and time. These are confirmations only. Revoke accounts, collect devices, settle payroll and transfer tasks through the appropriate process.
- HRMS → Attendance & Leaves. Select a period and day. Available counts include recorded present, work from home and scheduled full days. Pending leave, half days and unmarked past attendance are excluded. This is planning information. Use Refresh after changing leave or holidays.
- HRMS → Performance. Search by person or department. Compares approved attendance with project and Social Media tasks due during the month, measured by current status. A half day counts 0.5. A missing denominator shows a dash. Tasks vary in size. These figures do not affect pay.
- My team → My team shows the calendar and productivity within existing HRMS permissions. My HR → Attendance & Leaves and Daily work log show personal figures.
- HRMS → Documents. Add an optional expiry date at upload or save one on a current record. Clear the date and save to stop future alerts. The CRM bell alerts the active employee and active HR and Super Admin accounts 30, 7 and 1 days before expiry and on the date, in India time. Late entries or downtime cause one catch-up reminder for the current window. Renew the date after replacing a document. No emails are sent by this job.
- Social Media → Settings → API settings. Super Admin can check job times, late posts and private media usage. A successful pass only means that the check ran. Verify posting in Publishing. Disk numbers are tracked media and received partial bytes, excluding database files, archived files and backups. CLEAN removes up to 50 incomplete uploads inactive for over 24 hours. It never removes published content. An unresponsive upload chunk times out after three minutes on supported browsers and resumes with bounded retries.

## Private daily backups

No live backup is enabled by installing the ZIP. Use a private Linux cron worker with access to MySQL and the persistent media directory, Bash, Node 22+, mysql, mysqldump, flock, GNU tar, sha256sum and standard GNU tools. If the host lacks them, arrange a private worker with the media mounted. Avoid running on a public HTTP endpoint.

Keep a private environment file outside the repository and web root, mode 600. Export these variables. Use absolute paths.

- HOSTINGER_MYSQL_DATABASE for your source schema.
- IHE_BACKUP_MY_CNF for a mode 600 MySQL [client] file with host, user, password, port and appropriate TLS settings. Grant dump read access to this database, SHOW VIEW and TRIGGER as needed and INSERT/UPDATE on ihe_job_status. Use dedicated database credentials.
- HOSTINGER_MEDIA_DIR for the existing persistent private media directory. Only its social subfolder is included. Confirm the path and media files first.
- IHE_BACKUP_DIR for a private directory with mode 700, preferably on a separate volume outside media and public folders.
- IHE_BACKUP_KEY_FILE for a new private file with mode 600 containing a random 32-byte key in hex. Generate once with openssl rand -hex 32 and keep a separate offline copy. Never overwrite a key used by an existing backup. Keep the CRM credential encryption key separately as well.

Example cron entry for 02:15 in the worker's configured timezone. Adjust paths and PATH for your installation.

    15 2 * * * /bin/bash -c 'source /private/backup.env && /bin/bash /private/crm/scripts/hostinger/private-backup.sh backup' >>/private/backup.log 2>&1

Run manually first. Each UTC date gets one encrypted archive. A second run verifies the existing archive. Keep temporary space for the dump, encrypted archive, decrypted compressed archive and extracted files. Run in a quiet period. SQL uses a transactional dump. Concurrent media edits are not a filesystem snapshot. If files change the checksum check may fail and need a rerun. Copy verified backups offsite. Monitor free space and set retention separately. There is no automatic deletion of backups. Configuration, credentials, unfinished uploads and external platform data are outside the archive. Monitor cron errors even if its database status cannot be recorded.

## Verify and restore safely

Run with the same private environment on a trusted worker. Use only archives created by this deployment.

    bash scripts/hostinger/private-backup.sh verify /private/backups/ihe-YYYY-MM-DD.tar.gz.enc

This decrypts and extracts to a temporary directory, checks the dump and file checksums, and removes temporary files. It does not perform a database import.

For a database restore drill, create an empty isolated database with a name starting ihe_restore_ and a separate restricted [client] file with privileges ONLY on that test database. Set IHE_TEST_DATABASE and IHE_TEST_MY_CNF. No application or scheduler should point at that database. Restored records can contain credentials and pending jobs. Keep outbound services disabled. Run on an isolated worker.

    bash scripts/hostinger/private-backup.sh restore-test /private/backups/ihe-YYYY-MM-DD.tar.gz.enc

The script refuses the configured source schema and non-empty targets, imports only after archive validation and checks three tables. Review counts and remove the private test schema after inspection. This drill leaves the test schema in place. It never switches production. To recover files separately use node scripts/hostinger/backup-stream.mjs open ARCHIVE NEW_PRIVATE_TAR_GZ_PATH and extract only after a successful exit. Protect and remove plaintext copies. Never overwrite live media without a recovery plan.
