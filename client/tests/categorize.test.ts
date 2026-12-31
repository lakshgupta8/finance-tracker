import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acceptAnswers, notesToSort, sortNotes, type NoteToSort } from '../src/lib/categorize.ts';
import { ClaudeError, createAsk } from '../src/lib/claude.ts';
import { DEFAULT_CATEGORIES, ruleKey, type CategoryRule } from '../src/lib/categories.ts';
import type { Transaction } from '../src/types/index.ts';

const cats = DEFAULT_CATEGORIES;
let next = 1;
const tx = (title: string, over: Partial<Transaction> = {}): Transaction => ({
    id: next++, kind: 'normal', title, amount: -10, account_id: 1, category: 'Cash', date_added: '', date: 1,
    tag: null, transferId: null, counterpart: null, categoryId: null, ...over,
});
const notes = (list: NoteToSort[]) => list.map((n) => `${n.dir}:${n.note}`);

test('notesToSort: one item per note and direction, only those that need an answer', () => {
    const rules = new Map<string, CategoryRule>([
        [ruleKey('rent', 'out'), { c: 'rent', by: 'user' }],
        [ruleKey('misc', 'out'), { c: 'none', by: 'ai' }],
        [ruleKey('old', 'out'), { c: 'deleted', by: 'ai' }],
    ]);
    const list = notesToSort([
        tx('Zomato '), tx('zomato'), tx('zomato', { amount: 5 }), tx('Rent'), tx('misc'), tx('old'), tx('tagged', { tag: 'food' }),
        tx('Transfer', { kind: 'transfer' }), tx('Start', { kind: 'opening' }), tx('  '), tx('Added funds', { amount: 5 }), tx('spent funds'),
    ], rules, cats);
    assert.deepEqual(notes(list), ['out:Zomato', 'in:zomato', 'out:old']);
});

test('with since, only entries created after it count, whatever date they carry', () => {
    const since = 1_800_000_000_000;
    const list = notesToSort([tx('before', { id: since * 1000 - 1000 }), tx('after', { id: since * 1000 + 5, date: 1 }), tx('migrated', { id: 12 })], new Map(), cats, since);
    assert.deepEqual(notes(list), ['out:after']);
});

test('items contain nothing but note and dir', () => {
    const [item] = notesToSort([tx('tea', { amount: -1234, category: 'Secret tab' })], new Map(), cats);
    assert.deepEqual(Object.keys(item), ['note', 'dir']);
});

test('acceptAnswers keeps valid answers and drops the rest', () => {
    const asked: NoteToSort[] = ['a', 'b', 'c', 'd'].map((note) => ({ note, dir: 'out' }));
    const got = acceptAnswers(asked, [
        { i: -1, category: 'food' }, { i: 4, category: 'food' }, { i: 0.5, category: 'food' }, { i: 0, category: 'made-up' },
        { i: 1, category: 'food' }, { i: 1, category: 'rent' }, { i: 2, category: 'unsure' },
    ], cats);
    assert.deepEqual(got, [{ note: 'b', dir: 'out', c: 'food' }, { note: 'c', dir: 'out', c: 'none' }]);
});

test('sortNotes works in batches of 40 and keeps what was saved before a failure', async () => {
    const many: NoteToSort[] = Array.from({ length: 90 }, (_, i) => ({ note: `n${i}`, dir: 'out' }));
    const calls: number[] = [];
    const saved: string[] = [];
    const progress: string[] = [];
    const answer = async (batch: NoteToSort[]) => { calls.push(batch.length); return batch.map((_, i) => ({ i, category: 'food' })); };
    const save = async (rules: { note: string }[]) => { saved.push(...rules.map((r) => r.note)); };
    await sortNotes(many, cats, answer, save, (done, total) => progress.push(`${done}/${total}`));
    assert.deepEqual([calls, saved.length, saved.at(-1), progress], [[40, 40, 10], 90, 'n89', ['0/90', '40/90', '80/90', '90/90']]);

    saved.length = calls.length = 0;
    await assert.rejects(sortNotes(many, cats, async (b) => { if (calls.length === 1) throw new Error('boom'); return answer(b); }, save), /boom/);
    assert.equal(saved.length, 40);
});

// ------------------------------------------------------- the request itself, with a fake network

const KEY = 'sk-ant-FAKE-unit-test';
const reply = (over: object = {}) => new Response(JSON.stringify({
    id: 'm', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', stop_reason: 'end_turn', stop_sequence: null,
    content: [{ type: 'text', text: JSON.stringify({ results: [{ i: 0, category: 'food' }] }) }], usage: { input_tokens: 1, output_tokens: 1 }, ...over,
}), { status: 200, headers: { 'content-type': 'application/json' } });
const failure = (status: number) => async () => new Response(
    JSON.stringify({ type: 'error', error: { type: 'x', message: `bad ${KEY}` } }), { status, headers: { 'content-type': 'application/json', 'x-should-retry': 'false' } });
const asked: NoteToSort[] = [{ note: 'zomato', dir: 'out' }];

test('the request names the model and carries only notes and category names', async () => {
    let sent: any;
    const answers = await createAsk(KEY, async (_url, init) => { sent = JSON.parse(String(init!.body)); return reply(); })(asked, cats);
    assert.deepEqual(answers, [{ i: 0, category: 'food' }]);
    assert.equal(sent.model, 'claude-haiku-5-5');
    assert.equal(sent.max_tokens, 8000);
    assert.equal(sent.output_config.effort, 'low');
    assert.ok(!('temperature' in sent) && !('thinking' in sent));
    assert.deepEqual(JSON.parse(sent.messages[0].content), { categories: cats, notes: [{ i: 0, note: 'zomato', dir: 'out' }] });
});

test('failures are sorted by what the user can do, and never repeat the key', async () => {
    const cases: [string, typeof fetch][] = [
        ['key', failure(401)], ['key', failure(403)], ['busy', failure(429)], ['other', failure(400)],
        ['offline', async () => { throw new TypeError('Failed to fetch'); }],
        ['other', async () => reply({ stop_reason: 'max_tokens' })], ['other', async () => reply({ stop_reason: 'refusal', content: [] })],
        ['other', async () => reply({ content: [{ type: 'text', text: 'not json' }] })],
    ];
    await Promise.all(cases.map(async ([kind, fetchFn]) => {
        await assert.rejects(createAsk(KEY, fetchFn)(asked, cats), (err: unknown) => {
            assert.ok(err instanceof ClaudeError);
            assert.equal(err.kind, kind);
            assert.ok(!`${err.message}${err.stack}${JSON.stringify(err)}${String((err as any).cause ?? '')}`.includes(KEY));
            return true;
        });
    }));
});
