-- 002: MVP foundation
--  * billing_exempt: stores that use Atarline for free (pilot / comped stores).
--    Stripe webhooks never change these stores, and the subscription check always lets them in.
--  * store_settings: per-store configuration, so behaviour comes from settings
--    instead of being hard-coded for one store.
--  * client_devices.device_passcode is now encrypted by the app, so it needs a longer column.

ALTER TABLE tenants ADD COLUMN IF NOT EXISTS billing_exempt BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE client_devices ALTER COLUMN device_passcode TYPE TEXT;

CREATE TABLE IF NOT EXISTS store_settings (
    tenant_id UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,

    -- RECEIPTS
    receipt_paper_width_mm INTEGER NOT NULL DEFAULT 80 CHECK (receipt_paper_width_mm IN (58, 80)),
    receipt_footer TEXT,

    -- CHECKOUT
    -- Payment methods the store accepts at the counter (card payments run on the store's own terminal).
    payment_methods JSONB NOT NULL DEFAULT '["Cash", "Card"]'::jsonb,

    -- MODULES THE STORE HAS SWITCHED ON
    -- The subscription plan decides what a store is allowed to use; these decide what it actually shows.
    enabled_modules JSONB NOT NULL DEFAULT '{"repairs": true, "bill_payments": true, "serialized_inventory": true, "trade_ins": false}'::jsonb,

    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Every existing store gets default settings
INSERT INTO store_settings (tenant_id)
SELECT id FROM tenants
ON CONFLICT (tenant_id) DO NOTHING;

-- New stores get default settings automatically, however they are created
-- (Stripe signup, superadmin API, or the create-store script).
CREATE OR REPLACE FUNCTION create_default_store_settings() RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO store_settings (tenant_id) VALUES (NEW.id) ON CONFLICT (tenant_id) DO NOTHING;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS tenants_default_settings ON tenants;
CREATE TRIGGER tenants_default_settings
    AFTER INSERT ON tenants
    FOR EACH ROW EXECUTE FUNCTION create_default_store_settings();
