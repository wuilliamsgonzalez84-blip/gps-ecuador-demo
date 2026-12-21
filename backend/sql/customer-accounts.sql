BEGIN;
CREATE TABLE IF NOT EXISTS customer_accounts (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 email TEXT NOT NULL UNIQUE,
 password_hash TEXT NOT NULL,
 active BOOLEAN NOT NULL DEFAULT true,
 role TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer','admin')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE customer_accounts ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer','admin'));
CREATE TABLE IF NOT EXISTS customer_vehicle_access (
 customer_id BIGINT NOT NULL REFERENCES customer_accounts(id) ON DELETE CASCADE,
 vehicle_id BIGINT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
 PRIMARY KEY(customer_id,vehicle_id)
);
ALTER TABLE customer_vehicle_access
 ADD COLUMN IF NOT EXISTS display_name TEXT CHECK (display_name IS NULL OR length(trim(display_name)) BETWEEN 1 AND 60),
 ADD COLUMN IF NOT EXISTS map_icon TEXT NOT NULL DEFAULT 'default' CHECK (map_icon IN ('default','car','pickup','motorcycle','truck'));
CREATE TABLE IF NOT EXISTS customer_sessions (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 customer_id BIGINT NOT NULL REFERENCES customer_accounts(id) ON DELETE CASCADE,
 token_hash CHAR(64) NOT NULL UNIQUE,
 expires_at TIMESTAMPTZ NOT NULL,
 revoked_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS customer_sessions_customer_id_idx ON customer_sessions(customer_id);
CREATE TABLE IF NOT EXISTS vehicle_location_shares (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 customer_id BIGINT NOT NULL,
 vehicle_id BIGINT NOT NULL,
 token_hash CHAR(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 expires_at TIMESTAMPTZ NOT NULL CHECK (expires_at>created_at AND expires_at<=created_at+interval '4 hours'),
 FOREIGN KEY (customer_id,vehicle_id) REFERENCES customer_vehicle_access(customer_id,vehicle_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS location_shares_customer_idx ON vehicle_location_shares(customer_id,expires_at);
-- Optional server-side second factor. No factor is enabled for any existing account.
CREATE TABLE IF NOT EXISTS customer_mfa (
 customer_id BIGINT PRIMARY KEY REFERENCES customer_accounts(id) ON DELETE CASCADE,
 secret_cipher TEXT NOT NULL,
 enabled BOOLEAN NOT NULL DEFAULT false,
 pending_expires_at TIMESTAMPTZ,
 last_used_step BIGINT CHECK(last_used_step IS NULL OR last_used_step>=0),
 recovery_hashes TEXT[] NOT NULL DEFAULT '{}',
 CHECK((enabled AND pending_expires_at IS NULL) OR (NOT enabled AND pending_expires_at IS NOT NULL))
);
COMMIT;
