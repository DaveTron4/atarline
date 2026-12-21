-- More about each phone in stock, the things a buyer asks and a store checks before selling a used phone.
--
-- battery_health:  the battery's health in percent (Settings > Battery on an iPhone), empty if not checked.
-- activation_lock: iCloud / Google account lock: 'Off' (ready to sell) or 'On' (still signed in to someone's
--                  account; can't be set up by a buyer). Empty = not checked.
-- imei_status:     the IMEI blacklist check: 'Clean', 'Blacklisted' (reported lost or stolen) or
--                  'Unpaid balance' (still being paid off at a carrier). Empty = not checked.
-- source:          where the phone came from: a supplier, or "Trade-in" and who from.
ALTER TABLE product_units
    ADD COLUMN IF NOT EXISTS battery_health SMALLINT CHECK (battery_health BETWEEN 0 AND 100),
    ADD COLUMN IF NOT EXISTS activation_lock VARCHAR(10) CHECK (activation_lock IN ('Off', 'On')),
    ADD COLUMN IF NOT EXISTS imei_status VARCHAR(20) CHECK (imei_status IN ('Clean', 'Blacklisted', 'Unpaid balance')),
    ADD COLUMN IF NOT EXISTS source VARCHAR(100);
