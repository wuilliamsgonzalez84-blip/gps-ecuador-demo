#!/usr/bin/env bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
src=$(cd "$(dirname "$0")" && pwd)
test "$(id -u)" = 0
systemctl is-active --quiet gps-customer-api
node --check "$src/customer-server.cjs"
app=/opt/gps-ecuador/customer-api/customer-server.cjs
backup="$app.before-https"
test -f "$backup" || cp -p "$app" "$backup"
install -m 644 "$src/customer-server.cjs" "$app"
systemctl restart gps-customer-api
for i in $(seq 1 20); do if curl -fsS http://127.0.0.1:8091/api/health >/dev/null; then break; fi; sleep 1; done
if ! curl -fsS http://127.0.0.1:8091/api/health >/dev/null; then
  cp -p "$backup" "$app"; systemctl restart gps-customer-api; exit 1
fi
for path in vehicles positions history; do test "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8091/api/customer/$path)" = 401; done
for i in $(seq 1 13); do
 code=$(curl -s -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d '{"email":"recovery-throttle-test@example.invalid","password":"not-a-real-password"}' http://127.0.0.1:8091/api/customer/login)
 if [ "$i" -lt 13 ]; then test "$code" = 401; else test "$code" = 429; fi
done
echo 'LOGIN_THROTTLE_AND_HEALTH_OK'
systemctl restart gps-customer-api
# Caddy is installed from Debian's official repository. Stage only on loopback.
apt-get -y -qq -o DPkg::Lock::Timeout=120 install caddy
systemctl stop caddy
test -f /etc/caddy/Caddyfile.before-gps || cp -p /etc/caddy/Caddyfile /etc/caddy/Caddyfile.before-gps
cat > /etc/caddy/Caddyfile.gps-public <<'CADDY'
api.gpsecuadorpro.com {
    header {
        Strict-Transport-Security "max-age=86400"
        X-Content-Type-Options "nosniff"
    }
    reverse_proxy 127.0.0.1:8091
}
CADDY
cat > /etc/caddy/Caddyfile <<'CADDY'
http://127.0.0.1:8180 {
    bind 127.0.0.1
    reverse_proxy 127.0.0.1:8091
}
CADDY
caddy validate --config /etc/caddy/Caddyfile.gps-public --adapter caddyfile
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
systemctl enable --now caddy >/dev/null
curl --retry 8 --retry-connrefused --retry-delay 1 -fsS http://127.0.0.1:8180/api/health >/dev/null
echo 'CADDY_LOCAL_PROXY_OK; official TLS config staged'
# Local database backups: root-only, daily, retain 14 days.
install -d -m 700 /var/backups/gps-ecuador
cat >/usr/local/sbin/gps-ecuador-backup <<'BACKUP'
#!/usr/bin/env bash
set -euo pipefail
umask 077
dir=/var/backups/gps-ecuador
stamp=$(date -u +%Y%m%dT%H%M%SZ)
tmp=$(mktemp "$dir/.pending-XXXXXX")
trap 'rm -f "$tmp"' EXIT
runuser -u postgres -- pg_dump -Fc gps_ecuador > "$tmp"
pg_restore --list "$tmp" >/dev/null
mv "$tmp" "$dir/gps_ecuador-$stamp.dump"
find "$dir" -maxdepth 1 -type f -name 'gps_ecuador-*.dump' -mtime +14 -delete
echo "Verified local PostgreSQL dump created"
BACKUP
chmod 700 /usr/local/sbin/gps-ecuador-backup
cat >/etc/systemd/system/gps-ecuador-backup.service <<'UNIT'
[Unit]
Description=GPS Ecuador local PostgreSQL backup
After=postgresql.service
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/gps-ecuador-backup
UNIT
cat >/etc/systemd/system/gps-ecuador-backup.timer <<'UNIT'
[Unit]
Description=Daily GPS Ecuador local PostgreSQL backup
[Timer]
OnCalendar=*-*-* 02:00:00 UTC
Persistent=true
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl start gps-ecuador-backup.service
systemctl enable --now gps-ecuador-backup.timer >/dev/null
systemctl is-active --quiet gps-ecuador-backup.timer
echo 'DAILY_LOCAL_BACKUP_OK'
ss -lnt | grep -E ':(8180|8091|5028|5432)[[:space:]]'
