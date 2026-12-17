-- Staging migration. Apply as database owner only after backup and review.
BEGIN;
ALTER TABLE positions ADD COLUMN IF NOT EXISTS speed_kmh double precision CHECK(speed_kmh BETWEEN 0 AND 300);
ALTER TABLE positions ADD COLUMN IF NOT EXISTS heading_deg integer CHECK(heading_deg BETWEEN 0 AND 359);
CREATE TABLE IF NOT EXISTS gps_rules (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 customer_id bigint NOT NULL REFERENCES customer_accounts(id) ON DELETE CASCADE,
 vehicle_id bigint NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
 name text NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
 kind text NOT NULL CHECK(kind IN ('zone','speed','offline')),
 latitude double precision, longitude double precision,
 threshold double precision NOT NULL,
 enabled boolean NOT NULL DEFAULT true,
 last_state boolean, last_sample timestamptz,
 CHECK ((kind='zone' AND latitude IS NOT NULL AND longitude IS NOT NULL AND latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180 AND threshold BETWEEN 50 AND 10000)
 OR (kind='speed' AND latitude IS NULL AND longitude IS NULL AND threshold BETWEEN 10 AND 200)
 OR (kind='offline' AND latitude IS NULL AND longitude IS NULL AND threshold BETWEEN 5 AND 1440))
);
CREATE INDEX IF NOT EXISTS gps_rules_owner ON gps_rules(customer_id,vehicle_id);
CREATE TABLE IF NOT EXISTS gps_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 rule_id bigint NOT NULL REFERENCES gps_rules(id) ON DELETE CASCADE,
 event text NOT NULL CHECK(event IN ('enter','exit','speed','offline','online')),
 recorded_at timestamptz NOT NULL,
 read_at timestamptz,
 UNIQUE(rule_id,event,recorded_at)
);
CREATE TABLE IF NOT EXISTS gps_fleets (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, customer_id bigint NOT NULL REFERENCES customer_accounts(id) ON DELETE CASCADE,
 name text NOT NULL CHECK(length(name) BETWEEN 1 AND 80), UNIQUE(customer_id,name)
);
CREATE TABLE IF NOT EXISTS gps_fleet_vehicles (
 fleet_id bigint NOT NULL REFERENCES gps_fleets(id) ON DELETE CASCADE,
 vehicle_id bigint NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE, PRIMARY KEY(fleet_id,vehicle_id)
);
CREATE TABLE IF NOT EXISTS gps_maintenance (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, customer_id bigint NOT NULL REFERENCES customer_accounts(id) ON DELETE CASCADE,
 vehicle_id bigint NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
 name text NOT NULL CHECK(length(name) BETWEEN 1 AND 80), due_on date NOT NULL, completed_at timestamptz
);
CREATE TABLE IF NOT EXISTS gps_subscriptions (
 customer_id bigint PRIMARY KEY REFERENCES customer_accounts(id) ON DELETE CASCADE,
 plan text NOT NULL CHECK(length(plan) BETWEEN 1 AND 80), monthly_cents integer NOT NULL CHECK(monthly_cents BETWEEN 0 AND 1000000),
 renewal date NOT NULL, status text NOT NULL CHECK(status IN ('pending','paid','paused'))
);
CREATE TABLE IF NOT EXISTS gps_recovery (
 customer_id bigint PRIMARY KEY REFERENCES customer_accounts(id) ON DELETE CASCADE,
 token_hash char(64) NOT NULL UNIQUE, expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS gps_admin_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, actor bigint NOT NULL REFERENCES customer_accounts(id),
 action text NOT NULL, target bigint, created_at timestamptz NOT NULL DEFAULT now()
);
-- Least privilege relative to existing separate API and receiver roles.
GRANT SELECT,INSERT,UPDATE,DELETE ON gps_rules,gps_events,gps_fleets,gps_fleet_vehicles,gps_maintenance,gps_subscriptions,gps_recovery TO gps_customer;
GRANT SELECT,INSERT ON gps_admin_audit TO gps_customer;
GRANT INSERT ON customer_accounts,customer_vehicle_access,vehicles,devices TO gps_customer;
GRANT UPDATE(active,password_hash) ON customer_accounts TO gps_customer;
GRANT DELETE ON customer_vehicle_access TO gps_customer;
GRANT SELECT(id,vehicle_id,active) ON devices TO gps_customer;
GRANT USAGE,SELECT ON SEQUENCE gps_rules_id_seq,gps_events_id_seq,gps_fleets_id_seq,gps_maintenance_id_seq,gps_admin_audit_id_seq,customer_accounts_id_seq,vehicles_id_seq,devices_id_seq TO gps_customer;
COMMIT;
