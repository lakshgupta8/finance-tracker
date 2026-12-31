/* =============================================================================
 * SPENDING CATEGORIES
 * An entry's category is, in order: what the user picked for that entry (its
 * `tag`), else the rule for its note, else nothing. Rules are shared settings
 * rows, one per note and direction, written by the user's picks and by Claude.
 * ============================================================================= */

import type { EntryKind } from './localStore.ts';

export type Category = { id: string; name: string };
export type Direction = 'in' | 'out';
export type CategoryRule = { c: string; by: 'user' | 'ai' };

/** "Uncategorized", as a choice: the user's for one entry, or Claude's "unsure" for a note. */
export const NONE = 'none';
export const CATEGORY_PREFIX = 'category:';
export const RULE_PREFIX = 'cat_rule:';

export const DEFAULT_CATEGORIES: Category[] = [
    'Food', 'Groceries', 'Transport', 'Rent', 'Bills', 'Shopping', 'Health', 'Entertainment', 'Travel', 'Education', 'Salary', 'Gifts', 'Other',
].map((name) => ({ id: name.toLowerCase(), name }));

export function normalizeNote(note: string): string {
    return note.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
}

/** The app fills these in when the user writes no note, so they say nothing about the entry. */
export function isRealNote(note: string): boolean {
    return !['', 'added funds', 'spent funds'].includes(normalizeNote(note));
}

export const directionOf = (amount: number): Direction => (amount >= 0 ? 'in' : 'out');

export function ruleKey(note: string, dir: Direction): string {
    return `${RULE_PREFIX}${dir}:${normalizeNote(note)}`;
}

/**
 * True when there is nothing to ask Claude: the user made the rule (even if they
 * deleted its category since), its category exists, or Claude answered "unsure".
 */
export function isUsableRule(rule: CategoryRule | undefined, categories: Category[]): boolean {
    return !!rule && (rule.by === 'user' || rule.c === NONE || categories.some((c) => c.id === rule.c));
}

export function resolveCategory(
    entry: { kind: EntryKind; title: string; amount: number; tag: string | null },
    rules: Map<string, CategoryRule>, categories: Category[],
): string | null {
    if (entry.kind !== 'normal') return null;
    const id = entry.tag ?? rules.get(ruleKey(entry.title, directionOf(entry.amount)))?.c;
    return categories.some((c) => c.id === id) ? id! : null;
}

/** One settings row per category, so edits made on two offline devices are merged. */
export type CategoryRow = { name: string } | { gone: true };

/** The starter list, as changed by the saved rows, followed by the user's own. Corrupt rows are ignored. */
export function readCategories(settings: Iterable<{ key: string; value: string }>): Category[] {
    const names = new Map<string, string | null>(DEFAULT_CATEGORIES.map((c) => [c.id, c.name]));
    const own: string[] = [];
    for (const { key, value } of settings) {
        if (!key.startsWith(CATEGORY_PREFIX)) continue;
        try {
            const row = JSON.parse(value);
            const id = key.slice(CATEGORY_PREFIX.length);
            if (row?.gone !== true && typeof row?.name !== 'string') continue;
            if (!names.has(id)) own.push(id);
            names.set(id, row.gone === true ? null : row.name);
        } catch { /* corrupt */ }
    }
    // Ids of added categories start with their creation time, so this is oldest first on every device
    return [...DEFAULT_CATEGORIES.map((c) => c.id), ...own.sort()].flatMap((id) => {
        const name = names.get(id);
        return name == null ? [] : [{ id, name }];
    });
}

export function parseRule(json: string): CategoryRule | null {
    try {
        const r = JSON.parse(json);
        if (typeof r?.c === 'string' && (r.by === 'user' || r.by === 'ai')) return { c: r.c, by: r.by };
    } catch { /* corrupt: as if there were no rule */ }
    return null;
}
