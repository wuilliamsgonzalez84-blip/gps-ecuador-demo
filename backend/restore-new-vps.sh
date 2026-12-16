#!/usr/bin/env bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
src=$(cd "$(dirname "$0")" && pwd)
test "$(id -u)" = 0
# Install only the required runtime packages on the new instance.
apt-get -qq update
apt-get -y -qq -o DPkg::Lock::Timeout=120 install nodejs npm postgresql curl
node -e 'if(Number(process.versions.node.split(".")[0])<20)process.exit(1)'
systemctl enable --now postgresql >/dev/null
pg_isready
if ! id gps_customer >/dev/null 2>&1; then useradd --system --no-create-home --shell /usr/sbin/nologin gps_customer; fi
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
GRANT SELECT(id,vehicle_id,imei,active) ON public.devices TO gps_customer;
GRANT INSERT(vehicle_id,imei,active) ON public.devices TO gps_customer;
GRANT UPDATE(active,last_fresh_fix_at,last_fresh_report_at,last_fresh_vehicle_id) ON public.devices TO gps_customer;
GRANT SELECT,INSERT,DELETE ON public.customer_fleets,public.fleet_vehicles TO gps_customer;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.fleet_members TO gps_customer;
GRANT SELECT,INSERT,UPDATE ON public.stripe_test_checkout,public.stripe_test_events,public.stripe_test_invoices TO gps_customer;
GRANT SELECT,INSERT,UPDATE ON public.customer_service_plans TO gps_customer;
GRANT USAGE,SELECT ON SEQUENCE public.customer_accounts_id_seq,public.vehicles_id_seq,public.devices_id_seq,public.admin_audit_id_seq,public.customer_fleets_id_seq TO gps_customer;
GRANT USAGE ON SCHEMA public TO gps_customer;
GRANT SELECT ON public.vehicles, public.positions, public.customer_accounts, public.customer_vehicle_access, public.customer_sessions TO gps_customer;
GRANT INSERT ON public.positions, public.customer_sessions TO gps_customer;
GRANT UPDATE (revoked_at) ON public.customer_sessions TO gps_customer;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.vehicle_maintenance TO gps_customer;
GRANT USAGE, SELECT ON SEQUENCE public.vehicle_maintenance_id_seq TO gps_customer;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.vehicle_alert_rules TO gps_customer;
GRANT SELECT ON public.vehicle_alert_events TO gps_customer;
GRANT UPDATE (read_at) ON public.vehicle_alert_events TO gps_customer;
GRANT USAGE, SELECT ON SEQUENCE public.vehicle_alert_rules_id_seq TO gps_customer;
GRANT USAGE, SELECT ON SEQUENCE public.positions_id_seq, public.customer_sessions_id_seq TO gps_customer;
SQL
# Install the existing customer API away from any legacy deployment.
install -d -m 755 /opt/gps-ecuador/customer-api /opt/gps-ecuador/customer-api/lib
install -m 644 "$src/package.json" "$src/customer-server.cjs" "$src/customer-routes.cjs" "$src/alert-routes.cjs" "$src/vehicle-service-routes.cjs" "$src/commercial-routes.cjs" "$src/share-routes.cjs" "$src/recovery-routes.cjs" "$src/push-routes.cjs" "$src/fleet-access-routes.cjs" "$src/billing-routes.cjs" /opt/gps-ecuador/customer-api/
install -m 644 "$src/lib/alert-engine.cjs" "$src/lib/trip-stats.cjs" /opt/gps-ecuador/customer-api/lib/
cd /opt/gps-ecuador/customer-api
npm install --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error
node --check customer-server.cjs
node --check customer-routes.cjs
install -d -m 750 /etc/gps-ecuador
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
systemctl enable gps-customer-api.service >/dev/null
systemctl restart gps-customer-api.service
for i in $(seq 1 20); do if curl -fsS http://127.0.0.1:8091/health >/dev/null; then break; fi; sleep 1; done
systemctl is-active --quiet gps-customer-api
runuser -u gps_customer -- psql -X -v ON_ERROR_STOP=1 -d gps_ecuador -Atc 'SELECT count(*) FROM public.vehicles' | sed 's/^/Vehicles: /'
runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -d gps_ecuador -Atc 'SELECT count(*) FROM public.positions' | sed 's/^/Positions: /'
for path in vehicles positions history; do
 code=$(curl -sS -o /dev/null -w '%{http_code}' "http://127.0.0.1:8091/api/customer/$path")
 test "$code" = 401
 echo "Unauthenticated $path: HTTP $code"
done
code=$(curl -sS -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d '{"email":"missing@example.invalid","password":"not-a-real-password"}' http://127.0.0.1:8091/api/customer/login)
test "$code" = 401
echo "Invalid login: HTTP $code (database reachable)"
echo "RESTORE_BASE_OK"
ss -lnt | grep -E ':(8091|5432)[[:space:]]'
