#!/usr/bin/env bash
set -euo pipefail
src=$(cd "$(dirname "$0")" && pwd)
node --check "$src/customer-routes.cjs"
runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -d gps_ecuador <<'SQL'
BEGIN;
CREATE OR REPLACE FUNCTION public.gps_admin_device_count(actor bigint) RETURNS bigint LANGUAGE SQL SECURITY DEFINER SET search_path=pg_catalog,public AS $func$
  SELECT count(*) FROM public.devices WHERE active AND EXISTS (SELECT 1 FROM public.customer_accounts WHERE id=actor AND active AND role='admin')
$func$;
REVOKE ALL ON FUNCTION public.gps_admin_device_count(bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gps_admin_device_count(bigint) TO gps_customer;
COMMIT;
SQL
site=/var/www/gps-ecuador-public
install -d -m 755 "$site"
install -m 644 "$src/public-home.html" "$site/index.html"
install -m 644 "$src/privacy.html" "$site/privacy.html"
install -m 644 "$src/delete-account.html" "$site/delete-account.html"
app=/opt/gps-ecuador/customer-api/customer-routes.cjs
tmp=$(mktemp -d)
cp -p "$app" "$tmp/routes.old"
cp -p /etc/caddy/Caddyfile "$tmp/caddy.old"
rollback(){ cp -p "$tmp/routes.old" "$app"; systemctl restart gps-customer-api; cp -p "$tmp/caddy.old" /etc/caddy/Caddyfile; systemctl reload caddy; rm -rf "$tmp"; }
trap rollback ERR
install -m 644 "$src/customer-routes.cjs" "$app"
systemctl restart gps-customer-api
curl --retry 8 --retry-connrefused --retry-delay 1 -fsS http://127.0.0.1:8091/api/health >/dev/null
cat > /etc/caddy/Caddyfile <<'CADDY'
api.gpsecuadorpro.com {
    header {
        Strict-Transport-Security "max-age=86400"
        X-Content-Type-Options "nosniff"
    }
    @public path / /privacy.html /delete-account.html
    handle @public {
        root * /var/www/gps-ecuador-public
        file_server
    }
    handle {
        reverse_proxy 127.0.0.1:8091
    }
}
CADDY
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
systemctl reload caddy
for p in / /privacy.html /delete-account.html; do curl -fsS "https://api.gpsecuadorpro.com$p" >/dev/null; done
curl -fsS https://api.gpsecuadorpro.com/api/health
python3 - <<'PY'
import hashlib,json,secrets,subprocess,urllib.request,urllib.error
def sql(s):
 r=subprocess.run(['runuser','-u','postgres','--','psql','-X','-v','ON_ERROR_STOP=1','-d','gps_ecuador','-At'],input=s.encode(),capture_output=True,check=True)
 return r.stdout.decode()
def req(p,token=None,expected=200):
 h={'Authorization':'Bearer '+token} if token else {}
 try:
  with urllib.request.urlopen(urllib.request.Request('https://api.gpsecuadorpro.com/api/customer/'+p,headers=h),timeout=10) as r:
   assert r.status==expected
   return json.loads(r.read())
 except urllib.error.HTTPError as e:
  assert e.code==expected
tokens=[]
try:
 for role in ('admin','customer'):
  raw=secrets.token_hex(32); digest=hashlib.sha256(raw.encode()).hexdigest(); tokens.append(digest)
  sql("INSERT INTO customer_sessions(customer_id,token_hash,expires_at) SELECT id,'"+digest+"',now()+interval '5 minutes' FROM customer_accounts WHERE role='"+role+"' AND active ORDER BY id LIMIT 1;")
  assert req('me',raw)['role']==role
  if role=='admin':
   assert req('admin/summary',raw)['accounts']>=2
   assert len(req('admin/accounts',raw)['accounts'])>=2
  else:
   req('admin/summary',raw,403)
   req('admin/accounts',raw,403)
  print(role.upper()+'_DASHBOARD_SCOPE_OK')
 req('admin/summary',expected=401)
finally:
 for d in tokens: sql("DELETE FROM customer_sessions WHERE token_hash='"+d+"';")
PY
trap - ERR
rm -rf "$tmp"
echo PUBLIC_PAGES_AND_ADMIN_SCOPE_OK
# Domain configuration staged; apply only after the main and www DNS records resolve here.
cat >/etc/caddy/Caddyfile.gps-main-site <<'CADDY'
gpsecuadorpro.com, www.gpsecuadorpro.com {
    header X-Content-Type-Options "nosniff"
    root * /var/www/gps-ecuador-public
    file_server
}
CADDY
