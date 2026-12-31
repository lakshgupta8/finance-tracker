/* =============================================================================
 * WHAT TO ASK CLAUDE, AND WHAT TO BELIEVE
 * Pure functions: the request itself is in claude.ts.
 * ============================================================================= */

import type { Transaction } from '../types';
import { NONE, directionOf, isRealNote, isUsableRule, ruleKey, type Category, type CategoryRule, type Direction } from './categories.ts';

/** Everything that leaves the device about an entry. */
export type NoteToSort = { note: string; dir: Direction };
export type Ask = (notes: NoteToSort[], categories: Category[]) => Promise<{ i: number; category: string }[]>;
export type NewRule = { note: string; dir: Direction; c: string };

export const BATCH_SIZE = 40;
export const UNSURE = 'unsure';

/** Notes without a category, each once. With `since`, only from entries created (not dated) from then on. */
export function notesToSort(txs: Transaction[], rules: Map<string, CategoryRule>, categories: Category[], since?: number): NoteToSort[] {
    const found = new Map<string, NoteToSort>();
    for (const t of txs) {
        if (t.kind !== 'normal' || t.tag != null || !isRealNote(t.title)) continue;
        if (since !== undefined && t.id / 1000 < since) continue; // ids hold the creation time, see SyncedRepo.newId
        const dir = directionOf(t.amount);
        const key = ruleKey(t.title, dir);
        if (!found.has(key) && !isUsableRule(rules.get(key), categories)) found.set(key, { note: t.title.trim(), dir });
    }
    return [...found.values()];
}

export function acceptAnswers(notes: NoteToSort[], answers: { i: number; category: string }[], categories: Category[]): NewRule[] {
    const accepted = new Map<number, NewRule>();
    for (const { i, category } of answers) {
        const item = notes[i];
        const c = category === UNSURE ? NONE : category;
        if (!item || accepted.has(i) || (c !== NONE && !categories.some((x) => x.id === c))) continue;
        accepted.set(i, { note: item.note, dir: item.dir, c });
    }
    return [...accepted.values()];
}

/** Asks in batches, saving after each one, so a failure keeps the earlier answers. */
export async function sortNotes(
    notes: NoteToSort[], categories: Category[], ask: Ask, save: (rules: NewRule[]) => Promise<void>,
    onProgress?: (done: number, total: number) => void, isCancelled?: () => boolean,
): Promise<void> {
    onProgress?.(0, notes.length);
    for (let start = 0; start < notes.length; start += BATCH_SIZE) {
        if (isCancelled?.()) return;
        const batch = notes.slice(start, start + BATCH_SIZE);
        await save(acceptAnswers(batch, await ask(batch, categories), categories));
        onProgress?.(start + batch.length, notes.length);
    }
}
