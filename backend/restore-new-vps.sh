#!/usr/bin/env bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
src=$(cd "$(dirname "$0")" && pwd)
test "$(id -u)" = 0
umask 077
exec 9>/run/lock/gps-ecuador-release.lock
flock -n 9 || { echo "Another GPS release is running"; exit 1; }
# Install only the required runtime packages on the new instance.
if ! command -v node >/dev/null || ! command -v npm >/dev/null || ! command -v pg_dump >/dev/null || ! command -v curl >/dev/null; then
  apt-get -qq update
  apt-get -y -qq -o DPkg::Lock::Timeout=120 install nodejs npm postgresql curl
fi
node -e 'if(Number(process.versions.node.split(".")[0])<20)process.exit(1)'
systemctl enable --now postgresql >/dev/null
pg_isready
if ! id gps_customer >/dev/null 2>&1; then useradd --system --no-create-home --shell /usr/sbin/nologin gps_customer; fi
# Back up the current database and runtime before any GPS schema migration.
install -d -m 700 /var/backups/gps-ecuador
backup=$(mktemp -d /var/backups/gps-ecuador/release-XXXXXXXX)
printf "GPS Ecuador API release backup\n" > "$backup/manifest.txt"
api=/opt/gps-ecuador/customer-api
unit=/etc/systemd/system/gps-customer-api.service
envfile=/etc/gps-ecuador/customer.env
had_service=0
if systemctl is-active --quiet gps-customer-api; then had_service=1; fi
if [ "$had_service" = 1 ]; then
  test -d "$api" && test -f "$unit" && test -f "$envfile"
  curl -fsS --max-time 5 http://127.0.0.1:8091/health | node -e 'let s="";process.stdin.on("data",d=>s+=d);process.stdin.on("end",()=>{if(JSON.parse(s).status!=="ok")process.exit(1)})'
fi
if [ -e "$unit" ]; then cp -a "$unit" "$backup/customer.service"; fi
if [ -e "$envfile" ]; then cp -a "$envfile" "$backup/customer.env"; fi
if [ -d "$api" ]; then tar -C "$(dirname "$api")" -czf "$backup/customer-api.tgz" "$(basename "$api")"; fi
if [ "$(runuser -u postgres -- psql -X -At -v ON_ERROR_STOP=1 -d postgres -c "SELECT count(*) FROM pg_database WHERE datname='gps_ecuador'")" = 1 ]; then
  runuser -u postgres -- pg_dump -Fc -d gps_ecuador > "$backup/gps_ecuador.dump"
  test -s "$backup/gps_ecuador.dump"
  pg_restore --list "$backup/gps_ecuador.dump" > "$backup/archive-list.txt"
  test -s "$backup/archive-list.txt"
fi
(cd "$backup"; find . -maxdepth 1 -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 -r sha256sum > SHA256SUMS; sha256sum -c SHA256SUMS)
echo "GPS backup prepared: $backup (archive verified, not a restore rehearsal)"
# Prepare code and dependencies before changing the running API.
install -d -m 755 /opt/gps-ecuador
stage=$(mktemp -d /opt/gps-ecuador/.customer-stage-XXXXXXXX)
chmod 755 "$stage"
install -d -m 755 "$stage/lib"
old=""
switched=0
unit_changed=0
env_created=0
rollback(){
  rc=$?
  trap - EXIT
  if [ "$rc" != 0 ]; then
    echo "GPS release failed; restoring previous API files where available. Database migrations are not automatically reversed." >&2
    set +e
    if [ "$switched" = 1 ]; then
      systemctl stop gps-customer-api
      if [ -e "$api" ]; then mv "$api" "$backup/failed-api"; fi
      if [ -n "$old" ] && [ -d "$old" ]; then mv "$old" "$api"; fi
    fi
    if [ "$unit_changed" = 1 ]; then
      if [ -f "$backup/customer.service" ]; then cp -a "$backup/customer.service" "$unit"; else rm -f "$unit"; fi
      systemctl daemon-reload
    fi
    if [ "$env_created" = 1 ]; then rm -f "$envfile"; fi
    if [ "$had_service" = 1 ] && [ "$switched" = 1 ]; then
      systemctl restart gps-customer-api && curl -fsS --retry 5 --retry-connrefused --max-time 5 http://127.0.0.1:8091/health >/dev/null || echo "Previous API health must be checked manually" >&2
    fi
  elif [ -n "$old" ] && [ -d "$old" ]; then
    rm -rf -- "$old" # prior code is also preserved in the root-only archive
  fi
  if [ -n "$stage" ] && [ -d "$stage" ]; then rm -rf -- "$stage"; fi
  exit "$rc"
}
trap rollback EXIT
install -m 644 "$src/package.json" "$src/package-lock.json" "$src/"customer-server.cjs "$src/"customer-routes.cjs "$src/"alert-routes.cjs "$src/"operations-routes.cjs "$src/"vehicle-service-routes.cjs "$src/"commercial-routes.cjs "$src/"share-routes.cjs "$src/"recovery-routes.cjs "$src/"push-routes.cjs "$src/"fleet-access-routes.cjs "$src/"billing-routes.cjs "$src/"mfa-routes.cjs "$src/"paid-plans.cjs "$src/"paid-plan-providers.cjs "$src/"signup-routes.cjs "$src/"plan-access.cjs "$stage/"
install -m 644 "$src/customer-portal.html" "$src/customer-portal.js" "$src/customer-portal.webmanifest" "$src/customer-portal-icon.png" "$stage/"
install -m 644 "$src/lib/alert-engine.cjs" "$src/lib/trip-stats.cjs" "$src/lib/mfa.cjs" "$src/lib/plan-access-sql.cjs" "$stage/lib/"
(cd "$stage"; npm ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error; find . -path './node_modules' -prune -o -name '*.cjs' -type f -print0 | xargs -0 -n1 node --check)
# The runtime user must be able to read newly installed dependencies despite root's restrictive umask.
chmod -R a+rX "$stage"
runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 <<'SQL' 
SELECT 'CREATE DATABASE gps_ecuador' WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname='gps_ecuador')\gexec
SELECT 'CREATE ROLE gps_customer LOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='gps_customer')\gexec
SQL
runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -d gps_ecuador < "$src/sql/restore-base.sql"
runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -d gps_ecuador < "$src/sql/customer-accounts.sql"
runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -d gps_ecuador < "$src/sql/position-telemetry.sql"
runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -d gps_ecuador < "$src/sql/vehicle-alerts.sql"
runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -d gps_ecuador < "$src/sql/signal-alerts.sql"
runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -d gps_ecuador < "$src/sql/maintenance.sql"
runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -d gps_ecuador < "$src/sql/commercial.sql"
runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -d gps_ecuador <<'SQL'
GRANT CONNECT ON DATABASE gps_ecuador TO gps_customer;
GRANT INSERT(email,password_hash) ON public.customer_accounts TO gps_customer;
GRANT UPDATE(active,password_hash) ON public.customer_accounts TO gps_customer;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.customer_mfa TO gps_customer;
GRANT SELECT,INSERT,UPDATE ON public.customer_setup_tokens TO gps_customer;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.push_registrations,public.push_deliveries TO gps_customer;
GRANT USAGE,SELECT ON SEQUENCE public.push_registrations_id_seq TO gps_customer;
GRANT INSERT ON public.admin_audit TO gps_customer;
GRANT SELECT ON public.admin_audit TO gps_customer;
GRANT INSERT(name) ON public.vehicles TO gps_customer;
GRANT INSERT,DELETE ON public.customer_vehicle_access TO gps_customer;
GRANT UPDATE(display_name,map_icon) ON public.customer_vehicle_access TO gps_customer;
GRANT SELECT,INSERT,DELETE ON public.vehicle_location_shares TO gps_customer;
GRANT USAGE,SELECT ON SEQUENCE public.vehicle_location_shares_id_seq TO gps_customer;
GRANT SELECT(id,vehicle_id,imei,active,last_fresh_fix_at,last_fresh_report_at,last_fresh_vehicle_id) ON public.devices TO gps_customer;
GRANT INSERT(vehicle_id,imei,active) ON public.devices TO gps_customer;
GRANT UPDATE(active,last_fresh_fix_at,last_fresh_report_at,last_fresh_vehicle_id) ON public.devices TO gps_customer;
GRANT SELECT,INSERT,DELETE ON public.customer_fleets,public.fleet_vehicles TO gps_customer;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.fleet_members TO gps_customer;
GRANT SELECT,INSERT,UPDATE ON public.paid_plan_accounts,public.paid_plan_orders TO gps_customer;
GRANT SELECT,INSERT,UPDATE ON public.stripe_test_checkout,public.stripe_test_events,public.stripe_test_invoices TO gps_customer;
GRANT SELECT,INSERT,UPDATE ON public.customer_service_plans TO gps_customer;
GRANT USAGE,SELECT ON SEQUENCE public.customer_accounts_id_seq,public.vehicles_id_seq,public.devices_id_seq,public.admin_audit_id_seq,public.customer_fleets_id_seq TO gps_customer;
GRANT USAGE ON SCHEMA public TO gps_customer;
GRANT SELECT ON public.vehicles, public.positions, public.customer_accounts, public.customer_vehicle_access, public.customer_sessions TO gps_customer;
GRANT INSERT ON public.positions, public.customer_sessions TO gps_customer;
GRANT UPDATE (revoked_at) ON public.customer_sessions TO gps_customer;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.vehicle_maintenance TO gps_customer;
GRANT USAGE, SELECT ON SEQUENCE public.vehicle_maintenance_id_seq TO gps_customer;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.vehicle_driver_assignments TO gps_customer;
GRANT USAGE, SELECT ON SEQUENCE public.vehicle_driver_assignments_id_seq TO gps_customer;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.vehicle_report_subscriptions,public.vehicle_scheduled_reports TO gps_customer;
GRANT USAGE,SELECT ON SEQUENCE public.vehicle_report_subscriptions_id_seq,public.vehicle_scheduled_reports_id_seq TO gps_customer;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.customer_support_tickets TO gps_customer;
GRANT USAGE,SELECT ON SEQUENCE public.customer_support_tickets_id_seq TO gps_customer;
GRANT SELECT,INSERT ON public.customer_referral_codes,public.customer_referrals TO gps_customer;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.vehicle_alert_rules TO gps_customer;
GRANT SELECT ON public.vehicle_alert_events TO gps_customer;
GRANT UPDATE (read_at) ON public.vehicle_alert_events TO gps_customer;
GRANT USAGE, SELECT ON SEQUENCE public.vehicle_alert_rules_id_seq TO gps_customer;
GRANT USAGE, SELECT ON SEQUENCE public.positions_id_seq, public.customer_sessions_id_seq TO gps_customer;
SQL
# Switch the API only after staging and additive schema changes succeed.
if [ -e "$api" ]; then
  old=$(mktemp -d /opt/gps-ecuador/.customer-old-XXXXXXXX)
  rmdir "$old"
  mv "$api" "$old"
fi
switched=1
mv "$stage" "$api"
stage=""
install -d -m 750 /etc/gps-ecuador
# Keep existing database settings and credentials; never overwrite them on upgrade.
if [ ! -e "$envfile" ]; then
env_created=1
cat > /etc/gps-ecuador/customer.env <<'ENV'
PGHOST=/var/run/postgresql
PGPORT=5432
PGDATABASE=gps_ecuador
PGUSER=gps_customer
PGPASSWORD=local-peer-auth-no-password
CUSTOMER_API_PORT=8091
NODE_ENV=production
ENV
chmod 600 /etc/gps-ecuador/customer.env
fi
unit_changed=1
cat > /etc/systemd/system/gps-customer-api.service <<'UNIT'
[Unit]
Description=GPS Ecuador customer API (localhost only)
After=postgresql.service
Requires=postgresql.service
[Service]
Type=simple
User=gps_customer
Group=gps_customer
WorkingDirectory=/opt/gps-ecuador/customer-api
EnvironmentFile=/etc/gps-ecuador/customer.env
EnvironmentFile=-/etc/gps-ecuador/recovery-email.env
EnvironmentFile=-/etc/gps-ecuador/push.env
EnvironmentFile=-/etc/gps-ecuador/billing-test.env
EnvironmentFile=-/etc/gps-ecuador/mfa.env
ExecStart=/usr/bin/node /opt/gps-ecuador/customer-api/customer-server.cjs
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true
ProtectSystem=strict
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl restart gps-customer-api.service
healthy=0
for i in $(seq 1 20); do
  if curl -fsS --max-time 3 http://127.0.0.1:8091/health | node -e 'let s="";process.stdin.on("data",d=>s+=d);process.stdin.on("end",()=>{if(JSON.parse(s).status!=="ok")process.exit(1)})' 2>/dev/null; then healthy=1; break; fi
  sleep 1
done
test "$healthy" = 1
systemctl is-active --quiet gps-customer-api
runuser -u gps_customer -- psql -X -v ON_ERROR_STOP=1 -d gps_ecuador -Atc 'SELECT count(*) FROM public.vehicles' | sed 's/^/Vehicles: /'
runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -d gps_ecuador -Atc 'SELECT count(*) FROM public.positions' | sed 's/^/Positions: /'
for path in vehicles positions history; do
 code=$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' "http://127.0.0.1:8091/api/customer/$path")
 test "$code" = 401
 echo "Unauthenticated $path: HTTP $code"
done
code=$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d '{"email":"missing@example.invalid","password":"not-a-real-password"}' http://127.0.0.1:8091/api/customer/login)
test "$code" = 401
echo "Invalid login: HTTP $code (database reachable)"
systemctl enable gps-customer-api.service >/dev/null
echo "RESTORE_BASE_OK"
ss -lnt | grep -E ':(8091|5432)[[:space:]]'
