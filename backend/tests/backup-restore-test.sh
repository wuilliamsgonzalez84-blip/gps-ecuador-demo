#!/usr/bin/env bash
set -euo pipefail
# Only the disposable CI PostgreSQL container; never a production database.
test "${GPS_DISPOSABLE_DB:-}" = yes
test "${PGDATABASE:-}" = gps_alerts_test
test "${PGHOST:-}" = localhost
# Use the same major version as the disposable DB service when running CI.
# Newer pg_dump clients can emit settings unsupported by an older server.
if [ -n "${GPS_TEST_PG_CONTAINER:-}" ]; then
  [[ "$GPS_TEST_PG_CONTAINER" =~ ^[a-f0-9]{12,64}$ ]]
  pgtool(){ docker exec -i -e PGPASSWORD "$GPS_TEST_PG_CONTAINER" "$1" -U "$PGUSER" "${@:2}"; }
  pg_dump(){ pgtool pg_dump "$@"; }
  pg_restore(){ docker exec -i -e PGPASSWORD "$GPS_TEST_PG_CONTAINER" pg_restore "$@"; }
  psql(){ pgtool psql "$@"; }
  createdb(){ pgtool createdb "$@"; }
  dropdb(){ pgtool dropdb "$@"; }
fi
umask 077
work=$(mktemp -d)
target="gps_restore_test_$$"
created=0
cleanup(){
  if [ "$created" = 1 ]; then dropdb --if-exists "$target"; fi
  rm -rf -- "$work"
}
trap cleanup EXIT
pg_dump -Fc -d "$PGDATABASE" > "$work/source.dump"
pg_restore --list < "$work/source.dump" > "$work/archive-list"
test -s "$work/archive-list"
(cd "$work"; sha256sum source.dump > SHA256SUMS; sha256sum -c SHA256SUMS)
createdb "$target"
created=1
pg_restore --exit-on-error -U "$PGUSER" -d "$target" < "$work/source.dump"
# Compare all relevant position/account/alert/plan tables without printing data.
for table in vehicles devices positions customer_accounts customer_sessions customer_vehicle_access vehicle_alert_events vehicle_alert_rules customer_service_plans stripe_test_checkout stripe_test_invoices; do
  query="SELECT count(*),md5(coalesce(string_agg(row, E'\\n' ORDER BY row),'')) FROM (SELECT to_jsonb(t)::text AS row FROM public.$table t) s"
  src=$(psql -X -At -v ON_ERROR_STOP=1 -d "$PGDATABASE" -c "$query")
  dest=$(psql -X -At -v ON_ERROR_STOP=1 -d "$target" -c "$query")
  test "$src" = "$dest" || { echo "Mismatch: $table"; exit 1; }
done
psql -X -At -d "$target" -v ON_ERROR_STOP=1 -c "SELECT has_table_privilege('gps_customer','public.positions','SELECT') AND NOT has_column_privilege('gps_receiver','public.customer_accounts','password_hash','SELECT')" | grep -qx t
echo 'SYNTHETIC_BACKUP_RESTORE_OK: data and permissions verified'
