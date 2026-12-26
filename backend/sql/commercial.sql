BEGIN;
CREATE TABLE IF NOT EXISTS public.customer_setup_tokens (
 token_hash CHAR(64) PRIMARY KEY,
 customer_id BIGINT NOT NULL REFERENCES public.customer_accounts(id) ON DELETE CASCADE,
 expires_at TIMESTAMPTZ NOT NULL,
 consumed_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.customer_setup_tokens ADD COLUMN IF NOT EXISTS purpose TEXT NOT NULL DEFAULT 'admin' CHECK (purpose IN ('admin','email_recovery'));
CREATE INDEX IF NOT EXISTS customer_setup_tokens_customer_idx ON public.customer_setup_tokens(customer_id);
CREATE TABLE IF NOT EXISTS public.admin_audit (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 admin_id BIGINT NOT NULL REFERENCES public.customer_accounts(id),
 action TEXT NOT NULL,
 target_id BIGINT,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.customer_fleets (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 customer_id BIGINT NOT NULL REFERENCES public.customer_accounts(id) ON DELETE CASCADE,
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 80),
 UNIQUE(customer_id,name),
 UNIQUE(id,customer_id)
);
CREATE TABLE IF NOT EXISTS public.fleet_vehicles (
 fleet_id BIGINT NOT NULL,
 customer_id BIGINT NOT NULL,
 vehicle_id BIGINT NOT NULL,
 PRIMARY KEY(fleet_id,vehicle_id),
 FOREIGN KEY(fleet_id,customer_id) REFERENCES public.customer_fleets(id,customer_id) ON DELETE CASCADE,
 FOREIGN KEY(customer_id,vehicle_id) REFERENCES public.customer_vehicle_access(customer_id,vehicle_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS public.customer_service_plans (
 customer_id BIGINT PRIMARY KEY REFERENCES public.customer_accounts(id) ON DELETE CASCADE,
 plan_name TEXT NOT NULL CHECK(length(trim(plan_name)) BETWEEN 1 AND 80),
 status TEXT NOT NULL CHECK(status IN ('active','pending','overdue','paused')),
 renewal_date DATE,
 monthly_cents INTEGER NOT NULL CHECK(monthly_cents BETWEEN 0 AND 10000000),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS push_registrations (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 fid TEXT NOT NULL UNIQUE CHECK (fid ~ '^[A-Za-z0-9_-]{22}$'),
 binding TEXT NOT NULL CHECK (binding ~ '^[a-f0-9]{32}$'),
 customer_id BIGINT NOT NULL REFERENCES customer_accounts(id) ON DELETE CASCADE,
 session_id BIGINT NOT NULL UNIQUE REFERENCES customer_sessions(id) ON DELETE CASCADE,
 starts_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 mute_until TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS push_deliveries (
 registration_id BIGINT NOT NULL REFERENCES push_registrations(id) ON DELETE CASCADE,
 event_id BIGINT NOT NULL REFERENCES vehicle_alert_events(id) ON DELETE CASCADE,
 result TEXT NOT NULL DEFAULT 'claimed' CHECK(result IN ('claimed','sent','failed')),
 PRIMARY KEY(registration_id,event_id)
);
CREATE TABLE IF NOT EXISTS fleet_members (
 fleet_id BIGINT NOT NULL,
 owner_id BIGINT NOT NULL,
 member_id BIGINT NOT NULL REFERENCES customer_accounts(id) ON DELETE CASCADE,
 role TEXT NOT NULL CHECK(role IN ('viewer','manager')),
 PRIMARY KEY(fleet_id,member_id),
 CHECK(owner_id<>member_id),
 FOREIGN KEY(fleet_id,owner_id) REFERENCES customer_fleets(id,customer_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS fleet_members_member_idx ON fleet_members(member_id);
CREATE TABLE IF NOT EXISTS stripe_test_checkout (
 attempt TEXT PRIMARY KEY CHECK(attempt ~ '^[a-f0-9]{48}$'),
 customer_id BIGINT NOT NULL REFERENCES customer_accounts(id) ON DELETE CASCADE,
 amount_cents INTEGER NOT NULL CHECK(amount_cents BETWEEN 50 AND 10000000),
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','open','active','expired','canceled')),
 stripe_session TEXT UNIQUE,
 checkout_url TEXT,
 stripe_subscription TEXT UNIQUE,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 last_event_at BIGINT NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS stripe_test_one_current_idx ON stripe_test_checkout(customer_id) WHERE status IN ('pending','open','active');
CREATE TABLE IF NOT EXISTS stripe_test_events (
 event_id TEXT PRIMARY KEY,
 event_type TEXT NOT NULL,
 received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS stripe_test_invoices (
 invoice_id TEXT PRIMARY KEY,
 checkout_attempt TEXT NOT NULL REFERENCES stripe_test_checkout(attempt) ON DELETE CASCADE,
 status TEXT NOT NULL CHECK(status IN ('paid','failed')),
 amount_cents INTEGER NOT NULL CHECK(amount_cents>=0),
 currency TEXT NOT NULL CHECK(currency='usd'),
 last_event_at BIGINT NOT NULL
);
COMMIT;

-- Commercial payment schema; kept additive for existing accounts.
BEGIN;
CREATE TABLE IF NOT EXISTS paid_plan_accounts (
 customer_id BIGINT PRIMARY KEY REFERENCES customer_accounts(id) ON DELETE CASCADE,
 account_ref CHAR(48) NOT NULL UNIQUE CHECK(account_ref ~ '^[a-f0-9]{48}$'),
 enabled BOOLEAN NOT NULL DEFAULT true
);
ALTER TABLE public.paid_plan_accounts ADD COLUMN IF NOT EXISTS managed_access BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS paid_plan_orders (
 id CHAR(48) PRIMARY KEY CHECK(id ~ '^[a-f0-9]{48}$'),
 customer_id BIGINT NOT NULL REFERENCES paid_plan_accounts(customer_id),
 plan_id TEXT NOT NULL CHECK(plan_id IN ('ruta_esencial','centinela_360','flota_elite_5')),
 provider TEXT NOT NULL CHECK(provider IN ('stripe','play')),
 amount_cents INTEGER NOT NULL CHECK(amount_cents IN (799,1099,4245)),
 vehicles INTEGER NOT NULL CHECK(vehicles IN (1,5)),
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','active','past_due','expired','canceled')),
 external_id TEXT UNIQUE, checkout_session TEXT UNIQUE, checkout_url TEXT, stripe_customer TEXT,
 play_token_cipher TEXT, renewal_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 verified_at TIMESTAMPTZ,
 CHECK((plan_id='ruta_esencial' AND amount_cents=799 AND vehicles=1) OR (plan_id='centinela_360' AND amount_cents=1099 AND vehicles=1) OR (plan_id='flota_elite_5' AND amount_cents=4245 AND vehicles=5))
);
CREATE UNIQUE INDEX IF NOT EXISTS paid_plan_one_current ON paid_plan_orders(customer_id) WHERE status IN ('pending','active','past_due');
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='gps_customer') THEN
  GRANT SELECT,INSERT,UPDATE ON public.paid_plan_accounts,public.paid_plan_orders TO gps_customer;
 END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='gps_receiver') THEN
  GRANT SELECT(customer_id,managed_access) ON public.paid_plan_accounts TO gps_receiver;
  GRANT SELECT(customer_id,plan_id,status,verified_at,renewal_at) ON public.paid_plan_orders TO gps_receiver;
 END IF;
END $$;
COMMIT;
