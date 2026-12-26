BEGIN;
CREATE TABLE IF NOT EXISTS paid_plan_accounts (
 customer_id BIGINT PRIMARY KEY REFERENCES customer_accounts(id) ON DELETE CASCADE,
 account_ref CHAR(48) NOT NULL UNIQUE CHECK(account_ref ~ '^[a-f0-9]{48}$'),
 enabled BOOLEAN NOT NULL DEFAULT true
);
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
COMMIT;
