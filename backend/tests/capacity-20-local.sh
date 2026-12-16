#!/usr/bin/env bash
set -euo pipefail
prefix="__gps_capacity_$(date +%s)_$$_"
db(){ runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -d gps_ecuador -At "$@"; }
test "$(db -c "SELECT count(*) FROM devices WHERE imei IN (SELECT lpad((900000+n)::text,15,'0') FROM generate_series(1,20) n)")" = 0
cleanup(){ db -q -c "BEGIN; DELETE FROM positions WHERE vehicle_id IN (SELECT id FROM vehicles WHERE left(name,length('$prefix'))='$prefix'); DELETE FROM devices WHERE vehicle_id IN (SELECT id FROM vehicles WHERE left(name,length('$prefix'))='$prefix'); DELETE FROM vehicles WHERE left(name,length('$prefix'))='$prefix'; COMMIT;" >/dev/null; }
trap cleanup EXIT
db -q -c "BEGIN; INSERT INTO vehicles(name) SELECT '$prefix'||n FROM generate_series(1,20) n; INSERT INTO devices(vehicle_id,imei) SELECT v.id,lpad((900000+n)::text,15,'0') FROM generate_series(1,20) n JOIN vehicles v ON v.name='$prefix'||n; COMMIT;" >/dev/null
testfile=/opt/gps-ecuador/receiver/tests/receiver-local-smoke.cjs
test -f "$testfile"
db -c "SELECT d.imei FROM devices d JOIN vehicles v ON v.id=d.vehicle_id WHERE left(v.name,length('$prefix'))='$prefix' ORDER BY d.imei" | xargs -n1 -P20 node "$testfile"
count=$(db -c "SELECT count(*) FROM positions p JOIN vehicles v ON v.id=p.vehicle_id WHERE left(v.name,length('$prefix'))='$prefix'")
test "$count" = 20
echo "CAPACITY_SIMULATED_DEVICES=20; UNIQUE_STORED_POSITIONS=$count"
cleanup
trap - EXIT
test "$(db -c "SELECT count(*) FROM vehicles WHERE left(name,length('$prefix'))='$prefix'")" = 0
echo CAPACITY_TEST_FIXTURES_REMOVED
