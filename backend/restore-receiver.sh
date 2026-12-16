#!/usr/bin/env bash
set -euo pipefail
src=$(cd "$(dirname "$0")" && pwd)
test "$(id -u)" = 0
exec 9>/run/lock/gps-ecuador-release.lock
flock -n 9 || { echo "Another GPS release is running"; exit 1; }
systemctl is-active --quiet gps-customer-api
test -d /opt/gps-ecuador/customer-api/node_modules
node "$src/tests/teltonika-codec-test.cjs"
node --check "$src/teltonika-receiver.cjs"
runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -d gps_ecuador < "$src/sql/position-telemetry.sql"
runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -d gps_ecuador < "$src/sql/vehicle-alerts.sql"
runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -d gps_ecuador < "$src/sql/signal-alerts.sql"
if ! id gps_receiver >/dev/null 2>&1; then useradd --system --no-create-home --shell /usr/sbin/nologin gps_receiver; fi
runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -d gps_ecuador <<'SQL'
SELECT 'CREATE ROLE gps_receiver LOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='gps_receiver')\gexec
CREATE TABLE IF NOT EXISTS teltonika_received (
 device_id BIGINT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
 record_digest TEXT NOT NULL CHECK(length(record_digest)=64),
 received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(device_id,record_digest)
);
GRANT CONNECT ON DATABASE gps_ecuador TO gps_receiver;
GRANT USAGE ON SCHEMA public TO gps_receiver;
GRANT SELECT ON devices TO gps_receiver;
GRANT UPDATE(last_fresh_fix_at,last_fresh_report_at,last_fresh_vehicle_id) ON devices TO gps_receiver;
GRANT INSERT, SELECT ON teltonika_received TO gps_receiver;
GRANT INSERT ON positions TO gps_receiver;
GRANT SELECT (id,active) ON public.customer_accounts TO gps_receiver;
GRANT SELECT ON public.vehicle_alert_rules TO gps_receiver;
GRANT UPDATE (state) ON public.vehicle_alert_rules TO gps_receiver;
GRANT INSERT ON public.vehicle_alert_events TO gps_receiver;
GRANT SELECT (rule_id,kind,recorded_at) ON public.vehicle_alert_events TO gps_receiver;
GRANT USAGE, SELECT ON SEQUENCE public.vehicle_alert_events_id_seq TO gps_receiver;
GRANT USAGE, SELECT ON SEQUENCE positions_id_seq TO gps_receiver;
SQL
install -d -m 755 /opt/gps-ecuador/receiver/tests /opt/gps-ecuador/receiver/lib
install -m 644 "$src/teltonika-codec.cjs" "$src/teltonika-receiver.cjs" /opt/gps-ecuador/receiver/
install -m 644 "$src/lib/alert-engine.cjs" "$src/lib/alert-store.cjs" "$src/lib/signal-monitor.cjs" /opt/gps-ecuador/receiver/lib/
install -m 644 "$src/tests/receiver-local-smoke.cjs" /opt/gps-ecuador/receiver/tests/
test -e /opt/gps-ecuador/receiver/node_modules || ln -s /opt/gps-ecuador/customer-api/node_modules /opt/gps-ecuador/receiver/node_modules
cat > /etc/systemd/system/gps-teltonika.service <<'UNIT'
[Unit]
Description=GPS Ecuador Teltonika receiver (localhost only)
After=postgresql.service
Requires=postgresql.service
[Service]
Type=simple
User=gps_receiver
Group=gps_receiver
WorkingDirectory=/opt/gps-ecuador/receiver
ExecStart=/usr/bin/node /opt/gps-ecuador/receiver/teltonika-receiver.cjs
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
ProtectHome=true
ProtectSystem=strict
PrivateTmp=true
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable gps-teltonika.service >/dev/null
systemctl restart gps-teltonika.service
for i in $(seq 1 20); do if ss -lnt | grep -q '127.0.0.1:5028'; then break; fi; sleep 1; done
systemctl is-active --quiet gps-teltonika.service
ss -lnt | grep '127.0.0.1:5028'
# Fixture is transient; delete it even when the smoke test fails.
imei=000000000000000
db(){ runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -d gps_ecuador -At "$@"; }
test "$(db -c "SELECT count(*) FROM devices WHERE imei='$imei'")" = 0
vid=$(db -q -c "INSERT INTO vehicles(name) VALUES('__gps_local_recovery_fixture__') RETURNING id")
[[ "$vid" =~ ^[0-9]+$ ]]
cleanup(){ db -q -c "BEGIN; DELETE FROM positions WHERE vehicle_id=$vid; DELETE FROM devices WHERE vehicle_id=$vid; DELETE FROM vehicles WHERE id=$vid; COMMIT;" >/dev/null; }
trap cleanup EXIT
db -q -c "INSERT INTO devices(vehicle_id,imei) VALUES($vid,'$imei')" >/dev/null
node /opt/gps-ecuador/receiver/tests/receiver-local-smoke.cjs "$imei"
test "$(db -c "SELECT count(*) FROM positions WHERE vehicle_id=$vid")" = 1
test "$(db -c "SELECT count(*) FROM positions WHERE vehicle_id=$vid AND speed_kmh=42 AND heading_degrees=135")" = 1
echo "SYNTHETIC_POSITION_STORED_ONCE"
echo "SYNTHETIC_TELEMETRY_STORED"
cleanup
trap - EXIT
test "$(db -c "SELECT count(*) FROM positions WHERE vehicle_id=$vid")" = 0
echo "RECEIVER_LOCAL_RESTORE_OK; synthetic fixture removed"
