// Transfers, edits, people and undo.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boot, balances, device, sleep, withServer, type Device } from './support/devices.ts';
import { toDateInput } from '../src/lib/dates.ts';

const id = (d: Device, name: string) => [...d.repo.getView().accounts, ...d.repo.getView().people].find((a) => a.name === name)!.id;
const entry = (d: Device, title: string) => d.repo.getView().transactions.find((t) => t.title === title)!;
const owed = (d: Device) => Object.fromEntries(d.repo.getView().people.map((a) => [a.name, a.balance]));

/** One offline device with A = 1000 and B = 0. */
async function local(): Promise<Device> {
    const d = await boot(device('http://127.0.0.1:9'));
    d.online = false;
    await d.repo.addAccount('A', 1000, 'bank');
    await d.repo.addAccount('B', 0, 'wallet');
    return d;
}
const offline = (name: string, fn: (d: Device) => Promise<void>) => test(name, async () => {
    const d = await local();
    try { await fn(d); } finally { d.repo.stop(); }
});

offline('transfer moves money without changing the total', async (d) => {
    await d.repo.addTransfer({ fromId: id(d, 'A'), toId: id(d, 'B'), amount: 300 });
    assert.deepEqual(balances(d), { A: 700, B: 300 });
    const pair = d.repo.getView().transactions.filter((t) => t.kind === 'transfer');
    assert.equal(pair.length, 2);
    assert.ok(pair[0].transferId != null && pair[0].transferId === pair[1].transferId);
    assert.ok(pair.every((t) => t.title === 'Transfer'));
    assert.equal(pair.find((t) => t.category === 'A')!.counterpart, 'B');
    assert.equal(pair.find((t) => t.category === 'B')!.counterpart, 'A');
});

offline('transfer validation', async (d) => {
    const [a, b] = [id(d, 'A'), id(d, 'B')];
    await assert.rejects(d.repo.addTransfer({ fromId: a, toId: a, amount: 5 }), /Choose two different accounts/);
    for (const amount of [0, -5, NaN]) {
        await assert.rejects(d.repo.addTransfer({ fromId: a, toId: b, amount }), /Enter an amount greater than zero/);
    }
    assert.deepEqual(balances(d), { A: 1000, B: 0 });
});

offline('editing a transfer changes both sides', async (d) => {
    await d.repo.addTransfer({ fromId: id(d, 'A'), toId: id(d, 'B'), amount: 300 });
    const tid = entry(d, 'Transfer').transferId!;
    await d.repo.updateTransfer(tid, { amount: 200, note: 'rent share', day: '2026-01-05' });
    assert.deepEqual(balances(d), { A: 800, B: 200 });
    const pair = d.repo.getView().transactions.filter((t) => t.transferId === tid);
    assert.deepEqual(pair.map((t) => [t.title, toDateInput(t.date!)]), [['rent share', '2026-01-05'], ['rent share', '2026-01-05']]);
    await d.repo.updateTransfer(tid, { fromId: id(d, 'B'), toId: id(d, 'A') });
    assert.deepEqual(balances(d), { A: 1200, B: -200 });
    await assert.rejects(d.repo.updateTransfer(tid, { toId: id(d, 'B') }), /Choose two different accounts/);
});

offline('deleting either side deletes both', async (d) => {
    for (const side of ['A', 'B']) {
        await d.repo.addTransfer({ fromId: id(d, 'A'), toId: id(d, 'B'), amount: 300 });
        const t = d.repo.getView().transactions.find((x) => x.kind === 'transfer' && x.category === side)!;
        assert.equal((await d.repo.deleteTransaction(t.id)).length, 2);
        assert.deepEqual(balances(d), { A: 1000, B: 0 });
    }
});

offline('a transfer into a deleted tab can be deleted but not edited, and the delete can be undone', async (d) => {
    await d.repo.addTransfer({ fromId: id(d, 'A'), toId: id(d, 'B'), amount: 300 });
    await d.repo.deleteAccount(id(d, 'B'));
    const t = entry(d, 'Transfer');
    assert.equal(t.counterpart, 'Deleted tab');
    await assert.rejects(d.repo.updateTransfer(t.transferId!, { amount: 1 }), /The other side of this transfer is in a deleted tab/);
    const ids = await d.repo.deleteTransaction(t.id);
    assert.deepEqual(balances(d), { A: 1000 });
    await d.repo.undoDelete(ids);
    assert.deepEqual(balances(d), { A: 700 });
    assert.equal(entry(d, 'Transfer').counterpart, 'Deleted tab');
});

offline('editing an entry moves money, note and date', async (d) => {
    await d.repo.adjustAccount(id(d, 'A'), -50, 'tea', { day: '2026-01-05' });
    assert.equal(toDateInput(entry(d, 'tea').date!), '2026-01-05');
    await d.repo.updateTransaction(entry(d, 'tea').id, { amount: -80, title: 'lunch', day: '2026-01-04', accountId: id(d, 'B') });
    assert.deepEqual(balances(d), { A: 1000, B: -80 });
    assert.equal(toDateInput(entry(d, 'lunch').date!), '2026-01-04');
    assert.equal(entry(d, 'lunch').category, 'B');
    const before = entry(d, 'lunch').date;
    await sleep(5);
    await d.repo.updateTransaction(entry(d, 'lunch').id, { day: '2026-01-04' });
    assert.equal(entry(d, 'lunch').date, before, 'saving the same day keeps the original time');
    await assert.rejects(d.repo.updateTransaction(entry(d, 'lunch').id, { amount: 0 }), /Enter an amount greater than zero/);
    await d.repo.updateTransaction(entry(d, 'lunch').id, { title: '  ' });
    assert.ok(entry(d, 'Spent funds'));
    await assert.rejects(d.repo.updateTransaction(1, { amount: 1 }), /Transaction not found/);
});

test('an undated entry stays undated unless given a date', async () => {
    const d = await local();
    const tab = d.store.accounts.get(id(d, 'A'))!;
    d.store.transactions.set(5, {
        id: 5, account_id: tab.id, title: 'old', amount: -1, category: 'A', date_added: 'not timed', kind: 'normal', tag: null,
        transfer_id: null, created_at: 5, updated_at: 5, deleted: 0, dirty: 0,
    });
    d.repo.stop();
    const again = await boot(device('http://127.0.0.1:9', d.store));
    again.online = false;
    await again.repo.updateTransaction(5, { amount: -2 });
    assert.equal(entry(again, 'old').date, null);
    await again.repo.updateTransaction(5, { day: '2026-01-05' });
    assert.equal(toDateInput(entry(again, 'old').date!), '2026-01-05');
    again.repo.stop();
});

offline('transfers are not edited as plain entries, and openings stay openings', async (d) => {
    await d.repo.addTransfer({ fromId: id(d, 'A'), toId: id(d, 'B'), amount: 300 });
    await assert.rejects(d.repo.updateTransaction(entry(d, 'Transfer').id, { amount: 1 }), /Edit this as a transfer/);
    await d.repo.updateTransaction(entry(d, 'Initial setup balance').id, { title: 'Start' });
    assert.equal(entry(d, 'Start').kind, 'opening');
});

test('undo restores under new ids, on every device', () => withServer(async (url) => {
    const a = await boot(device(url));
    await a.repo.addAccount('A', 1000, 'bank');
    await a.repo.addAccount('B', 0, 'bank');
    await a.repo.adjustAccount(id(a, 'A'), -50, 'tea', { day: '2026-01-05', tag: 'food' });
    await a.repo.addTransfer({ fromId: id(a, 'A'), toId: id(a, 'B'), amount: 300 });
    const tea = entry(a, 'tea');
    const t1 = await a.repo.deleteTransaction(tea.id);
    const t2 = await a.repo.deleteTransaction(entry(a, 'Transfer').id);
    await a.repo.sync();
    assert.deepEqual(balances(a), { A: 1000, B: 0 });
    await a.repo.undoDelete(t1);
    await a.repo.undoDelete(t2);
    await a.repo.undoDelete(t2); // a double tap restores only once
    await a.repo.sync();
    const b = await boot(device(url));
    await b.repo.sync();
    for (const d of [a, b]) {
        assert.deepEqual(balances(d), { A: 650, B: 300 });
        const back = entry(d, 'tea');
        assert.notEqual(back.id, tea.id);
        assert.deepEqual([back.date, back.tag, back.amount], [tea.date, 'food', -50]);
        const pair = d.repo.getView().transactions.filter((t) => t.kind === 'transfer');
        assert.deepEqual(pair.map((t) => t.counterpart).sort(), ['A', 'B']);
    }
}));

offline('undo after the tab was deleted restores nothing', async (d) => {
    await d.repo.adjustAccount(id(d, 'B'), -5, 'tea');
    await d.repo.addTransfer({ fromId: id(d, 'A'), toId: id(d, 'B'), amount: 300 });
    const one = await d.repo.deleteTransaction(entry(d, 'tea').id);
    const two = await d.repo.deleteTransaction(entry(d, 'Transfer').id);
    await d.repo.deleteAccount(id(d, 'B'));
    const count = d.repo.getView().transactions.length;
    await assert.rejects(d.repo.undoDelete(one), /Account\/Place not found/);
    await assert.rejects(d.repo.undoDelete(two), /Account\/Place not found/);
    assert.equal(d.repo.getView().transactions.length, count);
    assert.deepEqual(balances(d), { A: 1000 });
});

test('later edit wins on both sides of a transfer', () => withServer(async (url) => {
    const a = await boot(device(url));
    await a.repo.addAccount('A', 1000, 'bank');
    await a.repo.addAccount('B', 0, 'bank');
    await a.repo.addTransfer({ fromId: id(a, 'A'), toId: id(a, 'B'), amount: 300 });
    await a.repo.sync();
    const b = await boot(device(url));
    await b.repo.sync();
    const tid = entry(a, 'Transfer').transferId!;
    a.online = b.online = false;
    await a.repo.updateTransfer(tid, { amount: 200 });
    await sleep(15);
    await b.repo.updateTransfer(tid, { amount: 250 });
    a.online = b.online = true;
    await b.repo.sync();
    await a.repo.sync();
    await b.repo.sync();
    for (const d of [a, b]) assert.deepEqual(balances(d), { A: 750, B: 250 });
}));

offline('people stay out of accounts', async (d) => {
    await d.repo.addAccount('Ravi', 0, 'card', 'person');
    await d.repo.addAccount('A', -40, 'card', 'person'); // same name as a tab is fine
    await assert.rejects(d.repo.addAccount('Ravi', 0, 'card', 'person'), /person with this name already exists/);
    assert.deepEqual(Object.keys(balances(d)), ['A', 'B']);
    await d.repo.addTransfer({ fromId: id(d, 'A'), toId: id(d, 'Ravi'), amount: 500 });
    assert.deepEqual(balances(d), { A: 500, B: 0 });
    assert.deepEqual(owed(d), { Ravi: 500, A: -40 });
});
