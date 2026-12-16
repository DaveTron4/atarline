// ==========================================
// npm run db:reset — DEVELOPMENT ONLY
// ==========================================
// Wipes the database, rebuilds it from the migrations in backend/migrations,
// then fills it with test data (see SEED_USERS.txt for the logins).
// The schema lives ONLY in the migrations; this file only inserts data.
import 'dotenv/config';
import bcrypt from 'bcrypt';
import { pool } from '../config/database.js';
import { runMigrations } from './migrate.js';
import { encryptField } from '../utils/crypto.js';

// Safety Check: Prevent running in production
if (process.env.NODE_ENV === 'production') {
    console.error("❌ DANGER: You cannot run db:reset in production!");
    process.exit(1);
}

if (!process.env.ADMIN_PASSWORD) {
    console.error("❌ ADMIN_PASSWORD must be set: it is the password for every seeded user.");
    process.exit(1);
}

// ==========================================
// 1. TENANTS
// ==========================================

const seedTenantsTable = async () => {
    // System tenant for superadmin
    await pool.query(`
        INSERT INTO tenants (store_name, subdomain, contact_email, subscription_status)
        VALUES ('System', 'system', 'superadmin@atarline.com', 'active')
    `);

    // Tenant 1: Atarline Tech Repair
    await pool.query(`
        INSERT INTO tenants (store_name, subdomain, contact_email, contact_phone, address_line1, address_city, address_state, address_zip, subscription_status, subscription_tier)
        VALUES ('Atarline Tech Repair', 'atarline', 'info@atarline.com', '404-123-4567', '123 Main St', 'Atlanta', 'GA', '30018', 'active', 'pro')
    `);

    // Tenant 2: QuickFix Mobile
    await pool.query(`
        INSERT INTO tenants (store_name, subdomain, contact_email, contact_phone, address_line1, address_city, address_state, address_zip, subscription_status, subscription_tier)
        VALUES ('QuickFix Mobile', 'quickfix', 'hello@quickfix.com', '770-555-1234', '456 Peachtree Rd', 'Decatur', 'GA', '30030', 'active', 'starter')
    `);

    // New stores start with no tax; the test stores use 8%
    await pool.query(`UPDATE tenants SET tax_rate = 0.08 WHERE subdomain IN ('atarline', 'quickfix')`);

    console.log("🌱 Tenants seeded (system + atarline + quickfix)");
};

const getTenantId = async (subdomain: string = 'atarline') => {
    const res = await pool.query("SELECT id FROM tenants WHERE subdomain = $1 LIMIT 1", [subdomain]);
    return res.rows[0]?.id;
};

// ==========================================
// 1. USERS (Admins & Employees)
// ==========================================

const seedUsersTable = async () => {
    const systemTenantId = await getTenantId('system');
    const atarlineTenantId = await getTenantId('atarline');
    const quickfixTenantId = await getTenantId('quickfix');
    const password = await bcrypt.hash(process.env.ADMIN_PASSWORD as string, 10);

    // Superadmin (lives under system tenant)
    await pool.query(`
        INSERT INTO users (tenant_id, username, password_hash, full_name, email, role)
        VALUES ($1, $2, $3, $4, $5, $6)
    `, [systemTenantId, 'David', password, 'David Super', 'david@atarline.com', 'superadmin']);

    // Atarline: Admin
    await pool.query(`
        INSERT INTO users (tenant_id, username, password_hash, full_name, email, role)
        VALUES ($1, $2, $3, $4, $5, $6)
    `, [atarlineTenantId, 'atarlineAdmin', password, 'Atarline Admin', 'admin@atarline.com', 'admin']);

    // Atarline: Employee
    await pool.query(`
        INSERT INTO users (tenant_id, username, password_hash, full_name, email, role)
        VALUES ($1, $2, $3, $4, $5, $6)
    `, [atarlineTenantId, 'atarlineEmployee', password, 'Atarline Employee', 'employee@atarline.com', 'employee']);

    // QuickFix: Admin
    await pool.query(`
        INSERT INTO users (tenant_id, username, password_hash, full_name, email, role)
        VALUES ($1, $2, $3, $4, $5, $6)
    `, [quickfixTenantId, 'qfAdmin', password, 'QuickFix Admin', 'admin@quickfix.com', 'admin']);

    // QuickFix: Employee
    await pool.query(`
        INSERT INTO users (tenant_id, username, password_hash, full_name, email, role)
        VALUES ($1, $2, $3, $4, $5, $6)
    `, [quickfixTenantId, 'qfEmployee', password, 'QuickFix Employee', 'employee@quickfix.com', 'employee']);

    console.log("🌱 Users seeded (1 superadmin + 2 admins + 2 employees)");
};

// ==========================================
// 2. CLIENTS (The People)
// ==========================================

const seedClientsTable = async () => {
    const tenantId = await getTenantId();
    await pool.query(`
        INSERT INTO clients (tenant_id, full_name, phone_number, email, zip_code, status, notes, last_visit)
        VALUES ($1, 'John Doe', '404-698-9528', 'john.doe@example.com', '30018', 'Active', 'Prefer text reminders', CURRENT_TIMESTAMP)
    `, [tenantId]);
    console.log("🌱 Clients seeded");
};


// ==========================================
// 3. CARRIERS & CUSTOMER ACCOUNTS (bill payments)
// ==========================================

const seedSubscriptionsTable = async () => {
    const tenantId = await getTenantId();
    const clientRes = await pool.query(
        "SELECT id FROM clients WHERE full_name = 'John Doe' LIMIT 1"
    );
    const clientId = clientRes.rows[0]?.id;

    if (!clientId) {
        console.warn('⚠️ No client found for subscription seed');
        return;
    }

    // The store's carriers: how each pays commission, and the fee the store charges per payment
    await pool.query(`
        INSERT INTO carriers (tenant_id, name, service_type, commission_type, commission_value, customer_fee) VALUES
            ($1, 'Metro by T-Mobile', 'Phone', 'percent', 3.00, 3.00),
            ($1, 'T-Mobile', 'Phone', 'percent', 2.00, 0),
            ($1, 'Cricket Wireless', 'Phone', 'flat', 1.50, 3.00),
            ($1, 'Xfinity', 'Internet', 'none', 0, 0)
    `, [tenantId]);
    // "Carrier dealer site" is added for every store by the migration
    await pool.query(
        "INSERT INTO bill_payment_services (tenant_id, name) VALUES ($1, 'Multi-carrier payment portal')",
        [tenantId]
    );

    await pool.query(`
        INSERT INTO subscriptions (tenant_id, client_id, service_type, carrier_id, carrier, account_number, plan_amount, payment_due_day)
        SELECT $1, $2, 'Phone', id, name, '4046989528', 50.00, 15 FROM carriers WHERE tenant_id = $1 AND name = 'T-Mobile'
    `, [tenantId, clientId]);

    await pool.query(`
        INSERT INTO subscriptions (tenant_id, client_id, service_type, carrier_id, carrier, account_number, plan_amount, payment_due_day)
        SELECT $1, $2, 'Internet', id, name, '8774-1029-3384', 89.99, 1 FROM carriers WHERE tenant_id = $1 AND name = 'Xfinity'
    `, [tenantId, clientId]);

    console.log("🌱 Carriers and accounts seeded (T-Mobile & Xfinity for John Doe)");
};

// ==========================================
// 4. PRODUCTS (Inventory)
// ==========================================

const seedProductsTable = async () => {
    const tenantId = await getTenantId();
    // 1. Generic Wallet Case for iPhone 15
    await pool.query(`
        INSERT INTO products 
        (tenant_id, name, barcode, category, is_generic, price, cost, stock_quantity, properties)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
    `, [
        tenantId,
        'Wallet Case (iPhone 15)',
        'GEN-WAL-IP15',
        'Case', 
        true,
        15.00, 
        3.00, 
        10, 
        '{"brand": "Generic", "compatibility": "iPhone 15", "color": "Black"}'
    ]);

    // 2. Generic Wallet Case for Samsung S24
    await pool.query(`
        INSERT INTO products 
        (tenant_id, name, barcode, category, is_generic, price, cost, stock_quantity, properties)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
    `, [
        tenantId,
        'Wallet Case (Samsung S24)', 
        'GEN-WAL-S24', 
        'Case', 
        true, 
        15.00, 
        3.00, 
        10, 
        '{"brand": "Generic", "compatibility": "Samsung S24", "color": "Black"}'
    ]);

    // 3. A "True" Brand Name Product (Otterbox)
    await pool.query(`
        INSERT INTO products 
        (tenant_id, name, barcode, category, is_generic, price, cost, stock_quantity, properties)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
    `, [
        tenantId,
        'Otterbox Defender (iPhone 15)', 
        '840104290001',
        'Case', 
        false,
        59.99, 
        30.00, 
        5, 
        '{"brand": "Otterbox", "compatibility": "iPhone 15", "type": "Rugged"}'
    ]);

    // 4. A repair part (screen) used on repair tickets
    await pool.query(`
        INSERT INTO products
        (tenant_id, name, barcode, category, is_generic, price, cost, stock_quantity, min_stock_level, properties)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
    `, [
        tenantId,
        'iPhone 13 Screen (OLED)',
        'PART-SCR-IP13',
        'Part',
        true,
        89.00,
        38.00,
        6,
        2,
        '{"compatibility": "iPhone 13", "type": "Screen"}'
    ]);

    // 5. Phones sold by IMEI: each phone is a unit with its own IMEI, condition and carrier lock
    const phoneRes = await pool.query(`
        INSERT INTO products
        (tenant_id, name, barcode, category, price, cost, stock_quantity, min_stock_level, track_imei, properties)
        VALUES
            ($1, 'Samsung Galaxy A15 5G 64GB', '887276123456', 'Phone', 179.99, 120.00, 0, 2, TRUE, '{"brand": "Samsung"}'),
            ($1, 'iPhone 12 64GB', 'PH-IP12-64', 'Phone', 299.00, 210.00, 0, 1, TRUE, '{"brand": "Apple"}')
        RETURNING id, name
    `, [tenantId]);
    const [galaxy, iphone] = phoneRes.rows;
    await pool.query(`
        INSERT INTO product_units (tenant_id, product_id, imei, condition, carrier_lock, color, cost, price) VALUES
            ($1, $2, '351234567890124', 'New', 'Unlocked', 'Black', 120.00, NULL),
            ($1, $2, '351234567890132', 'New', 'Unlocked', 'Blue', 120.00, NULL),
            ($1, $2, '355555000011118', 'Like new', 'Metro by T-Mobile', 'Black', 95.00, 149.99),
            ($1, $3, '359876543210983', 'Refurbished', 'Unlocked', 'White', 210.00, NULL)
    `, [tenantId, galaxy.id, iphone.id]);
    await pool.query(`
        UPDATE products p SET stock_quantity =
            (SELECT COUNT(*) FROM product_units u WHERE u.product_id = p.id AND u.status = 'in_stock')
        WHERE p.track_imei AND p.tenant_id = $1
    `, [tenantId]);

    console.log("🌱 Products seeded");
};

// ==========================================
// 5. SALES & ITEMS
// ==========================================

const seedSalesTables = async () => {
    const tenantId = await getTenantId();
    const userRes = await pool.query(
        "SELECT id FROM users WHERE username = 'atarlineEmployee' LIMIT 1"
    );
    const clientRes = await pool.query(
        "SELECT id FROM clients WHERE full_name = 'John Doe' LIMIT 1"
    );
    const productRes = await pool.query(
        "SELECT id, price FROM products WHERE barcode = 'GEN-WAL-IP15' LIMIT 1"
    );

    const userId = userRes.rows[0]?.id;
    const clientId = clientRes.rows[0]?.id;
    const productId = productRes.rows[0]?.id;
    const productPrice = productRes.rows[0]?.price;

    if (!userId || !clientId || !productId) {
        console.warn('⚠️ Missing seed data for sales');
        return;
    }

    // $15.00 + 8% tax
    const saleRes = await pool.query(
        `INSERT INTO sales (tenant_id, user_id, client_id, receipt_number, subtotal, tax_amount, total_amount, payment_method)
         VALUES ($1, $2, $3, 1, $4, 1.20, $4 + 1.20, $5)
         RETURNING id`,
        [tenantId, userId, clientId, productPrice, 'Cash']
    );
    await pool.query('UPDATE store_settings SET next_sale_receipt_number = 2 WHERE tenant_id = $1', [tenantId]);

    const saleId = saleRes.rows[0]?.id;
    if (!saleId) {
        console.warn('⚠️ Failed to seed sale item');
        return;
    }

    await pool.query(
        `INSERT INTO sale_items (tenant_id, sale_id, product_id, description, quantity, price_at_sale, list_price, tax_amount)
         VALUES ($1, $2, $3, 'Wallet Case (iPhone 15)', $4, $5, $5, 1.20)`,
        [tenantId, saleId, productId, 1, productPrice]
    );

    console.log('🌱 Sales seeded (1 sale + 1 item)');
};

// ==========================================
// 6. PAYMENT HISTORY (For Subscriptions)
// ==========================================

const seedPaymentHistoryTable = async () => {
    const tenantId = await getTenantId();
    const accountRes = await pool.query(
        "SELECT id, client_id, carrier_id, carrier, account_number FROM subscriptions WHERE tenant_id = $1 ORDER BY id ASC LIMIT 1",
        [tenantId]
    );
    const account = accountRes.rows[0];

    if (!account) {
        console.warn('⚠️ No subscription found for payment history seed');
        return;
    }

    // Last month's T-Mobile payment: $50 sent to the carrier, 2% commission expected
    await pool.query(
        `INSERT INTO payment_history (tenant_id, receipt_number, subscription_id, client_id, carrier_id, carrier_name,
             account_number, payment_service_id, payment_service_name, amount_paid, customer_fee, payment_method,
             confirmation_number, commission_amount, user_id, status, paid_at)
         SELECT $1, 1, $2, $3, $4, $5, $6, svc.id, svc.name, 50.00, 0, 'Cash', 'TMO-58213904', 1.00,
                (SELECT id FROM users WHERE tenant_id = $1 ORDER BY id LIMIT 1), 'Paid', NOW() - INTERVAL '25 days'
         FROM bill_payment_services svc WHERE svc.tenant_id = $1 AND svc.name = 'Carrier dealer site'`,
        [tenantId, account.id, account.client_id, account.carrier_id, account.carrier, account.account_number]
    );
    await pool.query('UPDATE store_settings SET next_bill_receipt_number = 2 WHERE tenant_id = $1', [tenantId]);

    console.log('🌱 Bill payment seeded');
};

// ==========================================
// 7. REPAIR TICKETS
// ==========================================



const seedRepairTicketsTable = async () => {
    const tenantId = await getTenantId();
    const clientRes = await pool.query(
        "SELECT id FROM clients WHERE full_name = 'John Doe' LIMIT 1"
    );
    const clientId = clientRes.rows[0]?.id;

    if (!clientId) {
        console.warn('⚠️ No client found for repair ticket seed');
        return;
    }

    await pool.query(
        `INSERT INTO repair_tickets
        (tenant_id, ticket_number, client_id, issue_description, condition_notes, status, estimated_cost, charge_amount, promised_at)
        VALUES ($1, 1, $2, $3, $4, $5, $6, $6, NOW() + INTERVAL '1 day')`,
        [tenantId, clientId, 'Screen cracked, touch unresponsive', 'Scratches on the back glass', 'In Progress', 149.00]
    );
    await pool.query('UPDATE store_settings SET next_repair_ticket_number = 2 WHERE tenant_id = $1', [tenantId]);

    console.log('🌱 Repair tickets seeded');
};


// ==========================================
// 8. CLIENT DEVICES
// ==========================================
const seedClientDevicesTable = async () => {
    const tenantId = await getTenantId();
    const clientRes = await pool.query(
        "SELECT id FROM clients WHERE full_name = 'John Doe' AND tenant_id = $1 LIMIT 1",
        [tenantId]
    );
    const clientId = clientRes.rows[0]?.id;
    if (!clientId) return;

    const deviceRes = await pool.query(
        `INSERT INTO client_devices (tenant_id, client_id, device_type, manufacturer, model, imei_serial, color, device_passcode)
         VALUES ($1, $2, 'Phone', 'Apple', 'iPhone 13', '356938035643809', 'Blue', $3)
         RETURNING id`,
        [tenantId, clientId, encryptField('123456')]
    );

    // Attach the device to the seeded repair ticket
    await pool.query(
        'UPDATE repair_tickets SET device_id = $1 WHERE tenant_id = $2 AND client_id = $3',
        [deviceRes.rows[0].id, tenantId, clientId]
    );

    console.log('🌱 Client devices seeded');
};

// ==========================================
// MAIN RESET FUNCTION
// ==========================================
const reset = async () => {
    try {
        console.log("🚀 Starting Database Reset...");

        // Wipe everything, then rebuild from migrations
        await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
        await runMigrations(pool);

        console.log("--------------------------------");

        // Seed Tables
        await seedTenantsTable();
        await seedUsersTable();
        await seedClientsTable();
        await seedSubscriptionsTable();
        await seedProductsTable();
        await seedSalesTables();
        await seedPaymentHistoryTable();
        await seedRepairTicketsTable();
        await seedClientDevicesTable();

        console.log("✅ Database Reset Complete!");
    } catch (err) {
        console.error("⚠️ Database Reset Failed:", err);
        process.exitCode = 1;
    } finally {
        await pool.end();
    }
};

reset();
