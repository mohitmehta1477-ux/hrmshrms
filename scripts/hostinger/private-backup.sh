#!/usr/bin/env bash
# Run outside public_html under a dedicated account. Never put credentials in this script.
set -euo pipefail
umask 077
mode=${1:-backup}
root=${IHE_BACKUP_DIR:?Set a private absolute backup directory}
key=${IHE_BACKUP_KEY_FILE:?Set the private key file}
[[ $root == /* && $root != / && $root != *public_html* && $key == /* && -f $key && -s $key ]]
[[ $(stat -c %a "$key") =~ ^(400|600)$ ]] || { echo 'Key file must have mode 400 or 600'; exit 1; }
mkdir -p "$root"
[[ $(stat -c %a "$root") == 700 ]] || { echo 'Use a private directory with mode 700'; exit 1; }
exec 9>"$root/.lock"
flock -n 9 || exit 1
work=$(mktemp -d "$root/.run.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
helper="$(dirname "$0")/backup-stream.mjs"
verify(){
 local archive=$1 dest=$2
 mkdir "$dest"
 node "$helper" open "$archive" "$work/plain.tar.gz"
 tar -xzf "$work/plain.tar.gz" --no-same-owner -C "$dest"
 (cd "$dest" && sha256sum -c --quiet checksums && test -s database.sql && grep -q 'CREATE TABLE' database.sql)
}
if [[ $mode == verify ]]; then verify "${2:?archive}" "$work/test"; echo 'Archive extraction and checksums passed'; exit 0; fi
if [[ $mode == restore-test ]]; then
 # Only a separate restricted account in a dedicated empty test schema.
 testdb=${IHE_TEST_DATABASE:?}
 testcfg=${IHE_TEST_MY_CNF:?}
 [[ $testdb =~ ^ihe_restore_[a-zA-Z0-9_]+$ && $testdb != "${HOSTINGER_MYSQL_DATABASE:?}" && $testcfg != "${IHE_BACKUP_MY_CNF:?}" ]]
 verify "${2:?archive}" "$work/test"
 testmysql=(mysql --defaults-extra-file="$testcfg" --batch --skip-column-names "$testdb")
 [[ $("${testmysql[@]}" -e 'SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE()') == 0 ]]
 "${testmysql[@]}" --binary-mode <"$work/test/database.sql"
 "${testmysql[@]}" -e 'SELECT COUNT(*) FROM profiles; SELECT COUNT(*) FROM ihe_hr_steps; SELECT COUNT(*) FROM hostinger_social_tasks;'
 echo 'Isolated DB restore verified. Keep the test schema offline and remove after inspection.'
 exit 0
fi
[[ $mode == backup ]]
cfg=${IHE_BACKUP_MY_CNF:?Use a private MySQL client file}
db=${HOSTINGER_MYSQL_DATABASE:?}
[[ $db =~ ^[a-zA-Z0-9_]+$ && $(stat -c %a "$cfg") =~ ^(400|600)$ ]]
media=${HOSTINGER_MEDIA_DIR:-"$HOME/crm-private-media"}
[[ -d "$media" && "$media" == /* && "$media" != / && "$root" != "$media"* ]]
status(){
 mysql --defaults-extra-file="$cfg" "$db" -e "INSERT INTO ihe_job_status(job_name,checked_at,last_success,failures) VALUES ('Backup',UTC_TIMESTAMP(),IF($1=0,UTC_TIMESTAMP(),NULL),$1) ON DUPLICATE KEY UPDATE checked_at=UTC_TIMESTAMP(),last_success=IF($1=0,UTC_TIMESTAMP(),last_success),failures=IF($1=0,0,failures+1)"
}
trap 'status 1 || true' ERR
today=$(date -u +%F)
file="$root/ihe-$today.tar.gz.enc"
if [[ -s $file ]]; then verify "$file" "$work/test"; status 0;exit 0;fi
mysqldump --defaults-extra-file="$cfg" --single-transaction --quick --skip-lock-tables --no-tablespaces --hex-blob --triggers "$db" >"$work/database.sql"
(cd "$work" && sha256sum database.sql >checksums)
paths=()
if [[ -d "$media/social" ]]; then
 (cd "$media" && find social -type f -print0 | xargs -0 -r sha256sum) >>"$work/checksums"
 paths=(-C "$media" social)
else
 [[ $(mysql --defaults-extra-file="$cfg" --batch --skip-column-names "$db" -e 'SELECT COUNT(*) FROM hostinger_social_file_store') == 0 ]]
fi
tar -czf - -C "$work" database.sql checksums "${paths[@]}" | node "$helper" seal "$work/sealed.enc"
verify "$work/sealed.enc" "$work/test"
mv "$work/sealed.enc" "$file"
status 0
echo "Verified $file"
