import { useState, useEffect } from 'react';
import { Download, History, X, Activity, ArrowLeftRight, ArrowUpRight, ArrowDownRight, Trash2, Search } from 'lucide-react';
import type { Transaction } from '../types';
import type { Category } from '../lib/categories';
import { formatNow } from '../lib/dates';
import { monthKey } from '../lib/summary';
import { money } from '../utils/money';
import { monthName } from './SummaryPanel';

/** `category` is ALL, NONE (Uncategorized) or a category id. */
export type LedgerFilter = { category: string; month: string | null; onlySpending: boolean };
export const NO_FILTER: LedgerFilter = { category: 'ALL', month: null, onlySpending: false };

interface LedgerSidebarProps {
    isLedgerOpen: boolean;
    setIsLedgerOpen: (open: boolean) => void;
    transactions: Transaction[];
    categories: Category[];
    filter: LedgerFilter;
    setFilter: (filter: LedgerFilter) => void;
    handleDeleteTransaction: (tx: Transaction) => void;
    onEdit: (tx: Transaction) => void;
    /** Exports every entry, whatever the filter. */
    onExport: () => void;
}

export function LedgerSidebar({ isLedgerOpen, setIsLedgerOpen, transactions, categories, filter, setFilter, handleDeleteTransaction, onEdit, onExport }: LedgerSidebarProps) {
    const [searchTerm, setSearchTerm] = useState('');
    const [selectedPlace, setSelectedPlace] = useState('ALL');
    const [visibleCount, setVisibleCount] = useState(50);

    // Reset visibility limit when search/filter criteria changes
    useEffect(() => {
        setVisibleCount(50);
    }, [searchTerm, selectedPlace, filter]);

    // Places that have entries, by id: a tab and a person may share a name
    const places = [...new Map(transactions.map(t => [String(t.account_id), t.category]))];

    // A transfer has an entry on each side. Looking at every place, show it once.
    const shownTransfers = new Set<number>();
    const rows = transactions.filter(tx => {
        if (selectedPlace !== 'ALL') return String(tx.account_id) === selectedPlace;
        if (tx.transferId == null) return true;
        if (shownTransfers.has(tx.transferId)) return false;
        shownTransfers.add(tx.transferId);
        return true;
    });

    const query = searchTerm.toLowerCase();
    const inFilter = (tx: Transaction) =>
        (filter.category === 'ALL' || (tx.kind === 'normal' && (tx.categoryId ?? 'NONE') === filter.category))
        && (!filter.onlySpending || (tx.kind === 'normal' && tx.amount < 0))
        && (!filter.month || (tx.date != null && monthKey(tx.date) === filter.month));
    const filteredTransactions = rows.filter(tx => inFilter(tx) &&
        [tx.title, tx.category, tx.counterpart ?? ''].some(text => text.toLowerCase().includes(query)));

    const displayedTransactions = filteredTransactions.slice(0, visibleCount);

    return (
        <>
            {/* Backdrop */}
            <div
                className={`fixed inset-0 bg-black/60 backdrop-blur-xs z-40 transition-opacity duration-300 ${isLedgerOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'}`}
                onClick={() => setIsLedgerOpen(false)}
            />
            
            {/* Drawer (inert while closed, so its controls cannot take keyboard focus) */}
            <div data-testid="ledger" inert={!isLedgerOpen} className={`fixed inset-y-0 right-0 z-50 w-full sm:w-[400px] bg-neutral-950/90 backdrop-blur-xl shadow-2xl border-l border-neutral-800/60 transform transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] flex flex-col ${isLedgerOpen ? 'translate-x-0' : 'translate-x-full'}`}>
                <div className="flex justify-between items-center p-4 sm:p-6 border-neutral-800/50 border-b">
                    <h3 className="flex items-center gap-2 font-bold text-neutral-200 text-lg">
                        <History className="w-5 h-5 text-indigo-400" />
                        Audit History Ledger
                    </h3>
                    <button
                        type="button"
                        onClick={onExport}
                        disabled={transactions.length === 0}
                        title="Export every entry to CSV"
                        aria-label="Export to CSV"
                        className="hover:bg-neutral-900 disabled:opacity-40 ml-auto p-2.5 rounded-xl text-neutral-400 hover:text-white transition-colors cursor-pointer disabled:pointer-events-none"
                    >
                        <Download className="w-5 h-5" />
                    </button>
                    <button
                        onClick={() => setIsLedgerOpen(false)}
                        aria-label="Close ledger"
                        className="hover:bg-neutral-900 p-2.5 rounded-xl text-neutral-400 hover:text-white transition-colors cursor-pointer"
                    >
                        <X className="w-5 h-5" />
                    </button>
                </div>

                {/* Filter and Stats Panel */}
                <div className="bg-neutral-900/20 px-4 sm:px-6 py-4 border-neutral-800/30 border-b space-y-3 sm:space-y-4">
                    <div className="flex justify-between items-center">
                        <span className="flex items-center gap-2 bg-neutral-900/80 px-3 py-1.5 border border-neutral-800 text-neutral-400 rounded-lg w-max font-semibold text-xs">
                            <Activity className="w-3.5 h-3.5" />
                            {filteredTransactions.length} of {rows.length} Records
                        </span>
                        {(searchTerm || selectedPlace !== 'ALL' || filter.category !== 'ALL' || filter.month) && (
                            <button
                                onClick={() => {
                                    setSearchTerm('');
                                    setSelectedPlace('ALL');
                                    setFilter(NO_FILTER);
                                }}
                                className="text-neutral-500 hover:text-indigo-400 font-bold text-[10px] uppercase tracking-wider transition-colors cursor-pointer"
                            >
                                Clear Filters
                            </button>
                        )}
                    </div>

                    <div className="gap-3 grid grid-cols-1 sm:grid-cols-2">
                        {/* Search Input */}
                        <div className="relative">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-neutral-600" />
                            <input
                                type="text"
                                placeholder="Search note..."
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                                className="bg-neutral-950 pl-8 pr-3 py-2 border border-neutral-800/80 focus:border-indigo-500/80 focus:ring-2 focus:ring-indigo-500/20 rounded-xl focus:outline-none w-full text-neutral-200 text-sm sm:text-xs transition-all placeholder-neutral-600"
                            />
                        </div>

                        {/* Place Filter */}
                        <div>
                            <select
                                value={selectedPlace}
                                aria-label="Filter by place"
                                onChange={(e) => setSelectedPlace(e.target.value)}
                                className="bg-neutral-950 px-3 py-2 border border-neutral-800/80 focus:border-indigo-500/80 focus:ring-2 focus:ring-indigo-500/20 rounded-xl focus:outline-none w-full text-neutral-200 text-sm sm:text-xs transition-all cursor-pointer"
                            >
                                <option value="ALL">All Places</option>
                                {places.map(([id, name]) => (
                                    <option key={id} value={id}>{name}</option>
                                ))}
                            </select>
                        </div>

                        {/* Category Filter */}
                        <div className="sm:col-span-2">
                            <select
                                value={filter.category}
                                aria-label="Filter by category"
                                onChange={(e) => setFilter({ ...filter, category: e.target.value })}
                                className="bg-neutral-950 px-3 py-2 border border-neutral-800/80 focus:border-indigo-500/80 focus:ring-2 focus:ring-indigo-500/20 rounded-xl focus:outline-none w-full text-neutral-200 text-sm sm:text-xs transition-all cursor-pointer"
                            >
                                <option value="ALL">All Categories</option>
                                <option value="NONE">Uncategorized</option>
                                {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                            </select>
                            {filter.month && <p className="mt-2 text-neutral-400 text-xs">Only {filter.onlySpending && 'spending in '}{monthName(filter.month)}</p>}
                        </div>
                    </div>
                </div>

                {filteredTransactions.length === 0 ? (
                    <div className="flex flex-col flex-1 justify-center items-center p-8 text-neutral-500 text-center">
                        <div className="bg-neutral-900/60 mb-4 p-4 rounded-full">
                            <History className="w-8 h-8 text-neutral-600" />
                        </div>
                        <p className="font-bold text-neutral-400 text-sm">No matches found</p>
                        <p className="mt-2 max-w-[250px] text-neutral-500 text-xs leading-relaxed">
                            Try adjusting your filters or query to find the desired ledger entries.
                        </p>
                    </div>
                ) : (
                    <div className="flex-1 space-y-3 [&::-webkit-scrollbar-thumb]:bg-neutral-800 [&::-webkit-scrollbar-thumb]:hover:bg-neutral-700 [&::-webkit-scrollbar-track]:bg-neutral-950/20 p-3 sm:p-6 sm:pr-3 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-track]:rounded-full [&::-webkit-scrollbar]:w-1.5 overflow-y-auto">
                        {displayedTransactions.map((tx) => {
                            const isTransfer = tx.kind === 'transfer';
                            const isGain = tx.amount >= 0;
                            const [from, to] = isGain ? [tx.counterpart, tx.category] : [tx.category, tx.counterpart];
                            const look = isTransfer
                                ? { Icon: ArrowLeftRight, badge: 'bg-neutral-800 text-neutral-400', amount: 'text-neutral-300' }
                                : isGain
                                    ? { Icon: ArrowUpRight, badge: 'bg-emerald-500/10 text-emerald-400', amount: 'text-emerald-400' }
                                    : { Icon: ArrowDownRight, badge: 'bg-rose-500/10 text-rose-400', amount: 'text-rose-400' };
                            return (
                                <div
                                    key={tx.id}
                                    className="group flex justify-between items-center gap-1 bg-neutral-900/20 hover:bg-neutral-900/40 pr-3 sm:pr-4 border border-neutral-900 hover:border-neutral-800 rounded-2xl transition-all"
                                >
                                    <button
                                        type="button"
                                        onClick={() => onEdit(tx)}
                                        aria-label={`Edit ${tx.title}`}
                                        className="flex flex-1 justify-between items-center gap-2 py-3 sm:py-4 pl-3 sm:pl-4 rounded-2xl min-w-0 text-left cursor-pointer"
                                    >
                                        <span className="flex-1 min-w-0">
                                            <span className="flex items-center gap-2 mb-1">
                                                <span className={`p-1 rounded-md ${look.badge}`}>
                                                    <look.Icon className="w-3.5 h-3.5" />
                                                </span>
                                                <span className="font-bold text-neutral-200 text-sm truncate">{tx.title}</span>
                                            </span>
                                            <span className="block pl-7 font-medium text-neutral-500 text-xs truncate">
                                                {isTransfer
                                                    ? <strong className="text-neutral-400">{from} → {to}</strong>
                                                    : <strong className="text-neutral-400">{tx.category}</strong>}
                                                {tx.kind === 'normal' && <> · {categories.find(c => c.id === tx.categoryId)?.name ?? 'Uncategorized'}</>}
                                            </span>
                                            <span className="block mt-0.5 pl-7 text-[11px] text-neutral-600">
                                                {tx.date == null ? 'Undated' : formatNow(new Date(tx.date))}
                                            </span>
                                        </span>
                                        <span className={`font-black tracking-tight text-sm shrink-0 ${look.amount}`}>
                                            {isTransfer && selectedPlace === 'ALL' ? money(Math.abs(tx.amount)) : `${isGain ? '+' : ''}${money(tx.amount)}`}
                                        </span>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => handleDeleteTransaction(tx)}
                                        title="Delete this entry"
                                        aria-label={`Delete ledger entry ${tx.title}`}
                                        className="hover:bg-rose-500/10 active:bg-rose-500/15 p-2.5 sm:p-1.5 rounded-lg text-neutral-500 hover:text-rose-400 transition-all cursor-pointer pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 focus-visible:opacity-100 shrink-0"
                                    >
                                        <Trash2 className="w-4 h-4" />
                                    </button>
                                </div>
                            );
                        })}

                        {filteredTransactions.length > visibleCount && (
                            <div className="pt-2 pb-6 text-center">
                                <button
                                    type="button"
                                    onClick={() => setVisibleCount(prev => prev + 50)}
                                    className="px-4 py-2.5 bg-neutral-900 hover:bg-neutral-800 border border-neutral-800/80 hover:border-neutral-700 text-neutral-300 hover:text-white rounded-xl font-bold text-xs transition-all cursor-pointer"
                                >
                                    Load More Records
                                </button>
                            </div>
                        )}
                    </div>
                )}
            </div>
        </>
    );
}
