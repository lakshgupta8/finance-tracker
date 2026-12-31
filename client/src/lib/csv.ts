import type { Transaction } from '../types';
import type { Category } from './categories.ts';

/** Quotes a text cell, and stops a spreadsheet from running it as a formula. */
function cell(text: string): string {
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

function localTime(ms: number): string {
    const d = new Date(ms);
    const two = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

function typeOf(t: Transaction): string {
    if (t.kind === 'transfer') return 'Transfer';
    if (t.kind === 'opening') return 'Opening';
    return t.amount >= 0 ? 'Income' : 'Expense';
}

/** The whole ledger, oldest first. Expects the ledger's own order: newest first, undated at the end. */
export function toCsv(txs: Transaction[], categories: Category[]): string {
    const names = new Map(categories.map((c) => [c.id, c.name]));
    const oldestFirst = [...txs].reverse();
    const ordered = [...oldestFirst.filter((t) => t.date != null), ...oldestFirst.filter((t) => t.date == null)];
    const lines = ordered.map((t) => [
        t.date == null ? '' : localTime(t.date),
        typeOf(t),
        cell(t.category),
        cell(t.title),
        cell(names.get(t.categoryId ?? '') ?? ''),
        String(Math.round(t.amount * 100) / 100),
    ].join(','));
    // The BOM tells Excel that this is UTF-8, so ₹ and Hindi notes come out right
    return `\ufeff${['Date,Type,Account,Note,Category,Amount', ...lines].join('\r\n')}\r\n`;
}
