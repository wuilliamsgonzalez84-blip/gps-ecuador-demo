BEGIN;
CREATE TABLE IF NOT EXISTS public.vehicle_maintenance (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 customer_id BIGINT NOT NULL,
 vehicle_id BIGINT NOT NULL,
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 80),
 due_date DATE,
 due_odometer_km INTEGER CHECK(due_odometer_km BETWEEN 0 AND 9999999),
 current_odometer_km INTEGER CHECK(current_odometer_km BETWEEN 0 AND 9999999),
 note TEXT NOT NULL DEFAULT '' CHECK(length(note)<=500),
 completed_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 FOREIGN KEY(customer_id,vehicle_id) REFERENCES public.customer_vehicle_access(customer_id,vehicle_id) ON DELETE CASCADE,
 CHECK(due_date IS NOT NULL OR due_odometer_km IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS vehicle_maintenance_customer_idx ON public.vehicle_maintenance(customer_id,id DESC);
-- Customer-specific manual driver records. Assignment is not driver identification.
CREATE TABLE IF NOT EXISTS public.vehicle_driver_assignments (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 customer_id BIGINT NOT NULL,
 vehicle_id BIGINT NOT NULL,
 driver_alias TEXT NOT NULL CHECK(length(trim(driver_alias)) BETWEEN 1 AND 80),
 started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 ended_at TIMESTAMPTZ CHECK(ended_at IS NULL OR ended_at>=started_at),
 FOREIGN KEY(customer_id,vehicle_id) REFERENCES public.customer_vehicle_access(customer_id,vehicle_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS vehicle_driver_one_active ON public.vehicle_driver_assignments(customer_id,vehicle_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS vehicle_driver_history ON public.vehicle_driver_assignments(customer_id,vehicle_id,id DESC);
CREATE TABLE IF NOT EXISTS public.vehicle_report_subscriptions (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 customer_id BIGINT NOT NULL,
 vehicle_id BIGINT NOT NULL,
 frequency TEXT NOT NULL CHECK(frequency IN ('weekly','monthly')),
 next_due TIMESTAMPTZ NOT NULL,
 FOREIGN KEY(customer_id,vehicle_id) REFERENCES public.customer_vehicle_access(customer_id,vehicle_id) ON DELETE CASCADE,
 UNIQUE(customer_id,vehicle_id,frequency)
);
CREATE INDEX IF NOT EXISTS vehicle_report_due ON public.vehicle_report_subscriptions(next_due,id);
CREATE TABLE IF NOT EXISTS public.vehicle_scheduled_reports (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 subscription_id BIGINT NOT NULL REFERENCES public.vehicle_report_subscriptions(id) ON DELETE CASCADE,
 period_start TIMESTAMPTZ NOT NULL,
 period_end TIMESTAMPTZ NOT NULL CHECK(period_end>period_start),
 summary JSONB NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(subscription_id,period_end)
);
CREATE TABLE IF NOT EXISTS public.customer_support_tickets (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 customer_id BIGINT NOT NULL REFERENCES public.customer_accounts(id) ON DELETE CASCADE,
 subject TEXT NOT NULL CHECK(length(trim(subject)) BETWEEN 1 AND 100),
 message TEXT NOT NULL CHECK(length(trim(message)) BETWEEN 1 AND 1000),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 reply TEXT CHECK(reply IS NULL OR length(trim(reply)) BETWEEN 1 AND 1000),
 replied_at TIMESTAMPTZ,
 closed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS customer_support_tickets_customer ON public.customer_support_tickets(customer_id,id DESC);
CREATE INDEX IF NOT EXISTS customer_support_tickets_open ON public.customer_support_tickets(id) WHERE closed_at IS NULL;
CREATE TABLE IF NOT EXISTS public.customer_referral_codes (
 customer_id BIGINT PRIMARY KEY REFERENCES public.customer_accounts(id) ON DELETE CASCADE,
 code TEXT NOT NULL UNIQUE CHECK(code ~ '^[A-F0-9]{18}$'),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.customer_referrals (
 referred_id BIGINT PRIMARY KEY REFERENCES public.customer_accounts(id) ON DELETE CASCADE,
 referrer_id BIGINT NOT NULL REFERENCES public.customer_referral_codes(customer_id) ON DELETE CASCADE,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 CHECK(referred_id<>referrer_id)
);
CREATE INDEX IF NOT EXISTS customer_referrals_referrer ON public.customer_referrals(referrer_id);
COMMIT;
