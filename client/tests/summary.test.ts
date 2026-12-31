import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countUndated, monthKey, summarizeMonth } from '../src/lib/summary.ts';
import type { Transaction } from '../src/types/index.ts';

const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime();
let next = 1;
const tx = (amount: number, over: Partial<Transaction> = {}): Transaction => ({
    id: next++, kind: 'normal', title: 'x', amount, account_id: 1, category: 'Cash', date_added: '', date: at(2026, 1, 10),
    tag: null, transferId: null, counterpart: null, categoryId: null, ...over,
});

test('summarizeMonth counts income and spending, not transfers or starting balances', () => {
    const s = summarizeMonth([
        tx(1000, { categoryId: 'salary' }), tx(-150.1, { categoryId: 'food' }), tx(-49.9, { categoryId: 'food' }),
        tx(300, { kind: 'transfer' }), tx(-300, { kind: 'transfer' }), tx(5000, { kind: 'opening' }),
        tx(-999, { date: at(2026, 2, 1, 0, 0) }), tx(-999, { date: null }),
    ], '2026-01');
    assert.deepEqual(s, { in: 1000, out: 200, net: 800, byCategory: [{ id: 'food', total: 200 }] });
});

test('categories are sorted largest first and exclude money in', () => {
    const s = summarizeMonth([
        tx(-10, { categoryId: 'food' }), tx(-0.1), tx(-0.2), tx(-500, { categoryId: 'rent' }), tx(700, { categoryId: 'food' }),
    ], '2026-01');
    assert.deepEqual(s.byCategory, [{ id: 'rent', total: 500 }, { id: 'food', total: 10 }, { id: null, total: 0.3 }]);
    assert.equal(s.out, 510.3);
});

test('month boundaries are local', () => {
    const before = process.env.TZ;
    try {
        for (const zone of ['Asia/Kolkata', 'America/New_York']) {
            process.env.TZ = zone;
            assert.equal(monthKey(at(2026, 1, 31, 23, 50)), '2026-01', zone);
            assert.equal(monthKey(at(2026, 2, 1, 0, 10)), '2026-02', zone);
            assert.equal(new Date(at(2026, 1, 31, 23, 50)).getTimezoneOffset() > 0, zone === 'America/New_York', 'the zone really changed');
        }
    } finally {
        if (before === undefined) delete process.env.TZ; else process.env.TZ = before;
    }
});

test('countUndated counts ordinary entries only', () => {
    assert.equal(countUndated([tx(1, { date: null }), tx(1, { date: null, kind: 'opening' }), tx(1)]), 1);
});
