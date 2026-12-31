// The v3 upgrade: entry kinds, categories (tags), transfer links and people.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boot, balances, createV1, device, withServer } from './support/devices.ts';
import { ensureRemoteSchema } from '../src/lib/sync.ts';
import { CREATE_V2, NOW_MS } from '../src/lib/schema.ts';
import { MemoryStore, type AccountRow, type TransactionRow } from '../src/lib/localStore.ts';

const OLD_ACCOUNT = { id: 1, name: 'Cash', icon: 'wallet', updated_at: 5, deleted: 0, dirty: 0 } as unknown as AccountRow;
const oldEntry = (id: number, title: string, amount: number) => ({
    id, account_id: 1, title, amount, category: 'Cash', date_added: 'not timed', created_at: id, updated_at: 5, deleted: 0, dirty: 0,
} as unknown as TransactionRow);

test('v2 database upgrades in place', () => withServer(async (url, server) => {
    for (const sql of CREATE_V2) server.db.exec(sql);
    server.db.exec(`
        INSERT INTO account (id, name) VALUES (1, 'Cash');
        INSERT INTO "transaction" (id, account_id, title, amount, category) VALUES
            (1, 1, 'Initial setup balance', 100, 'Cash'), (2, 1, 'tea', -30.5, 'Cash');
    `);
    const a = await boot(device(url));
    assert.equal(await ensureRemoteSchema(a.client), 'v2');
    assert.equal(await ensureRemoteSchema(a.client), 'v3');
    await a.repo.sync();
    assert.deepEqual(balances(a), { Cash: 69.5 });
    assert.equal(a.store.transactions.get(1)!.kind, 'opening');
    assert.equal(a.store.transactions.get(2)!.kind, 'normal');
}));

test('v1 database upgrades straight to v3', () => withServer(async (url, server) => {
    createV1(server.db);
    server.db.exec(`
        INSERT INTO account VALUES (1, 'Drifted', 75, 'bank');
        INSERT INTO "transaction" VALUES (1, 'Initial setup balance', 50, 'Drifted', 'not timed');
    `);
    const a = await boot(device(url));
    assert.equal(await ensureRemoteSchema(a.client), 'v1');
    assert.equal(await ensureRemoteSchema(a.client), 'v3');
    await a.repo.sync();
    assert.deepEqual(balances(a), { Drifted: 75 });
    assert.ok([...a.store.transactions.values()].every((t) => t.kind === 'opening'), 'carried-over balances are openings too');
}));

test('old local rows get defaults', async () => {
    const store = new MemoryStore();
    store.accounts.set(1, OLD_ACCOUNT);
    store.transactions.set(1, oldEntry(1, 'Initial setup balance', 100));
    store.transactions.set(2, oldEntry(2, 'tea', -10));
    const a = await boot(device('http://127.0.0.1:9', store));
    a.online = false;
    await a.repo.updateAccount(1, 'Cash box', 'wallet'); // writes the account back with its defaults
    assert.equal(store.accounts.get(1)!.kind, 'tab');
    await a.repo.deleteTransaction(1);
    await a.repo.deleteTransaction(2);
    a.repo.stop();
    const pick = ({ kind, tag, transfer_id }: TransactionRow) => ({ kind, tag, transfer_id });
    assert.deepEqual(pick(store.transactions.get(1)!), { kind: 'opening', tag: null, transfer_id: null });
    assert.deepEqual(pick(store.transactions.get(2)!), { kind: 'normal', tag: null, transfer_id: null });
});

test('an upgraded device downloads everything once', () => withServer(async (url, server) => {
    const a = await boot(device(url));
    await a.repo.addAccount('Cash', 100, 'wallet');
    await a.repo.adjustAccount(a.repo.getView().accounts[0].id, -10, 'tea');
    await a.repo.sync();
    server.db.exec(`UPDATE "transaction" SET tag = 'food' WHERE title = 'tea'`);

    // Device B ran 1.2.0: it has already passed this upload and ignored the new columns.
    const store = new MemoryStore();
    for (const r of a.store.accounts.values()) store.accounts.set(r.id, { ...r, kind: undefined } as unknown as AccountRow);
    for (const r of a.store.transactions.values()) store.transactions.set(r.id, { ...r, tag: undefined, kind: undefined } as unknown as TransactionRow);
    store.meta = { cursor: Date.now() + 3_600_000, lastSyncedAt: Date.now() };
    const b = await boot(device(url, store));
    await b.repo.sync();
    assert.equal([...store.transactions.values()].find((t) => t.title === 'tea')!.tag, 'food');
    assert.equal(store.meta.schema, 3);
}));

test('renaming from a device that does not know about people keeps the person a person', () => withServer(async (url, server) => {
    const a = await boot(device(url));
    await a.repo.addAccount('Ravi', 0, 'card');
    await a.repo.sync();
    const id = a.repo.getView().accounts[0].id;
    server.db.exec(`UPDATE account SET kind = 'person'`);
    await a.repo.updateAccount(id, 'Ravi K', 'card'); // still believes it is a tab
    await a.repo.sync();
    assert.equal(a.store.accounts.get(id)!.kind, 'person');
    assert.equal(a.store.accounts.get(id)!.name, 'Ravi K');
}));

test('a 1.2.0 upload keeps the new columns', () => withServer(async (url, server) => {
    const a = await boot(device(url));
    await a.repo.addAccount('Cash', 100, 'wallet');
    await a.repo.adjustAccount(a.repo.getView().accounts[0].id, -10, 'tea');
    await a.repo.sync();
    server.db.exec(`UPDATE "transaction" SET tag = 'food', transfer_id = 7 WHERE title = 'tea'`);
    const row = [...a.store.transactions.values()].find((t) => t.title === 'tea')!;
    // Exactly what 1.2.0 runs (commit 888339b):
    server.db.prepare(`INSERT INTO "transaction" (id, account_id, title, amount, category, date_added, created_at, updated_at, deleted, synced_at)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ${NOW_MS})
                      ON CONFLICT(id) DO UPDATE SET account_id = excluded.account_id, title = excluded.title, amount = excluded.amount,
                          category = excluded.category, date_added = excluded.date_added, created_at = excluded.created_at,
                          updated_at = excluded.updated_at, deleted = MAX("transaction".deleted, excluded.deleted), synced_at = excluded.synced_at
                      WHERE excluded.updated_at > "transaction".updated_at OR excluded.deleted > "transaction".deleted`)
        .run(row.id, row.account_id, 'tea', -12, 'Cash', row.date_added, row.created_at, row.updated_at + 1, 0);
    const after = server.db.prepare(`SELECT amount, tag, transfer_id FROM "transaction" WHERE id = ?`).get(row.id) as any;
    assert.deepEqual({ ...after }, { amount: -12, tag: 'food', transfer_id: 7 });
}));
