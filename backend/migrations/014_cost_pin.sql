-- An admin's PIN for costs: with one set, costs, commissions and profit stay hidden on that admin's login until
-- the PIN is typed (then shown for 15 minutes). For a counter computer where staff or customers can see the screen.
--
-- cost_pin_hash:         bcrypt hash of the PIN (4 to 8 digits); empty = no PIN, costs always shown to that admin
-- cost_pin_set_at:       when it was set or changed; unlocks from before it stop working
-- cost_pin_failures:     wrong tries in a row
-- cost_pin_locked_until: after 5 wrong tries the PIN can't be tried again for 15 minutes
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS cost_pin_hash TEXT,
    ADD COLUMN IF NOT EXISTS cost_pin_set_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS cost_pin_failures SMALLINT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS cost_pin_locked_until TIMESTAMPTZ;
