import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Transaction } from '../types';
import type { Category } from '../lib/categories';
import { countUndated, monthKey, summarizeMonth } from '../lib/summary';
import { money } from '../utils/money';
import { Modal } from './Modal';

interface SummaryPanelProps {
    transactions: Transaction[];
    categories: Category[];
    /** Shows the entries behind a bar. `categoryId` null is Uncategorized. */
    onOpenCategory: (categoryId: string | null, month: string) => void;
    onClose: () => void;
}

export function monthName(month: string): string {
    const [y, m] = month.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleString('en-US', { month: 'long', year: 'numeric' });
}

function addMonths(month: string, n: number): string {
    const [y, m] = month.split('-').map(Number);
    return monthKey(new Date(y, m - 1 + n, 1).getTime());
}

export function SummaryPanel({ transactions, categories, onOpenCategory, onClose }: SummaryPanelProps) {
    const current = monthKey(Date.now());
    const [month, setMonth] = useState(current);

    // Months that have something to show, so an empty month is not compared with
    const months = useMemo(
        () => new Set(transactions.flatMap((t) => (t.kind === 'normal' && t.date != null ? [monthKey(t.date)] : []))),
        [transactions],
    );
    const first = [...months].sort()[0] ?? current;
    const previous = addMonths(month, -1);
    const now = useMemo(() => summarizeMonth(transactions, month), [transactions, month]);
    const before = useMemo(() => (months.has(previous) ? summarizeMonth(transactions, previous) : null), [transactions, months, previous]);
    const undated = countUndated(transactions);
    const largest = now.byCategory[0]?.total ?? 1;

    const figure = (key: 'in' | 'out' | 'net', title: string, color: string) => {
        const change = before && now[key] - before[key];
        return (
            <div data-testid={`summary-${key}`} className="flex justify-between items-center gap-3 px-4 py-3">
                <span className="text-neutral-400 text-sm">{title}</span>
                <span className="text-right">
                    <span className={`block font-extrabold text-lg tracking-tight ${color}`}>{money(now[key])}</span>
                    <span className="block text-[11px] text-neutral-500" title={`Change from ${monthName(previous)}`}>
                        {change == null ? '-' : `${change > 0 ? '+' : ''}${money(change)}`}
                    </span>
                </span>
            </div>
        );
    };

    const arrow = (n: number, name: string, disabled: boolean) => (
        <button
            type="button"
            onClick={() => setMonth(addMonths(month, n))}
            disabled={disabled}
            aria-label={name}
            className="bg-neutral-900 hover:bg-neutral-800 disabled:opacity-30 p-3 border border-neutral-800 rounded-xl text-neutral-300 transition-all cursor-pointer disabled:pointer-events-none"
        >
            {n < 0 ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        </button>
    );

    return (
        <Modal title="Monthly summary" onClose={onClose}>
            <div className="flex justify-between items-center gap-3 mb-4">
                {arrow(-1, 'Previous month', month <= first)}
                <span className="font-bold text-neutral-200 text-sm text-center">{monthName(month)}{month === current ? ' so far' : ''}</span>
                {arrow(1, 'Next month', month >= current)}
            </div>

            <div className="bg-neutral-900/50 border border-neutral-800/80 rounded-2xl divide-y divide-neutral-800/60">
                {figure('in', 'Money in', 'text-emerald-400')}
                {figure('out', 'Money out', 'text-rose-400')}
                {figure('net', 'Net', now.net >= 0 ? 'text-neutral-100' : 'text-rose-400')}
            </div>
            <p className="mt-2 text-[11px] text-neutral-500">
                {before ? `Small figures: change from ${monthName(previous)}.` : `Nothing recorded in ${monthName(previous)} to compare with.`}
            </p>

            <h4 className="mt-5 mb-2 font-medium text-[11px] text-neutral-500 uppercase tracking-wider">Spending by category</h4>
            {now.byCategory.length === 0 ? (
                <p className="text-neutral-500 text-sm">No spending in {monthName(month)}.</p>
            ) : (
                <div className="space-y-1">
                    {now.byCategory.map(({ id, total }) => {
                        const name = categories.find((c) => c.id === id)?.name ?? 'Uncategorized';
                        return (
                            <button
                                key={id ?? 'none'}
                                type="button"
                                data-testid={`category-${name}`}
                                onClick={() => onOpenCategory(id, month)}
                                title={`Show ${name} entries`}
                                className="block hover:bg-neutral-900 -mx-2 px-2 py-2 rounded-xl w-[calc(100%+1rem)] text-left transition-all cursor-pointer"
                            >
                                <span className="flex justify-between gap-3 mb-1.5 text-sm">
                                    <span className={`truncate ${id ? 'text-neutral-200' : 'text-neutral-500'}`}>{name}</span>
                                    <span className="font-bold text-neutral-200 shrink-0">{money(total)}</span>
                                </span>
                                <span className="block bg-neutral-900 rounded-full h-1.5">
                                    <span
                                        className={`block rounded-full h-full ${id ? 'bg-rose-400' : 'bg-neutral-600'}`}
                                        style={{ width: `${Math.max(1, (total / largest) * 100)}%` }}
                                    />
                                </span>
                            </button>
                        );
                    })}
                </div>
            )}

            {undated > 0 && (
                <p className="mt-4 text-[11px] text-neutral-500">
                    {undated} undated {undated === 1 ? 'entry is' : 'entries are'} not included.
                </p>
            )}
        </Modal>
    );
}
