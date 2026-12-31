import { useCallback, useEffect, useRef, useState } from 'react';
import type { RepoView, SyncedRepo } from '../lib/sync';
import type { AiConfig } from '../lib/secretStore';
import { ruleKey } from '../lib/categories';
import { notesToSort, sortNotes, type NoteToSort } from '../lib/categorize';
import type { ClaudeErrorKind } from '../lib/claude';

const QUIET_MS = 1500;
const BUSY_MS = 60_000;

const MESSAGES: Record<ClaudeErrorKind, string> = {
    key: 'Anthropic rejected the API key, so new entries are not being categorized. Replace the key under Categories.',
    offline: 'Could not reach Claude. Check your internet connection.',
    busy: 'Claude is busy, or your key has reached its spend limit. New entries stay uncategorized until it works again.',
    other: 'Claude could not categorize some notes. You can try again later.',
};

/**
 * Asks Claude about notes that have no category: new entries by themselves a
 * moment after they are added, older ones only through sortOld(). It never
 * holds up adding an entry, and being offline is not an error.
 */
export function useAutoCategorize(repo: SyncedRepo | null, view: RepoView, ai: AiConfig | null) {
    const [message, setMessage] = useState<string | null>(null);
    const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
    /** Counts up to look again: after a job, on reconnect, and when Claude is no longer busy. */
    const [round, setRound] = useState(0);

    const running = useRef<Promise<void> | null>(null);
    /** Notes already asked about since the start, so an unanswered one is not asked forever. */
    const tried = useRef(new Set<string>());
    const keyRejected = useRef(false);
    const busyUntil = useRef(0);
    /** The key in use now: an answer to a replaced key says nothing about the new one. */
    const currentAi = useRef(ai);
    const currentRepo = useRef(repo);

    useEffect(() => {
        currentAi.current = ai;
        currentRepo.current = repo;
        tried.current.clear();
        keyRejected.current = false;
        busyUntil.current = 0;
        setMessage(null);
    }, [ai, repo]);

    useEffect(() => {
        const again = () => setRound((n) => n + 1);
        window.addEventListener('online', again);
        return () => window.removeEventListener('online', again);
    }, []);

    /** Runs one job. Returns what went wrong, or null. */
    const run = useCallback(async (
        notes: NoteToSort[], source: SyncedRepo, config: AiConfig, onProgress?: (done: number, total: number) => void,
    ): Promise<ClaudeErrorKind | null> => {
        const keys = notes.map((n) => ruleKey(n.note, n.dir));
        keys.forEach((k) => tried.current.add(k));
        const isCancelled = () => config !== currentAi.current || source !== currentRepo.current;
        try {
            const { createAsk } = await import('../lib/claude');
            await sortNotes(notes, source.getView().categories, createAsk(config.apiKey), (rules) => source.addAiRules(rules), onProgress, isCancelled);
            return null;
        } catch (err) {
            if (isCancelled()) return null;
            const kind: ClaudeErrorKind = (err as { kind?: ClaudeErrorKind })?.kind ?? 'other';
            if (kind !== 'other') keys.forEach((k) => tried.current.delete(k));
            if (kind === 'key') keyRejected.current = true;
            if (kind === 'busy') busyUntil.current = Date.now() + BUSY_MS;
            return kind;
        }
    }, []);

    useEffect(() => {
        if (!repo || !ai || keyRejected.current || running.current) return;
        const pending = notesToSort(view.transactions, view.rules, view.categories, ai.enabledAt)
            .filter((n) => !tried.current.has(ruleKey(n.note, n.dir)));
        if (pending.length === 0) return;
        const timer = setTimeout(() => {
            if (running.current) return;
            running.current = run(pending, repo, ai).then((problem) => {
                running.current = null;
                // Offline waits for the `online` event or the next change
                if (problem !== 'offline') setRound((n) => n + 1);
                if (problem !== 'offline') setMessage(problem && MESSAGES[problem]);
            });
        }, Math.max(QUIET_MS, busyUntil.current - Date.now()));
        return () => clearTimeout(timer);
    }, [repo, ai, view, round, run]);

    const sortOld = useCallback(async () => {
        if (!repo || !ai) return;
        await running.current;
        const { transactions, rules, categories } = repo.getView();
        const notes = notesToSort(transactions, rules, categories);
        setMessage(null);
        const job = run(notes, repo, ai, (done, total) => setProgress({ done, total })).then((problem) => {
            running.current = null;
            setProgress(null);
            setMessage(problem && MESSAGES[problem]);
            setRound((n) => n + 1);
        });
        running.current = job;
        await job;
    }, [repo, ai, run]);

    return { message, progress, sortOld };
}
