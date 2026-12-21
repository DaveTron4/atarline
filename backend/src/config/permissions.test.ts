import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ALL_PERMISSIONS, PRESET_ROLES, permissionsFor } from './permissions.js';

// The presets are written twice: here (for the app) and in migration 015 (for the database). They must match.
const sql = readFileSync(new URL('../../migrations/015_custom_roles.sql', import.meta.url), 'utf8');
const presetSql = sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION create_preset_roles'), sql.indexOf('$$ LANGUAGE plpgsql;'));

const sqlRole = (name: string) => {
    const start = presetSql.indexOf(`(t, '${name}',`);
    assert.ok(start >= 0, `${name} is in the migration`);
    const rest = presetSql.slice(start);
    const end = rest.indexOf('),\n') >= 0 ? rest.indexOf('),\n') : rest.indexOf(')\n');
    return [...rest.slice(0, end).matchAll(/'([a-z]+\.[a-z]+)'/g)].map((m) => m[1]);
};

test('every permission key is unique', () => {
    assert.equal(new Set(ALL_PERMISSIONS).size, ALL_PERMISSIONS.length);
});

for (const preset of PRESET_ROLES) {
    test(`the ${preset.name} preset matches migration 015`, () => {
        assert.deepEqual([...sqlRole(preset.name)].sort(), [...preset.permissions].sort());
    });
}

test('every permission in the migration is known', () => {
    for (const m of presetSql.matchAll(/'([a-z]+\.[a-z]+)'/g)) {
        assert.ok((ALL_PERMISSIONS as string[]).includes(m[1]!), `${m[1]} is in permissions.ts`);
    }
});

test('Owners and the superadmin can do everything; others only what their role lists', () => {
    assert.deepEqual(permissionsFor({ role: 'admin', is_owner: true, permissions: [] }), ALL_PERMISSIONS);
    assert.deepEqual(permissionsFor({ role: 'superadmin' }), ALL_PERMISSIONS);
    assert.deepEqual(permissionsFor({ role: 'employee', is_owner: false, permissions: ['bills.take', 'made.up', 'sales.checkout'] }),
        ['sales.checkout', 'bills.take']);
    assert.deepEqual(permissionsFor({ role: 'employee', is_owner: false, permissions: null }), []);
});
