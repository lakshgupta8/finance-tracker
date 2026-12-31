// Problems found in the review of 1.3.0, each reproduced here.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boot, balances, device, sleep, withServer, type Device } from './support/devices.ts';
import { MemoryStore, type AccountRow, type TransactionRow } from '../src/lib/localStore.ts';
import { notesToSort, sortNotes, type NoteToSort } from '../src/lib/categorize.ts';
import { ClaudeError, createAsk } from '../src/lib/claude.ts';
import { DEFAULT_CATEGORIES } from '../src/lib/categories.ts';

const names = (d: Device) => d.repo.getView().categories.map((c) => c.name);
const find = (d: Device, title: string) => d.repo.getView().transactions.find((t) => t.title === title)!;
const tab = (d: Device) => d.repo.getView().accounts[0].id;

test('nothing is written after disconnecting, so reconnecting downloads everything', () => withServer(async (url, server) => {
    const store = new MemoryStore();
    const a = await boot(device(url, store));
    await a.repo.addAccount('Cash', 100, 'wallet');
    await a.repo.sync();
    server.db.exec(`UPDATE account SET synced_at = synced_at - 86400000; UPDATE "transaction" SET synced_at = synced_at - 86400000`);
    const syncing = a.repo.sync();
    await a.repo.destroyLocalCopy();
    await assert.rejects(a.repo.addAiRules([{ note: 'tea', dir: 'out', c: 'food' }]));
    await syncing;
    await sleep(500); // longer than the delay before a background sync
    assert.deepEqual([store.meta.cursor, store.accounts.size, store.settings.size], [0, 0, 0]);
    const again = await boot(device(url, store));
    await again.repo.sync();
    assert.deepEqual(balances(again), { Cash: 100 });
}));

test('removing the key stops the batches that are left', async () => {
    const notes: NoteToSort[] = Array.from({ length: 90 }, (_, i) => ({ note: `n${i}`, dir: 'out' }));
    let calls = 0;
    await sortNotes(notes, DEFAULT_CATEGORIES, async () => { calls++; return []; }, async () => undefined, undefined, () => calls >= 1);
    assert.equal(calls, 1);
});

test('category edits on two offline devices are merged', () => withServer(async (url) => {
    const a = await boot(device(url));
    await a.repo.addAccount('Cash', 100, 'wallet');
    await a.repo.adjustAccount(tab(a), -5, 'dog food');
    await a.repo.sync();
    const b = await boot(device(url));
    await b.repo.sync();
    a.online = b.online = false;
    await a.repo.changeCategories((l) => [...l, { id: 'cpets', name: 'Pets' }]);
    await a.repo.setEntryCategory(find(a, 'dog food').id, 'cpets');
    await sleep(10);
    await b.repo.changeCategories((l) => l.filter((c) => c.id !== 'gifts').map((c) => (c.id === 'food' ? { ...c, name: 'Eating out' } : c)));
    a.online = b.online = true;
    for (const d of [a, b, a]) await d.repo.sync();
    for (const d of [a, b]) {
        assert.ok(names(d).includes('Pets') && names(d).includes('Eating out') && !names(d).includes('Food') && !names(d).includes('Gifts'), names(d).join());
        assert.equal(find(d, 'dog food').categoryId, 'cpets');
    }
    const fresh = await boot(device(url)); // edits the starter list before its first download
    await fresh.repo.changeCategories((l) => l.map((c) => (c.id === 'rent' ? { ...c, name: 'Home' } : c)));
    await fresh.repo.sync();
    assert.ok(names(fresh).includes('Pets') && names(fresh).includes('Home') && names(fresh).includes('Eating out'));
}));

test('two devices adding the same category name do not block later edits', () => withServer(async (url) => {
    const a = await boot(device(url));
    const b = await boot(device(url));
    await a.repo.changeCategories((l) => [...l, { id: 'c1', name: 'Pets' }]);
    await b.repo.changeCategories((l) => [...l, { id: 'c2', name: 'Pets' }]);
    for (const d of [a, b, a]) await d.repo.sync();
    await a.repo.changeCategories((l) => l.map((c) => (c.id === 'rent' ? { ...c, name: 'Home' } : c)));
    await a.repo.changeCategories((l) => l.filter((c) => c.id !== 'c2'));
    assert.equal(names(a).filter((n) => n === 'Pets').length, 1);
}));

test("the user's rule stays theirs after its category is deleted, and the note is not sent", () => withServer(async (url) => {
    const a = await boot(device(url));
    await a.repo.addAccount('Cash', 100, 'wallet');
    await a.repo.adjustAccount(tab(a), -5, 'tea');
    await a.repo.adjustAccount(tab(a), -6, 'Tea');
    await a.repo.setEntryCategory(find(a, 'tea').id, 'food');
    await a.repo.changeCategories((l) => l.filter((c) => c.id !== 'food'));
    const v = a.repo.getView();
    assert.deepEqual(notesToSort(v.transactions, v.rules, v.categories), []);
    await a.repo.addAiRules([{ note: 'tea', dir: 'out', c: 'groceries' }]);
    assert.equal(find(a, 'Tea').categoryId, null);
}));

test('a copy last written by 1.2.0 is downloaded again, and edits on it break nothing', () => withServer(async (url) => {
    const a = await boot(device(url));
    await a.repo.addAccount('Cash', 100, 'wallet');
    await a.repo.addAccount('Ravi', 0, 'card', 'person');
    await a.repo.adjustAccount(tab(a), -5, 'tea', { tag: 'food' });
    await a.repo.addTransfer({ fromId: tab(a), toId: a.repo.getView().people[0].id, amount: 30 });
    await a.repo.sync();

    // 1.2.0 keeps meta.schema but saves rows without the columns it does not know.
    const store = new MemoryStore();
    for (const { kind: _, ...r } of a.store.accounts.values()) store.accounts.set(r.id, r as AccountRow);
    for (const { kind: _, tag: _t, transfer_id: _l, ...r } of a.store.transactions.values()) store.transactions.set(r.id, r as TransactionRow);
    store.meta = { cursor: Date.now() + 3_600_000, lastSyncedAt: Date.now(), schema: 3 };
    const b = await boot(device(url, store));
    await b.repo.updateTransaction(find(b, 'tea').id, { amount: -7 }); // before its first sync
    await b.repo.updateTransaction(find(b, 'Transfer').id, { title: 'lent' });
    await b.repo.sync();
    await a.repo.sync();
    for (const d of [a, b]) {
        assert.deepEqual(d.repo.getView().people.map((p) => [p.name, p.balance]), [['Ravi', 30]]);
        assert.deepEqual([find(d, 'tea').amount, find(d, 'tea').categoryId], [-7, 'food']);
        assert.equal(d.repo.getView().transactions.filter((t) => t.kind === 'transfer' && t.counterpart !== 'Deleted tab').length, 2);
    }
    b.repo.stop();
    store.meta.cursor = 12345;
    await boot(device(url, store));
    assert.equal(store.meta.cursor, 12345, 'only once');
}));

test('a delete is uploaded even when the other device edited with a fast clock', () => withServer(async (url) => {
    const a = await boot(device(url));
    await a.repo.addAccount('Cash', 0, 'wallet');
    await a.repo.adjustAccount(tab(a), -10, 'tea');
    await a.repo.sync();
    const b = await boot(device(url));
    await b.repo.sync();
    const now = Date.now;
    Date.now = () => now() + 5 * 60_000;
    try { await b.repo.updateTransaction(find(b, 'tea').id, { amount: -99 }); } finally { Date.now = now; }
    await b.repo.sync();

    // Delete on A after its upload step but before its download is merged
    const batch = a.client.batch.bind(a.client);
    let done = false;
    (a.client as any).batch = async (stmts: any, mode: any) => {
        const rs = await batch(stmts, mode);
        if (!done && mode === 'read') { done = true; await a.repo.deleteTransaction(find(a, 'tea').id); }
        return rs;
    };
    await a.repo.sync();
    await a.repo.sync();
    await b.repo.sync();
    assert.ok(done);
    assert.deepEqual([balances(a), balances(b), a.repo.getStatus().pending], [{ Cash: 0 }, { Cash: 0 }, 0]);
}));

test('undoing the delete of an old entry does not make it a new one for Claude', async () => {
    const store = new MemoryStore();
    const d = await boot(device('http://127.0.0.1:9', store));
    d.online = false;
    await d.repo.addAccount('Cash', 100, 'wallet');
    await d.repo.adjustAccount(tab(d), -5, 'private note');
    await sleep(5);
    const old = store.transactions.get(find(d, 'private note').id)!;
    store.transactions.set(7, { ...old, id: 7, title: 'migrated', created_at: 7 });
    store.transactions.set(8, { ...old, id: 8, title: 'neighbour', created_at: 8 });
    d.repo.stop();
    const r = await boot(device('http://127.0.0.1:9', store));
    r.online = false;
    const since = Date.now();
    for (const title of ['private note', 'migrated']) await r.repo.undoDelete(await r.repo.deleteTransaction(find(r, title).id));
    const v = r.repo.getView();
    assert.deepEqual(['private note', 'migrated', 'neighbour'].map((t) => find(r, t).amount), [-5, -5, -5]);
    assert.deepEqual(notesToSort(v.transactions, v.rules, v.categories, since), []);
    r.repo.stop();
});

test('an overloaded service or a used-up limit counts as busy', async () => {
    for (const status of [402, 429, 500, 529]) {
        const ask = createAsk('sk-ant-FAKE', async () => new Response('{"type":"error","error":{"type":"x","message":"x"}}', { status, headers: { 'content-type': 'application/json' } }));
        await assert.rejects(ask([{ note: 'a', dir: 'out' }], DEFAULT_CATEGORIES), (e: unknown) => e instanceof ClaudeError && e.kind === 'busy', String(status));
    }
});
