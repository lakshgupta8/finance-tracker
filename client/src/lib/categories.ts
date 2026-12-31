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
export const CATEGORIES_KEY = 'categories';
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

/** True when a rule still says something: its category exists, or Claude answered "unsure". */
export function isUsableRule(rule: CategoryRule | undefined, categories: Category[]): boolean {
    return !!rule && ((rule.c === NONE && rule.by === 'ai') || categories.some((c) => c.id === rule.c));
}

export function resolveCategory(
    entry: { kind: EntryKind; title: string; amount: number; tag: string | null },
    rules: Map<string, CategoryRule>, categories: Category[],
): string | null {
    if (entry.kind !== 'normal') return null;
    const id = entry.tag ?? rules.get(ruleKey(entry.title, directionOf(entry.amount)))?.c;
    return categories.some((c) => c.id === id) ? id! : null;
}

export function parseCategories(json: string | undefined): Category[] {
    try {
        const list = JSON.parse(json ?? '');
        if (Array.isArray(list) && list.every((c) => typeof c?.id === 'string' && typeof c?.name === 'string')) {
            return list.map(({ id, name }) => ({ id, name }));
        }
    } catch { /* not saved yet, or corrupt */ }
    return DEFAULT_CATEGORIES;
}

export function parseRule(json: string): CategoryRule | null {
    try {
        const r = JSON.parse(json);
        if (typeof r?.c === 'string' && (r.by === 'user' || r.by === 'ai')) return { c: r.c, by: r.by };
    } catch { /* corrupt: as if there were no rule */ }
    return null;
}
