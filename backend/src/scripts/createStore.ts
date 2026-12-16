// ==========================================
// npm run store:create — set up a store by hand (no Stripe)
// ==========================================
// For pilot or comped stores, like the first store using Atarline. Creates the store and its admin login.
//
//   npm run store:create -- --name "Main Street Wireless" --store-id mainstreet \
//       --admin-username owner --admin-email owner@example.com --exempt
//
// Options:
//   --name             Store name shown in the app and on receipts (required)
//   --store-id         What staff type in "Store ID" at login; lowercase letters, numbers, hyphens (required)
//   --admin-username   The store owner's login (required)
//   --admin-email      The owner's email (optional)
//   --tier             starter | pro | enterprise (default: enterprise)
//   --exempt           Never billed: full access, Stripe never changes it
//
// The admin password is asked for in the terminal (hidden as you type) so it never ends up in your shell history.
import 'dotenv/config';
import { parseArgs } from 'node:util';
import { askHidden } from './askHidden.js';
import bcrypt from 'bcrypt';
import { pool } from '../config/database.js';
import { isSubscriptionTier } from '../config/plans.js';

const { values } = parseArgs({
  options: {
    name: { type: 'string' },
    'store-id': { type: 'string' },
    'admin-username': { type: 'string' },
    'admin-email': { type: 'string' },
    tier: { type: 'string', default: 'enterprise' },
    exempt: { type: 'boolean', default: false },
  },
});

const fail = (msg: string): never => {
  console.error(`❌ ${msg}`);
  process.exit(1);
};

const name = values.name?.trim() || fail('--name is required');
const storeId = values['store-id']?.trim().toLowerCase() || fail('--store-id is required');
const adminUsername = values['admin-username']?.trim() || fail('--admin-username is required');
const adminEmail = values['admin-email']?.trim() || null;
const tier = values.tier ?? 'enterprise';

if (!/^[a-z0-9][a-z0-9-]*[a-z0-9]$/.test(storeId) || storeId.length < 3) {
  fail('--store-id must be at least 3 characters: lowercase letters, numbers and hyphens');
}
if (!isSubscriptionTier(tier)) fail('--tier must be starter, pro or enterprise');

const readPassword = async (): Promise<string> => {
  // Allows scripted use (e.g. on a server): ADMIN_INITIAL_PASSWORD=... npm run store:create ...
  if (process.env.ADMIN_INITIAL_PASSWORD) return process.env.ADMIN_INITIAL_PASSWORD;
  return askHidden(`Password for "${adminUsername}" (not shown as you type): `);
};

const password = await readPassword();
if (!/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/.test(password)) {
  fail('Password must be at least 8 characters, with an uppercase letter, a lowercase letter and a number');
}

const db = await pool.connect();
try {
  await db.query('BEGIN');

  const existing = await db.query('SELECT 1 FROM tenants WHERE subdomain = $1', [storeId]);
  if (existing.rows.length > 0) throw new Error(`Store ID "${storeId}" is already taken`);

  const tenantRes = await db.query(
    `INSERT INTO tenants (store_name, subdomain, contact_email, subscription_status, subscription_tier, billing_exempt)
     VALUES ($1, $2, $3, 'active', $4, $5)
     RETURNING id`,
    [name, storeId, adminEmail, tier, values.exempt]
  );
  const tenantId = tenantRes.rows[0].id;

  await db.query(
    `INSERT INTO users (tenant_id, username, email, password_hash, full_name, role)
     VALUES ($1, $2, $3, $4, $2, 'admin')`,
    [tenantId, adminUsername, adminEmail, await bcrypt.hash(password, 10)]
  );

  await db.query('COMMIT');

  console.log(`✅ Created "${name}"`);
  console.log(`   Store ID: ${storeId}`);
  console.log(`   Admin:    ${adminUsername}`);
  console.log(`   Plan:     ${tier}${values.exempt ? ' (never billed)' : ''}`);
} catch (err) {
  await db.query('ROLLBACK');
  console.error(`❌ ${(err as Error).message}`);
  process.exitCode = 1;
} finally {
  db.release();
  await pool.end();
}
