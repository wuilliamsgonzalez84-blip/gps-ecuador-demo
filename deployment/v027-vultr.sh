#!/usr/bin/env bash
# Install the independently tested candidate on the existing VPS. No DNS, firewall,
# credentials, systemd units, provider config, or real account/position changes.
set -euo pipefail
umask 077
src="$(cd "$(dirname "$0")" && pwd)/candidate/backend"
test -d "$src"
api=/opt/gps-ecuador/customer-api
receiver=/opt/gps-ecuador/receiver
rootdir=/opt/gps-ecuador
base=https://api.gpsecuadorpro.com
candidate=5fd7ad1b76225a928fdaa84cc20da902e1c0f0e0
api_service=gps-customer-api.service
rx_service=gps-teltonika.service
database=gps_ecuador
exec 9>/run/lock/gps-v027-deploy.lock
flock -n 9 || { echo 'Another GPS deployment is in progress'; exit 1; }
db(){ runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -At -d "$1" "${@:2}"; }
counts(){ db "$1" -c "SELECT (SELECT count(*) FROM vehicles),(SELECT count(*) FROM devices),(SELECT count(*) FROM positions),(SELECT count(*) FROM customer_accounts),(SELECT count(*) FROM customer_vehicle_access)"; }
verify_counts(){
 BEFORE="$1" AFTER="$2" node -e 'let a=process.env.BEFORE.split("|").map(Number),b=process.env.AFTER.split("|").map(Number);if(a.length!==5||b.length!==5||a.some((n,i)=>!Number.isSafeInteger(n)||!Number.isSafeInteger(b[i])||b[i]<n))process.exit(1);console.log("COUNTS_PRESERVED")';
}
health(){
 local url="$1"
 for i in $(seq 1 20); do
  if curl -fsS --max-time 3 "$url" 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d);process.stdin.on("end",()=>{try{if(JSON.parse(s).status!=="ok")process.exit(1)}catch{process.exit(1)}})' 2>/dev/null; then return 0; fi
  sleep 1
 done
 return 1
}
http_code(){ curl -sS --max-time 8 -o /dev/null -w '%{http_code}' "$1"; }
private_checks(){
 local url="$1"
 for endpoint in vehicles positions alert-rules sessions operations/overview 'operations/driving?vehicleId=1&days=1&limit=100' mfa; do
   test "$(http_code "$url/api/customer/$endpoint")" = 401
 done
 echo 'PRIVATE_ROUTES_REJECT_ANONYMOUS'
}
# No automatic repair or installation if the known VPS differs.
for service in "$api_service" "$rx_service" postgresql;do systemctl is-active --quiet "$service";done
test "$(systemctl show -p User --value "$api_service")" = gps_customer
test "$(systemctl show -p User --value "$rx_service")" = gps_receiver
test "$(systemctl show -p WorkingDirectory --value "$api_service")" = "$api"
test "$(systemctl show -p WorkingDirectory --value "$rx_service")" = "$receiver"
test -d "$api/node_modules"; test -d "$receiver/node_modules"
test ! -L "$api"; test ! -L "$receiver"
cmp "$api/package-lock.json" "$src/package-lock.json"
node --version | grep -Eq '^v(2[0-9]|[3-9][0-9])\.'
health http://127.0.0.1:8091/health
health "$base/api/health"
ss -lntH | awk '$4=="127.0.0.1:5028"{found=1} END{exit !found}'
test "$(ss -lntH | awk '$4 ~ /:5028$/ && $4!="127.0.0.1:5028"{n++}END{print n+0}')" = 0
test "$(ss -lntH | awk '$4 ~ /:18091$/{n++}END{print n+0}')" = 0
# Ensure new database, staging directories and rollback archives fit on the host.
db_bytes=$(db "$database" -c "SELECT pg_database_size(current_database())")
runtime_kb=$(du -sk "$api" "$receiver" | awk '{s+=$1}END{print s}')
available_kb=$(df -Pk /var/backups | awk 'NR==2{print $4}')
test "$available_kb" -gt "$((4*db_bytes/1024+3*runtime_kb+524288))"
test "$(df -Pk "$rootdir" | awk 'NR==2{print $4}')" -gt "$((2*runtime_kb+262144))"
test "$(df -Pk /var/lib/postgresql | awk 'NR==2{print $4}')" -gt "$((2*db_bytes/1024+262144))"
echo 'PREFLIGHT_OK'
install -d -m 700 /var/backups/gps-ecuador
backup=$(mktemp -d /var/backups/gps-ecuador/pre-v027-XXXXXXXX)
stage=$(mktemp -d "$rootdir/.v027-stage-XXXXXXXX"); chmod 755 "$stage"
clone="gps_v027_stage_$$"
stageunit="gps-v027-stage-$$.service"
clone_created=0; unit_started=0; swapped_api=0; swapped_rx=0; stopping=0
cleanup(){
 local rc=$?
 trap - EXIT
 set +e
 if [ "$unit_started" = 1 ]; then systemctl stop "$stageunit" >/dev/null 2>&1; fi
 if [ "$clone_created" = 1 ]; then runuser -u postgres -- dropdb --if-exists "$clone" >/dev/null 2>&1; if [ "$?" != 0 ];then echo 'TEMP_DB_CLEANUP_REQUIRES_REVIEW' >&2; rc=1;fi; fi
 if [ "$rc" != 0 ] && [ "$stopping" = 1 ]; then
   echo 'DEPLOYMENT_FAILED_RESTORING_PREVIOUS_CODE' >&2
   systemctl stop "$api_service" "$rx_service"
   if [ "$swapped_api" = 1 ]; then
      [ ! -e "$api" ] || mv "$api" "$stage/failed-api"
      mv "$stage/old-api" "$api"
   fi
   if [ "$swapped_rx" = 1 ]; then
      [ ! -e "$receiver" ] || mv "$receiver" "$stage/failed-receiver"
      mv "$stage/old-receiver" "$receiver"
   fi
   systemctl restart "$rx_service" "$api_service"
   if health http://127.0.0.1:8091/health && systemctl is-active --quiet "$rx_service" && systemctl is-active --quiet "$api_service";then echo 'PREVIOUS_CODE_HEALTHY'; else echo 'ROLLBACK_REQUIRES_MANUAL_ATTENTION' >&2;fi
 fi
 # Keep recoverable runtime directories if a rollback itself failed.
 if [ ! -e "$stage/old-api" ] && [ ! -e "$stage/old-receiver" ]; then rm -rf "$stage"; else echo 'ROLLBACK_DIRECTORIES_RETAINED'; fi
 exit "$rc"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
before=$(counts "$database")
runuser -u postgres -- pg_dump -Fc -d "$database" > "$backup/gps_ecuador.dump"
pg_restore --list "$backup/gps_ecuador.dump" > "$backup/archive-list.txt"
test -s "$backup/archive-list.txt"
tar -C "$rootdir" -czf "$backup/runtime.tgz" customer-api receiver
tar -tzf "$backup/runtime.tgz" >/dev/null
printf '%s\n' "$before" > "$backup/before-counts.txt"
printf '%s\n' "$candidate" > "$backup/candidate.txt"
(cd "$backup"; sha256sum gps_ecuador.dump archive-list.txt runtime.tgz before-counts.txt candidate.txt > SHA256SUMS; sha256sum -c SHA256SUMS)
echo 'BACKUP_ARCHIVE_VERIFIED'
# Reuse exactly the installed locked dependencies, preserving other runtime files.
cp -a "$api" "$stage/new-api"; cp -a "$receiver" "$stage/new-receiver"
api_files=(customer-server.cjs customer-routes.cjs alert-routes.cjs operations-routes.cjs vehicle-service-routes.cjs commercial-routes.cjs share-routes.cjs recovery-routes.cjs push-routes.cjs fleet-access-routes.cjs billing-routes.cjs mfa-routes.cjs customer-portal.html customer-portal.js customer-portal.webmanifest customer-portal-icon.png)
for f in "${api_files[@]}"; do install -m 644 "$src/$f" "$stage/new-api/$f"; done
for f in alert-engine.cjs trip-stats.cjs mfa.cjs; do install -m 644 "$src/lib/$f" "$stage/new-api/lib/$f"; done
for f in teltonika-codec.cjs teltonika-receiver.cjs; do install -m 644 "$src/$f" "$stage/new-receiver/$f"; done
for f in alert-engine.cjs alert-store.cjs signal-monitor.cjs; do install -m 644 "$src/lib/$f" "$stage/new-receiver/lib/$f"; done
for f in "${api_files[@]}"; do if [[ "$f" == *.cjs || "$f" == *.js ]];then node --check "$stage/new-api/$f";fi;done
node --check "$stage/new-receiver/teltonika-receiver.cjs"
runuser -u gps_customer -- bash -c 'cd "$1";node -e "require(process.argv[1]);require(process.argv[2])" express pg' _ "$stage/new-api"
# Migrate a restored copy first. Transactional additive schema changes only.
migration="$stage/migrate.sql"
{
 echo 'BEGIN;'
 echo "SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='60s';"
 sed -E '/^[[:space:]]*(BEGIN|COMMIT);[[:space:]]*$/d' "$src/sql/customer-accounts.sql" "$src/sql/signal-alerts.sql"
 echo 'GRANT SELECT,INSERT,UPDATE,DELETE ON public.customer_mfa TO gps_customer;'
 echo 'GRANT SELECT(last_fresh_fix_at,last_fresh_report_at,last_fresh_vehicle_id) ON public.devices TO gps_customer;'
 echo 'COMMIT;'
} > "$migration"
runuser -u postgres -- createdb "$clone"; clone_created=1
db "$clone" -c "REVOKE CONNECT ON DATABASE $clone FROM PUBLIC; GRANT CONNECT ON DATABASE $clone TO gps_customer,gps_receiver" >/dev/null
runuser -u postgres -- pg_restore --exit-on-error -d "$clone" < "$backup/gps_ecuador.dump"
verify_counts "$before" "$(counts "$clone")"
db "$clone" < "$migration" >/dev/null
echo 'RESTORE_AND_MIGRATION_STAGING_OK'
# Isolated service uses only the local cloned database, no provider environment.
systemd-run --quiet --unit="$stageunit" --uid=gps_customer --property="WorkingDirectory=$stage/new-api" --property=NoNewPrivileges=yes --property=PrivateTmp=yes --property=ProtectSystem=strict --property=ProtectHome=yes \
 --setenv=PGHOST=/var/run/postgresql --setenv=PGPORT=5432 --setenv=PGDATABASE="$clone" --setenv=PGUSER=gps_customer --setenv=PGPASSWORD=local-peer-auth-no-password --setenv=CUSTOMER_API_PORT=18091 --setenv=NODE_ENV=production /usr/bin/node "$stage/new-api/customer-server.cjs"
unit_started=1
health http://127.0.0.1:18091/health
private_checks http://127.0.0.1:18091
# Do not print real rows or tokens. All writes below occur solely on the clone.
install -m 644 "$(dirname "$0")/v027-stage-smoke.cjs" "$stage/new-api/v027-stage-smoke.cjs"
runuser -u postgres -- env PGHOST=/var/run/postgresql PGDATABASE="$clone" PGUSER=postgres node "$stage/new-api/v027-stage-smoke.cjs"
systemctl stop "$stageunit";unit_started=0
rm "$stage/new-api/v027-stage-smoke.cjs"
runuser -u postgres -- dropdb "$clone";clone_created=0
echo 'STAGING_API_AUTH_AND_OPERATIONS_OK'
# Only after full restore + authenticated validation, apply the same migration to live DB.
db "$database" < "$migration" >/dev/null
echo 'LIVE_ADDITIVE_MIGRATION_OK'
# Keep configuration/systemd untouched; atomically replace both complete runtime trees.
stopping=1
systemctl stop "$api_service" "$rx_service"
mv "$api" "$stage/old-api";swapped_api=1
mv "$stage/new-api" "$api"
mv "$receiver" "$stage/old-receiver";swapped_rx=1
mv "$stage/new-receiver" "$receiver"
systemctl start "$rx_service" "$api_service"
health http://127.0.0.1:8091/health
health "$base/api/health"
systemctl is-active --quiet "$api_service";systemctl is-active --quiet "$rx_service"
ss -lntH | awk '$4=="127.0.0.1:5028"{found=1} END{exit !found}'
test "$(ss -lntH | awk '$4 ~ /:5028$/ && $4!="127.0.0.1:5028"{n++}END{print n+0}')" = 0
private_checks http://127.0.0.1:8091
private_checks "$base"
curl -fsS --max-time 12 "$base/api/customer/portal" > "$stage/portal.html"
grep -q 'Centro de control' "$stage/portal.html"
grep -q 'Diagnóstico GPS' "$stage/portal.html"
grep -q 'Desviación\|desviación' "$stage/portal.html"
curl -fsS --max-time 12 "$base/api/customer/portal.js" > "$stage/portal.js"
cmp "$stage/portal.js" "$src/customer-portal.js"
verify_counts "$before" "$(counts "$database")"
# Check production grants without accessing any real identity or positions.
runuser -u gps_customer -- psql -X -v ON_ERROR_STOP=1 -At -d "$database" -c 'SELECT last_fresh_fix_at,last_fresh_report_at,last_fresh_vehicle_id FROM devices WHERE false; SELECT customer_id FROM customer_mfa WHERE false;' >/dev/null
# Check exact bytes of runtime against tested source.
for f in "${api_files[@]}"; do cmp "$api/$f" "$src/$f"; done
cmp "$receiver/teltonika-receiver.cjs" "$src/teltonika-receiver.cjs"
cmp "$receiver/lib/alert-store.cjs" "$src/lib/alert-store.cjs"
cmp "$receiver/lib/alert-engine.cjs" "$src/lib/alert-engine.cjs"
printf '%s\n' "$candidate" > "$backup/installed-candidate.txt"
# Backup archive already contains the original trees. No rollback after all checks pass.
stopping=0
rm -rf "$stage/old-api" "$stage/old-receiver"
echo 'V027_VULTR_DEPLOYED_AND_VERIFIED'
