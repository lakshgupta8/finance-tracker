/* =============================================================================
 * OFFLINE-FIRST REPOSITORY + SYNC ENGINE
 *
 * The UI reads and writes ONLY the local copy (see localStore.ts), so every
 * action works instantly with or without a connection. Changed rows are
 * flagged `dirty` and uploaded in the background.
 *
 * One sync round:
 *   1. push  upload every dirty row. The server keeps whichever version has the
 *            newer `updated_at` (last edit wins) and stamps accepted rows with
 *            its own clock in `synced_at` (the upload time).
 *   2. pull  download rows whose `synced_at` is newer than the last one this
 *            device has seen (minus a 60 s safety overlap), and merge them in.
 * Deletions are tombstones (`deleted = 1`) and always win, so a tab or ledger
 * entry deleted on one device never comes back from another.
 * ============================================================================= */

import type { Client, InStatement, Row } from '@libsql/client';
import type { Account, Transaction } from '../types';
import {
    CREATE_V3, MIGRATE_V1_TO_V2, MIGRATE_V2_TO_V3, NOW_MS, RECOMPUTE_BALANCES_SQL, SCHEMA_VERSION, classifySchema, type SchemaState,
} from './schema.ts';
import {
    CATEGORY_PREFIX, NONE, RULE_PREFIX, directionOf, isRealNote, isUsableRule, normalizeNote, parseRule, readCategories, resolveCategory, ruleKey,
    type Category, type CategoryRow, type CategoryRule, type Direction,
} from './categories.ts';
import { entryDate, entryTimestamp, formatNow, toDateInput } from './dates.ts';
import {
    EMPTY_META, type AccountKind,
    type AccountRow, type EntryKind, type Flag, type LocalStore, type SettingRow, type SyncMeta, type TransactionRow,
} from './localStore.ts';

export { formatNow };

export type SyncState = 'idle' | 'syncing' | 'offline' | 'error';

export type SyncStatus = {
    state: SyncState;
    /** Local changes not yet accepted by the server. */
    pending: number;
    /** When this device last completed a sync (epoch ms), or null if never. */
    lastSyncedAt: number | null;
    error: string | null;
};

export type RepoView = {
    /** Tabs. */
    accounts: Account[];
    /** People who owe money (positive balance) or are owed (negative). Not part of the total. */
    people: Account[];
    transactions: Transaction[];
    layout: number[][] | null;
    categories: Category[];
    /** What each note means, by ruleKey(). */
    rules: Map<string, CategoryRule>;
    /** True until this device has completed its first download. */
    neverSynced: boolean;
};

const LAYOUT_KEY = 'tab_layout';
/** Titles of starting-balance entries written before entries had a kind. */
export const OPENING_TITLES = ['Initial setup balance', 'Balance carried over'];
const PULL_OVERLAP_MS = 60_000;
const PUSH_CHUNK = 150;

// -----------------------------------------------------------------------------
// HELPERS
// -----------------------------------------------------------------------------

function errorText(err: unknown): string {
    const parts: string[] = [];
    let e: any = err;
    for (let i = 0; e && i < 4; i++) {
        parts.push(String(e?.message ?? e));
        e = e?.cause;
    }
    return parts.join(' | ');
}

/** True when the failure means "no connection" rather than a real problem. */
export function isNetworkError(err: unknown): boolean {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
    return /fetch failed|failed to fetch|networkerror|load failed|network request failed|ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|socket hang up|aborted/i
        .test(errorText(err));
}

export function friendlyError(err: unknown): string {
    const msg = errorText(err);
    if (isNetworkError(err)) return 'Could not reach the database. Check your internet connection.';
    if (/\b(401|403)\b|unauthori[sz]ed|forbidden|invalid.*token|jwt/i.test(msg)) {
        return 'Database rejected the credentials. Re-enter the URL and token in Database settings.';
    }
    return msg.split(' | ')[0];
}

const num = (v: unknown): number => (typeof v === 'bigint' ? Number(v) : Number(v ?? 0));
const str = (v: unknown): string => (v == null ? '' : String(v));
const flag = (v: unknown): Flag => (num(v) ? 1 : 0);
const round2 = (n: number) => Math.round(n * 100) / 100;

const defaultNote = (amount: number) => (amount >= 0 ? 'Added funds' : 'Spent funds');

function assertTransfer(fromId: number, toId: number, amount: number): void {
    if (fromId === toId) throw new Error('Choose two different accounts');
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('Enter an amount greater than zero');
}

/** Fills in columns that rows from an older version do not have. */
function withAccountDefaults(r: AccountRow): AccountRow {
    return { ...r, kind: r.kind === 'person' ? 'person' : 'tab' };
}

function withEntryDefaults(r: TransactionRow): TransactionRow {
    let kind: EntryKind = r.kind === 'transfer' || r.kind === 'opening' ? r.kind : 'normal';
    if (kind === 'normal' && OPENING_TITLES.includes(r.title)) kind = 'opening';
    return { ...r, kind, tag: r.tag ?? null, transfer_id: r.transfer_id ?? null };
}

/** Creates the tables on an empty database, or upgrades an older one. Returns the state it found. */
export async function ensureRemoteSchema(client: Client): Promise<SchemaState> {
    const rs = await client.execute(`SELECT name FROM pragma_table_info('account')`);
    const state = classifySchema(rs.rows.map((r) => str(r.name)));
    if (state === 'empty') await client.batch(CREATE_V3, 'write');
    if (state === 'v1') await client.batch(MIGRATE_V1_TO_V2, 'write');
    if (state === 'v1' || state === 'v2') await client.batch(MIGRATE_V2_TO_V3, 'write');
    return state;
}

// -----------------------------------------------------------------------------
// REPOSITORY
// -----------------------------------------------------------------------------

type Listener = () => void;
type Changes = { accounts: AccountRow[]; transactions: TransactionRow[]; settings: SettingRow[] };

export class SyncedRepo {
    private readonly store: LocalStore;
    private readonly client: Client | null;

    private accounts = new Map<number, AccountRow>();
    private transactions = new Map<number, TransactionRow>();
    private settings = new Map<string, SettingRow>();
    private meta: SyncMeta = { ...EMPTY_META };

    private listeners = new Set<Listener>();
    private view: RepoView | null = null;
    /** Settings rows, parsed. Dropped whenever a settings row changes. */
    private parsed: { categories: Category[]; rules: Map<string, CategoryRule> } | null = null;
    private status: SyncStatus = { state: 'idle', pending: 0, lastSyncedAt: null, error: null };

    /** Serialises local writes so a merge can never overwrite a newer edit. */
    private lock: Promise<unknown> = Promise.resolve();
    private inFlight: Promise<void> | null = null;
    private rerun = false;
    private schemaReady = false;
    private lastId = 0;
    /** Deleted entries already brought back, so a double tap restores them once. */
    private undone = new Set<number>();
    private reserved = new Set<number>();

    private timer: ReturnType<typeof setTimeout> | null = null;
    private interval: ReturnType<typeof setInterval> | null = null;
    private detach: (() => void) | null = null;
    /** No more background syncing. */
    private stopped = false;
    /** The local copy is deleted: nothing may be written to it any more. */
    private closed = false;

    constructor(store: LocalStore, client: Client | null) {
        this.store = store;
        this.client = client;
    }

    async init(): Promise<void> {
        const snap = await this.store.load();
        snap.accounts.forEach((r) => this.accounts.set(r.id, withAccountDefaults(r)));
        snap.transactions.forEach((r) => this.transactions.set(r.id, withEntryDefaults(r)));
        snap.settings.forEach((r) => this.settings.set(r.key, r));
        this.meta = snap.meta;
        // Rows without a kind were saved by a version that ignored the newer columns. That can
        // happen after the upgrade too, if an old portable exe is opened once.
        const oldAccounts = snap.accounts.filter((r) => r.kind === undefined);
        const oldEntries = snap.transactions.filter((r) => r.kind === undefined);
        if (this.meta.schema !== SCHEMA_VERSION || oldAccounts.length || oldEntries.length) {
            // Download everything once more, and save the defaults so that it stays at once.
            this.meta = { ...this.meta, cursor: 0, schema: SCHEMA_VERSION };
            await this.store.write({
                meta: this.meta,
                accounts: oldAccounts.map((r) => this.accounts.get(r.id)!),
                transactions: oldEntries.map((r) => this.transactions.get(r.id)!),
            });
        }
        this.status = { ...this.status, lastSyncedAt: this.meta.lastSyncedAt, pending: this.countPending() };
        this.changed();
    }

    // ---------------------------------------------------------------- reading

    subscribe(fn: Listener): () => void {
        this.listeners.add(fn);
        return () => this.listeners.delete(fn);
    }

    getStatus(): SyncStatus {
        return this.status;
    }

    getView(): RepoView {
        if (this.view) return this.view;

        const liveAccounts = [...this.accounts.values()].filter((a) => !a.deleted);
        const accountById = new Map([...this.accounts.values()].map((a) => [a.id, a]));
        const balances = new Map<number, number>();
        const live: TransactionRow[] = [];

        for (const t of this.transactions.values()) {
            if (t.deleted) continue;
            const owner = t.account_id == null ? undefined : accountById.get(t.account_id);
            if (owner?.deleted) continue; // entries of a deleted tab disappear with it
            if (owner) balances.set(owner.id, (balances.get(owner.id) ?? 0) + t.amount);
            live.push(t);
        }
        const dates = new Map(live.map((t) => [t.id, entryDate(t)]));
        live.sort((a, b) => ((dates.get(b.id) ?? -Infinity) - (dates.get(a.id) ?? -Infinity) || 0)
            || (b.created_at - a.created_at) || (b.id - a.id));

        const sides = new Map<number, TransactionRow[]>();
        for (const t of this.transactions.values()) {
            if (t.deleted || t.transfer_id == null) continue;
            const pair = sides.get(t.transfer_id);
            if (pair) pair.push(t); else sides.set(t.transfer_id, [t]);
        }
        const counterpart = (t: TransactionRow): string | null => {
            if (t.transfer_id == null) return null;
            const other = sides.get(t.transfer_id)?.find((s) => s.id !== t.id);
            const account = other?.account_id == null ? undefined : accountById.get(other.account_id);
            return account && !account.deleted ? account.name : 'Deleted tab';
        };

        const { categories, rules } = this.categorySettings();
        const transactions: Transaction[] = live.map((t) => {
            const owner = t.account_id == null ? undefined : accountById.get(t.account_id);
            return {
                id: t.id,
                kind: t.kind,
                title: t.title,
                amount: t.amount,
                account_id: t.account_id,
                // the tab's current name, so renames show up on old entries too
                category: owner ? owner.name : (t.category ?? 'General'),
                date_added: t.date_added,
                date: dates.get(t.id) ?? null,
                tag: t.tag,
                categoryId: resolveCategory(t, rules, categories),
                transferId: t.transfer_id,
                counterpart: counterpart(t),
            };
        });

        const everyone: Account[] = liveAccounts
            .sort((a, b) => a.id - b.id)
            .map((a) => ({ id: a.id, kind: a.kind, name: a.name, icon: a.icon, balance: round2(balances.get(a.id) ?? 0) }));

        let layout: number[][] | null = null;
        const layoutRow = this.settings.get(LAYOUT_KEY);
        if (layoutRow) {
            try {
                const parsed = JSON.parse(layoutRow.value);
                if (Array.isArray(parsed)) layout = parsed;
            } catch { /* ignore a corrupt layout */ }
        }

        const accounts = everyone.filter((a) => a.kind === 'tab');
        const people = everyone.filter((a) => a.kind === 'person');
        this.view = { accounts, people, transactions, layout, categories, rules, neverSynced: this.meta.lastSyncedAt == null };
        return this.view;
    }

    // ---------------------------------------------------------------- writing

    async addAccount(name: string, balance: number, icon: string, kind: AccountKind = 'tab'): Promise<void> {
        const trimmed = name.trim();
        if (!trimmed) throw new Error('Place/Account name cannot be empty');
        if (!Number.isFinite(balance)) throw new Error('Initial balance must be a valid finite numeric value');
        await this.mutate(() => {
            this.assertUniqueName(trimmed, kind);
            const now = Date.now();
            const account: AccountRow = { id: this.newId(), kind, name: trimmed, icon, updated_at: now, deleted: 0, dirty: 1 };
            const txs: TransactionRow[] = balance !== 0 ? [{ ...this.newTransaction(account, balance, 'Initial setup balance', now), kind: 'opening' }] : [];
            return { accounts: [account], transactions: txs };
        });
    }

    async updateAccount(id: number, name: string, icon: string): Promise<void> {
        const trimmed = name.trim();
        if (!trimmed) throw new Error('Place/Account name cannot be empty');
        await this.mutate(() => {
            const cur = this.liveAccount(id);
            this.assertUniqueName(trimmed, cur.kind, id);
            return { accounts: [{ ...cur, name: trimmed, icon, updated_at: this.bump(cur.updated_at), dirty: 1 }] };
        });
    }

    async deleteAccount(id: number): Promise<void> {
        await this.mutate(() => {
            const cur = this.liveAccount(id);
            return { accounts: [{ ...cur, deleted: 1, updated_at: this.bump(cur.updated_at), dirty: 1 }] };
        });
    }

    async adjustAccount(id: number, amount: number, note: string, opts: { day?: string; tag?: string | null } = {}): Promise<void> {
        if (!Number.isFinite(amount)) throw new Error('Adjustment amount must be a valid finite number');
        await this.mutate(() => {
            const account = this.liveAccount(id);
            const row = this.newTransaction(account, amount, note.trim() || defaultNote(amount), entryTimestamp(opts.day));
            return { transactions: [{ ...row, tag: opts.tag ?? null }] };
        });
    }

    /** Edits an ordinary or starting-balance entry. Fields left out stay as they are. */
    async updateTransaction(
        id: number, patch: { title?: string; amount?: number; day?: string; accountId?: number; tag?: string },
    ): Promise<void> {
        await this.mutate(() => {
            const cur = this.liveTransaction(id);
            if (cur.kind === 'transfer') throw new Error('Edit this as a transfer');
            const amount = patch.amount ?? cur.amount;
            if (!Number.isFinite(amount) || amount === 0) throw new Error('Enter an amount greater than zero');
            const next: TransactionRow = { ...cur, amount, updated_at: this.bump(cur.updated_at), dirty: 1 };
            if (patch.title !== undefined) next.title = patch.title.trim() || defaultNote(amount);
            if (patch.tag !== undefined) next.tag = patch.tag;
            if (patch.accountId !== undefined && patch.accountId !== cur.account_id) {
                const account = this.liveAccount(patch.accountId);
                next.account_id = account.id;
                next.category = account.name;
            }
            return { transactions: [{ ...next, ...this.newDate(cur, patch.day) }] };
        });
    }

    /** Moves money between two tabs or people. Recorded as one entry on each side. */
    async addTransfer(t: { fromId: number; toId: number; amount: number; note?: string; day?: string }): Promise<void> {
        assertTransfer(t.fromId, t.toId, t.amount);
        await this.mutate(() => {
            const from = this.liveAccount(t.fromId);
            const to = this.liveAccount(t.toId);
            const when = entryTimestamp(t.day);
            const title = t.note?.trim() || 'Transfer';
            const link = { kind: 'transfer' as const, transfer_id: this.newId() };
            return {
                transactions: [
                    { ...this.newTransaction(from, -t.amount, title, when), ...link },
                    { ...this.newTransaction(to, t.amount, title, when), ...link },
                ],
            };
        });
    }

    async updateTransfer(
        transferId: number, patch: { fromId?: number; toId?: number; amount?: number; note?: string; day?: string },
    ): Promise<void> {
        await this.mutate(() => {
            const sides = this.transferSides(transferId);
            if (sides.length === 0) throw new Error('Transaction not found');
            const out = sides.find((s) => s.amount < 0);
            const into = sides.find((s) => s.amount >= 0);
            if (!out || !into || [out, into].some((s) => s.account_id == null || this.accounts.get(s.account_id)?.deleted !== 0)) {
                throw new Error('The other side of this transfer is in a deleted tab');
            }
            const from = this.liveAccount(patch.fromId ?? out.account_id!);
            const to = this.liveAccount(patch.toId ?? into.account_id!);
            const amount = patch.amount ?? into.amount;
            assertTransfer(from.id, to.id, amount);
            // Both sides carry the same edit time, so whichever edit wins, wins on both.
            const shared = {
                ...(patch.note !== undefined && { title: patch.note.trim() || 'Transfer' }),
                ...this.newDate(out, patch.day),
                updated_at: Math.max(this.bump(out.updated_at), this.bump(into.updated_at)),
                dirty: 1 as const,
            };
            return {
                transactions: [
                    { ...out, ...shared, account_id: from.id, category: from.name, amount: -amount },
                    { ...into, ...shared, account_id: to.id, category: to.name, amount },
                ],
            };
        });
    }

    /** Deletes an entry, or both sides of a transfer. Returns the ids to pass to undoDelete(). */
    async deleteTransaction(id: number): Promise<number[]> {
        let ids: number[] = [];
        await this.mutate(() => {
            const cur = this.liveTransaction(id);
            const rows = cur.transfer_id == null ? [cur] : this.transferSides(cur.transfer_id);
            // A side in an already deleted tab is gone for good: undo should not wait for that tab.
            ids = rows.filter((r) => r.account_id == null || !this.accounts.get(r.account_id)?.deleted).map((r) => r.id);
            return { transactions: rows.map((r) => ({ ...r, deleted: 1, updated_at: this.bump(r.updated_at), dirty: 1 })) };
        });
        return ids;
    }

    /**
     * Brings deleted entries back as copies under new ids. The deleted rows stay
     * deleted, because in a sync a deletion always wins.
     */
    async undoDelete(ids: number[]): Promise<void> {
        await this.mutate(() => {
            const rows = ids.filter((id) => !this.undone.has(id)).map((id) => this.transactions.get(id));
            if (rows.some((r) => !r?.deleted)) throw new Error('Transaction not found');
            const links = new Map<number, number>();
            const copies = (rows as TransactionRow[]).map((r): TransactionRow => {
                const account = r.account_id == null ? null : this.liveAccount(r.account_id);
                if (r.transfer_id != null && !links.has(r.transfer_id)) links.set(r.transfer_id, this.newId());
                return {
                    ...r, id: this.idNear(r.id), category: account?.name ?? r.category, deleted: 0, dirty: 1, updated_at: Date.now(),
                    transfer_id: r.transfer_id == null ? null : links.get(r.transfer_id)!,
                };
            });
            ids.forEach((id) => this.undone.add(id));
            return { transactions: copies };
        });
    }

    async saveLayout(layout: number[][]): Promise<void> {
        const value = JSON.stringify(layout);
        await this.mutate(() => {
            const cur = this.settings.get(LAYOUT_KEY);
            if (cur?.value === value) return {};
            return { settings: [{ key: LAYOUT_KEY, value, updated_at: this.bump(cur?.updated_at), dirty: 1 }] };
        });
    }

    /**
     * Changes the category list. `change` gets the list as stored, not as last
     * shown, so a change made while another is still being saved cannot undo it.
     * Entries refer to ids, so renaming a category renames it everywhere.
     */
    async changeCategories(change: (list: Category[]) => Category[]): Promise<void> {
        await this.mutate(() => {
            const before = this.categorySettings().categories;
            const after = change(before).map(({ id, name }) => ({ id, name: name.trim() }));
            const changed = after.filter((c) => before.find((b) => b.id === c.id)?.name !== c.name);
            for (const c of changed) {
                if (!c.name) throw new Error('A category name cannot be empty');
                if (after.some((o) => o.id !== c.id && normalizeNote(o.name) === normalizeNote(c.name))) throw new Error('A category with this name already exists');
            }
            const row = (id: string, content: CategoryRow): SettingRow => {
                const key = CATEGORY_PREFIX + id;
                return { key, value: JSON.stringify(content), updated_at: this.bump(this.settings.get(key)?.updated_at), dirty: 1 };
            };
            return {
                settings: [
                    ...changed.map((c) => row(c.id, { name: c.name })),
                    ...before.filter((b) => !after.some((c) => c.id === b.id)).map((b) => row(b.id, { gone: true })),
                ],
            };
        });
    }

    /** Sets one entry's category and remembers it for other entries with the same note. */
    async setEntryCategory(id: number, categoryId: string): Promise<void> {
        await this.mutate(() => {
            const cur = this.liveTransaction(id);
            if (cur.kind !== 'normal') throw new Error('Only income and spending have a category');
            if (categoryId !== NONE && !this.categorySettings().categories.some((c) => c.id === categoryId)) throw new Error('Category not found');
            const transactions: TransactionRow[] = [{ ...cur, tag: categoryId, updated_at: this.bump(cur.updated_at), dirty: 1 }];
            if (categoryId === NONE || !isRealNote(cur.title)) return { transactions };
            const key = ruleKey(cur.title, directionOf(cur.amount));
            const value = JSON.stringify({ c: categoryId, by: 'user' } satisfies CategoryRule);
            return { transactions, settings: [{ key, value, updated_at: this.bump(this.settings.get(key)?.updated_at), dirty: 1 }] };
        });
    }

    /** Stores Claude's answers, leaving every usable rule as it is. */
    async addAiRules(answers: { note: string; dir: Direction; c: string }[]): Promise<void> {
        await this.mutate(() => {
            const { categories, rules } = this.categorySettings();
            const settings = new Map<string, SettingRow>();
            for (const { note, dir, c } of answers) {
                const key = ruleKey(note, dir);
                const rule: CategoryRule = { c, by: 'ai' };
                if (settings.has(key) || isUsableRule(rules.get(key), categories) || !isUsableRule(rule, categories)) continue;
                // Dated just after the row it replaces, not now: a pick the user made
                // on another device, not seen here yet, must win when the two sync.
                const updated_at = (this.settings.get(key)?.updated_at ?? 0) + 1;
                settings.set(key, { key, value: JSON.stringify(rule), updated_at, dirty: 1 });
            }
            return { settings: [...settings.values()] };
        });
    }

    // ---------------------------------------------------------------- syncing

    /** Runs one sync round (or joins the running one). Never rejects; see getStatus(). */
    sync(): Promise<void> {
        if (!this.client) return Promise.resolve();
        if (this.inFlight) {
            this.rerun = true;
            return this.inFlight;
        }
        this.inFlight = (async () => {
            do {
                this.rerun = false;
                await this.syncOnce();
            } while (this.rerun && !this.closed);
        })().finally(() => {
            this.inFlight = null;
        });
        return this.inFlight;
    }

    /** Background syncing: after edits, on reconnect, on focus and every 30 s. */
    startAutoSync(): void {
        if (typeof window === 'undefined' || this.detach) return;
        const kick = () => this.scheduleSync(0);
        const onVisible = () => { if (document.visibilityState === 'visible') kick(); };
        window.addEventListener('online', kick);
        document.addEventListener('visibilitychange', onVisible);
        this.interval = setInterval(() => {
            if (document.visibilityState === 'visible') this.sync();
        }, 30_000);
        this.detach = () => {
            window.removeEventListener('online', kick);
            document.removeEventListener('visibilitychange', onVisible);
        };
        kick();
    }

    stop(): void {
        this.stopped = true;
        this.detach?.();
        this.detach = null;
        if (this.interval) clearInterval(this.interval);
        if (this.timer) clearTimeout(this.timer);
        this.interval = this.timer = null;
        this.listeners.clear();
    }

    /** Stops syncing and deletes this device's offline copy (used on disconnect). */
    async destroyLocalCopy(): Promise<void> {
        this.stop();
        this.closed = true;
        await this.lock;
        await this.store.destroy();
    }

    scheduleSync(delayMs = 400): void {
        if (!this.client || this.stopped) return;
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(() => {
            this.timer = null;
            this.sync();
        }, delayMs);
    }

    private async syncOnce(): Promise<void> {
        const client = this.client!;
        this.setStatus({ state: 'syncing', error: null });
        try {
            if (!this.schemaReady) {
                await ensureRemoteSchema(client);
                this.schemaReady = true;
            }
            await this.push(client);
            const serverNow = await this.pull(client);
            await this.withLock(async () => {
                this.meta = { ...this.meta, lastSyncedAt: serverNow };
                await this.store.write({ meta: this.meta });
            });
            this.setStatus({ state: 'idle', error: null, lastSyncedAt: serverNow });
            this.changed();
        } catch (err) {
            if (this.closed) return;
            const offline = isNetworkError(err);
            if (!offline) {
                console.error('Sync failed', err);
                this.schemaReady = false; // e.g. the database was reset: check its tables again next time
            }
            this.setStatus({ state: offline ? 'offline' : 'error', error: friendlyError(err) });
        }
    }

    private async push(client: Client): Promise<void> {
        type Item = { kind: 'account' | 'transaction' | 'setting'; key: number | string; updatedAt: number; stmt: InStatement };
        const items: Item[] = [];

        // An account's kind never changes, so an edit does not send it: a device that
        // has not yet learned that this is a person cannot turn it back into a tab.
        for (const a of this.accounts.values()) if (a.dirty) items.push({
            kind: 'account', key: a.id, updatedAt: a.updated_at, stmt: {
                sql: `INSERT INTO account (id, name, icon, kind, updated_at, deleted, synced_at) VALUES (?, ?, ?, ?, ?, ?, ${NOW_MS})
                      ON CONFLICT(id) DO UPDATE SET name = excluded.name, icon = excluded.icon, updated_at = excluded.updated_at,
                          deleted = MAX(account.deleted, excluded.deleted), synced_at = excluded.synced_at
                      WHERE excluded.updated_at > account.updated_at OR excluded.deleted > account.deleted`,
                args: [a.id, a.name, a.icon, a.kind, a.updated_at, a.deleted],
            },
        });
        for (const t of this.transactions.values()) if (t.dirty) items.push({
            kind: 'transaction', key: t.id, updatedAt: t.updated_at, stmt: {
                sql: `INSERT INTO "transaction" (id, account_id, title, amount, category, date_added, kind, tag, transfer_id, created_at, updated_at, deleted, synced_at)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${NOW_MS})
                      ON CONFLICT(id) DO UPDATE SET account_id = excluded.account_id, title = excluded.title, amount = excluded.amount,
                          category = excluded.category, date_added = excluded.date_added, created_at = excluded.created_at,
                          -- A copy saved by an old version may not know these yet, so "nothing" never replaces a value
                          kind = CASE WHEN excluded.kind = 'normal' THEN "transaction".kind ELSE excluded.kind END,
                          tag = COALESCE(excluded.tag, "transaction".tag), transfer_id = COALESCE(excluded.transfer_id, "transaction".transfer_id),
                          updated_at = excluded.updated_at, deleted = MAX("transaction".deleted, excluded.deleted), synced_at = excluded.synced_at
                      WHERE excluded.updated_at > "transaction".updated_at OR excluded.deleted > "transaction".deleted`,
                args: [t.id, t.account_id, t.title, t.amount, t.category, t.date_added, t.kind, t.tag, t.transfer_id, t.created_at, t.updated_at, t.deleted],
            },
        });
        for (const s of this.settings.values()) if (s.dirty) items.push({
            kind: 'setting', key: s.key, updatedAt: s.updated_at, stmt: {
                sql: `INSERT INTO settings (key, value, updated_at, synced_at) VALUES (?, ?, ?, ${NOW_MS})
                      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, synced_at = excluded.synced_at
                      WHERE excluded.updated_at > settings.updated_at`,
                args: [s.key, s.value, s.updated_at],
            },
        });
        if (items.length === 0) return;

        for (let i = 0; i < items.length; i += PUSH_CHUNK) {
            const chunk = items.slice(i, i + PUSH_CHUNK);
            const results = await client.batch([...chunk.map((c) => c.stmt), RECOMPUTE_BALANCES_SQL], 'write');

            // Rows the server kept its own (newer) version of: fetch that version.
            const rejected = { account: [] as number[], transaction: [] as number[], setting: [] as string[] };
            chunk.forEach((c, idx) => {
                if (results[idx].rowsAffected === 0) (rejected[c.kind] as (number | string)[]).push(c.key);
            });
            const refetch: InStatement[] = [];
            const qs = (n: number) => Array(n).fill('?').join(', ');
            if (rejected.account.length) refetch.push({ sql: `SELECT * FROM account WHERE id IN (${qs(rejected.account.length)})`, args: rejected.account });
            if (rejected.transaction.length) refetch.push({ sql: `SELECT * FROM "transaction" WHERE id IN (${qs(rejected.transaction.length)})`, args: rejected.transaction });
            if (rejected.setting.length) refetch.push({ sql: `SELECT * FROM settings WHERE key IN (${qs(rejected.setting.length)})`, args: rejected.setting });
            const fetched = refetch.length ? await client.batch(refetch, 'read') : [];

            await this.withLock(async () => {
                const out = { accounts: [] as AccountRow[], transactions: [] as TransactionRow[], settings: [] as SettingRow[] };
                // Clear `dirty` only if the row was not edited again while uploading.
                for (const c of chunk) {
                    if (c.kind === 'account') {
                        const r = this.accounts.get(c.key as number);
                        if (r?.dirty && r.updated_at === c.updatedAt) out.accounts.push({ ...r, dirty: 0 });
                    } else if (c.kind === 'transaction') {
                        const r = this.transactions.get(c.key as number);
                        if (r?.dirty && r.updated_at === c.updatedAt) out.transactions.push({ ...r, dirty: 0 });
                    } else {
                        const r = this.settings.get(c.key as string);
                        if (r?.dirty && r.updated_at === c.updatedAt) out.settings.push({ ...r, dirty: 0 });
                    }
                }
                await this.commit(out);
                for (const rs of fetched) await this.commit(this.mergeRemote(rs.rows, rs.columns));
            });
        }
    }

    /** Downloads rows uploaded since the last sync. Returns the server's clock. */
    private async pull(client: Client): Promise<number> {
        const since = Math.max(0, this.meta.cursor - PULL_OVERLAP_MS);
        const [acc, txs, sets, now] = await client.batch([
            { sql: `SELECT id, name, icon, kind, updated_at, deleted, synced_at FROM account WHERE synced_at >= ?`, args: [since] },
            { sql: `SELECT id, account_id, title, amount, category, date_added, kind, tag, transfer_id, created_at, updated_at, deleted, synced_at FROM "transaction" WHERE synced_at >= ?`, args: [since] },
            { sql: `SELECT key, value, updated_at, synced_at FROM settings WHERE synced_at >= ?`, args: [since] },
            `SELECT ${NOW_MS} AS now`,
        ], 'read');

        await this.withLock(async () => {
            for (const rs of [acc, txs, sets]) await this.commit(this.mergeRemote(rs.rows, rs.columns));
            let cursor = this.meta.cursor;
            for (const rs of [acc, txs, sets]) for (const r of rs.rows) cursor = Math.max(cursor, num(r.synced_at));
            if (cursor !== this.meta.cursor) {
                this.meta = { ...this.meta, cursor };
                await this.store.write({ meta: this.meta });
            }
        });
        return num(now.rows[0].now);
    }

    /**
     * Decides, row by row, what the local copy should hold after seeing the
     * server's version. Must be called while holding the lock, and its result
     * committed before the lock is released.
     */
    private mergeRemote(rows: Row[], columns: string[]): Changes {
        const out: Changes = { accounts: [], transactions: [], settings: [] };
        if (rows.length === 0) return out;

        const pick = <T extends { updated_at: number; dirty: Flag; deleted?: Flag }>(local: T | undefined, remote: T): T | null => {
            if (!local) return remote;
            if (local.dirty && remote.updated_at <= local.updated_at) {
                // Keep the local edit (it will be uploaded), but a deletion always wins.
                if ('deleted' in local && remote.deleted && !local.deleted) return { ...local, deleted: 1 };
                return null;
            }
            // A deletion made here that the server does not have yet still has to be uploaded.
            const unsent = local.dirty && local.deleted && !remote.deleted;
            const merged = 'deleted' in local
                ? { ...remote, deleted: (local.deleted || remote.deleted ? 1 : 0) as Flag, dirty: (unsent ? 1 : 0) as Flag }
                : remote;
            return JSON.stringify(merged) === JSON.stringify(local) ? null : merged;
        };

        if (columns.includes('key')) {
            for (const r of rows) {
                const remote: SettingRow = { key: str(r.key), value: str(r.value), updated_at: num(r.updated_at), dirty: 0 };
                const next = pick(this.settings.get(remote.key), remote);
                if (next) out.settings.push(next);
            }
        } else if (columns.includes('amount')) {
            for (const r of rows) {
                const remote = withEntryDefaults({
                    id: num(r.id), account_id: r.account_id == null ? null : num(r.account_id), title: str(r.title),
                    amount: num(r.amount), category: r.category == null ? null : str(r.category),
                    date_added: str(r.date_added) || 'not timed', created_at: num(r.created_at),
                    kind: str(r.kind) as EntryKind, tag: r.tag == null ? null : str(r.tag),
                    transfer_id: r.transfer_id == null ? null : num(r.transfer_id),
                    updated_at: num(r.updated_at), deleted: flag(r.deleted), dirty: 0,
                });
                const next = pick(this.transactions.get(remote.id), remote);
                if (next) out.transactions.push(next);
            }
        } else {
            for (const r of rows) {
                const remote = withAccountDefaults({
                    id: num(r.id), kind: str(r.kind) as AccountKind, name: str(r.name), icon: str(r.icon) || 'card',
                    updated_at: num(r.updated_at), deleted: flag(r.deleted), dirty: 0,
                });
                const next = pick(this.accounts.get(remote.id), remote);
                if (next) out.accounts.push(next);
            }
        }
        return out;
    }

    // ---------------------------------------------------------------- internals

    private withLock<T>(fn: () => Promise<T>): Promise<T> {
        const run = this.lock.then(() => {
            if (this.closed) throw new Error('Disconnected');
            return fn();
        });
        this.lock = run.catch(() => undefined);
        return run;
    }

    private async mutate(build: () => Partial<Changes>): Promise<void> {
        await this.withLock(async () => {
            const changes = build();
            await this.commit({ accounts: changes.accounts ?? [], transactions: changes.transactions ?? [], settings: changes.settings ?? [] });
        });
        this.scheduleSync();
    }

    /** Persists rows to the local store, then applies them in memory. */
    private async commit(c: Changes): Promise<void> {
        if (!c.accounts.length && !c.transactions.length && !c.settings.length) return;
        await this.store.write(c);
        c.accounts.forEach((r) => this.accounts.set(r.id, r));
        c.transactions.forEach((r) => this.transactions.set(r.id, r));
        c.settings.forEach((r) => this.settings.set(r.key, r));
        if (c.settings.length) this.parsed = null;
        this.setStatus({ pending: this.countPending() });
        this.changed();
    }

    private categorySettings(): { categories: Category[]; rules: Map<string, CategoryRule> } {
        if (!this.parsed) {
            const rules = new Map<string, CategoryRule>();
            for (const [key, row] of this.settings) {
                const rule = key.startsWith(RULE_PREFIX) ? parseRule(row.value) : null;
                if (rule) rules.set(key, rule);
            }
            this.parsed = { categories: readCategories(this.settings.values()), rules };
        }
        return this.parsed;
    }

    private liveAccount(id: number): AccountRow {
        const cur = this.accounts.get(id);
        if (!cur || cur.deleted) throw new Error('Account/Place not found');
        return cur;
    }

    private liveTransaction(id: number): TransactionRow {
        const cur = this.transactions.get(id);
        if (!cur || cur.deleted) throw new Error('Transaction not found');
        return cur;
    }

    private transferSides(transferId: number): TransactionRow[] {
        return [...this.transactions.values()].filter((t) => !t.deleted && t.transfer_id === transferId);
    }

    /** The date fields to change for an edit, or nothing when the day stays the same. */
    private newDate(cur: TransactionRow, day: string | undefined): Partial<TransactionRow> {
        const date = entryDate(cur);
        if (day === undefined || (date != null && toDateInput(date) === day)) return {};
        const when = entryTimestamp(day);
        return { created_at: when, date_added: formatNow(new Date(when)) };
    }

    private assertUniqueName(name: string, kind: AccountKind, exceptId?: number): void {
        for (const a of this.accounts.values()) {
            if (!a.deleted && a.kind === kind && a.id !== exceptId && a.name === name) {
                throw new Error(`A ${kind === 'person' ? 'person' : 'place of money'} with this name already exists`);
            }
        }
    }

    private newTransaction(account: AccountRow, amount: number, title: string, when: number): TransactionRow {
        return {
            id: this.newId(), account_id: account.id, title, amount, category: account.name,
            kind: 'normal', tag: null, transfer_id: null,
            date_added: formatNow(new Date(when)), created_at: when, updated_at: Date.now(), deleted: 0, dirty: 1,
        };
    }

    /** Collision-free across devices: milliseconds * 1000 + random, still a safe integer. */
    private newId(): number {
        let id = Date.now() * 1000 + Math.floor(Math.random() * 1000);
        if (id <= this.lastId) id = this.lastId + 1;
        this.lastId = id;
        return id;
    }

    /**
     * An id for the copy of a deleted entry. Ids hold the creation time, which decides
     * whether an entry is new enough to be sent to Claude, so the copy keeps it. Ids from
     * the oldest versions are plain counters: those get a time in 2000 instead.
     */
    private idNear(id: number): number {
        const oldest = Date.UTC(2000, 0, 1) * 1000;
        let near = id < oldest ? oldest + Math.floor(Math.random() * 1e12) : id + 1;
        while (this.transactions.has(near) || this.reserved.has(near)) near++;
        this.reserved.add(near);
        return near;
    }

    private bump(prev?: number): number {
        return Math.max(Date.now(), (prev ?? 0) + 1);
    }

    private countPending(): number {
        let n = 0;
        for (const r of this.accounts.values()) n += r.dirty;
        for (const r of this.transactions.values()) n += r.dirty;
        for (const r of this.settings.values()) n += r.dirty;
        return n;
    }

    private setStatus(patch: Partial<SyncStatus>): void {
        this.status = { ...this.status, ...patch };
        this.listeners.forEach((fn) => fn());
    }

    private changed(): void {
        this.view = null;
        this.listeners.forEach((fn) => fn());
    }
}
