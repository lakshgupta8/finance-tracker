import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toCsv } from '../src/lib/csv.ts';
import { DEFAULT_CATEGORIES } from '../src/lib/categories.ts';
import type { Transaction } from '../src/types/index.ts';

const at = (y: number, m: number, d: number, h: number, min: number) => new Date(y, m - 1, d, h, min).getTime();
let next = 100;
const tx = (title: string, amount: number, over: Partial<Transaction> = {}): Transaction => ({
    id: next--, kind: 'normal', title, amount, account_id: 1, category: 'Cash', date_added: '', date: at(2026, 1, 5, 9, 7),
    tag: null, transferId: null, counterpart: null, categoryId: null, ...over,
});
/** Rows without the BOM and header. */
const rows = (...txs: Transaction[]) => toCsv(txs, DEFAULT_CATEGORIES).slice(1).split('\r\n').slice(1, -1);

test('the file starts with a BOM and a header, and uses CRLF', () => {
    assert.equal(toCsv([], DEFAULT_CATEGORIES), '\ufeffDate,Type,Account,Note,Category,Amount\r\n');
});

test('rows are oldest first with undated last', () => {
    // The ledger's own order: newest first, undated at the end
    assert.deepEqual(rows(
        tx('new', -1234.5, { date: at(2026, 1, 6, 23, 50), categoryId: 'food' }), tx('old', 20), tx('undated b', 1, { date: null }), tx('undated a', 1, { date: null }),
    ), [
        '2026-01-05 09:07,Income,Cash,old,,20', '2026-01-06 23:50,Expense,Cash,new,Food,-1234.5',
        ',Income,Cash,undated a,,1', ',Income,Cash,undated b,,1',
    ]);
});

test('transfers and openings are labelled, and float noise is removed', () => {
    assert.deepEqual(rows(tx('Transfer', -5, { kind: 'transfer' })), ['2026-01-05 09:07,Transfer,Cash,Transfer,,-5']);
    assert.deepEqual(rows(tx('Start', 0.1 + 0.2, { kind: 'opening' })), ['2026-01-05 09:07,Opening,Cash,Start,,0.3']);
});

test('commas, quotes and line breaks are quoted', () => {
    assert.deepEqual(rows(tx('a, "b"', 1)), ['2026-01-05 09:07,Income,Cash,"a, ""b""",,1']);
    assert.ok(toCsv([tx('two\nlines', 1)], DEFAULT_CATEGORIES).includes(',"two\nlines",'));
});

test('text that a spreadsheet would run as a formula is neutralized, amounts are not', () => {
    for (const start of ['=', '+', '-', '@', '\t', '\r']) {
        const [row] = rows(tx(`${start}cmd`, -1, { category: `${start}tab` }));
        const plain = toCsv([tx(`${start}cmd`, -1, { category: `${start}tab` })], DEFAULT_CATEGORIES);
        assert.ok(plain.includes(`'${start}cmd`) && plain.includes(`'${start}tab`), JSON.stringify(row));
        assert.ok(plain.trimEnd().endsWith(',-1'));
    }
});
