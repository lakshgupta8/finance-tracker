import type { Transaction } from '../types';

export type MonthSummary = {
    in: number;
    out: number;
    net: number;
    /** Money out per category, largest first. `id` null is Uncategorized. */
    byCategory: { id: string | null; total: number }[];
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The local month as 'YYYY-MM'. */
export function monthKey(ms: number): string {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Only ordinary entries count: a transfer or a starting balance is neither income nor spending. */
export function summarizeMonth(txs: Transaction[], month: string): MonthSummary {
    let moneyIn = 0;
    let out = 0;
    const totals = new Map<string | null, number>();
    for (const t of txs) {
        if (t.kind !== 'normal' || t.date == null || monthKey(t.date) !== month) continue;
        if (t.amount >= 0) {
            moneyIn += t.amount;
        } else {
            out -= t.amount;
            totals.set(t.categoryId, (totals.get(t.categoryId) ?? 0) - t.amount);
        }
    }
    return {
        in: round2(moneyIn),
        out: round2(out),
        net: round2(moneyIn - out),
        byCategory: [...totals].map(([id, total]) => ({ id, total: round2(total) })).sort((a, b) => b.total - a.total),
    };
}

export function countUndated(txs: Transaction[]): number {
    return txs.filter((t) => t.kind === 'normal' && t.date == null).length;
}
