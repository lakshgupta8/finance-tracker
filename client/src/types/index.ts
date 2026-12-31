import type { AccountKind, EntryKind } from '../lib/localStore.ts';

export type Account = {
    id: number;
    kind: AccountKind;
    name: string;
    balance: number;
    icon: string;
};

export type Transaction = {
    id: number;
    kind: EntryKind;
    title: string;
    amount: number;
    account_id: number | null;
    /** Current name of the tab or person the entry belongs to. */
    category: string;
    date_added: string;
    /** When it happened (epoch ms), or null if unknown. */
    date: number | null;
    /** Category id the user picked for this entry, if any. */
    tag: string | null;
    /** Category id that applies: the user's pick, else the rule for its note. Null is Uncategorized. */
    categoryId: string | null;
    transferId: number | null;
    /** For a transfer: the name on the other side. */
    counterpart: string | null;
};
