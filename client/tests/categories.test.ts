import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boot, device, withServer, type Device } from './support/devices.ts';
import { DEFAULT_CATEGORIES, NONE, normalizeNote, resolveCategory, ruleKey, type CategoryRule } from '../src/lib/categories.ts';

const cats = DEFAULT_CATEGORIES;
const rule = (note: string, dir: 'in' | 'out', c: string): [string, CategoryRule] => [ruleKey(note, dir), { c, by: 'user' }];
const entry = (over: object = {}) => ({ kind: 'normal' as const, title: 'Tea', amount: -10, tag: null, ...over });
const cat = (d: Device, title: string) => d.repo.getView().transactions.find((t) => t.title === title)!.categoryId;
const find = (d: Device, title: string) => d.repo.getView().transactions.find((t) => t.title === title)!.id;

test('notes match whatever their case, spacing or character width', () => {
    assert.equal(normalizeNote('  Uber   RIDE '), 'uber ride');
    assert.equal(normalizeNote('Ｕｂｅｒ'), 'uber');
});

test('resolveCategory: own pick, then the rule for the note, then nothing', () => {
    const rules = new Map([rule('tea', 'out', 'food'), rule('refund', 'out', 'shopping'), rule('refund', 'in', 'other'), rule('old', 'out', 'gone')]);
    assert.equal(resolveCategory(entry(), rules, cats), 'food');
    assert.equal(resolveCategory(entry({ tag: 'travel' }), rules, cats), 'travel');
    assert.equal(resolveCategory(entry({ tag: NONE }), rules, cats), null);
    assert.equal(resolveCategory(entry({ title: 'unknown' }), rules, cats), null);
    assert.equal(resolveCategory(entry({ title: 'old' }), rules, cats), null, 'deleted category');
    assert.equal(resolveCategory(entry({ tag: 'gone' }), rules, cats), null, 'a pick of a deleted category does not fall back to the rule');
    assert.equal(resolveCategory(entry({ title: 'refund', amount: -5 }), rules, cats), 'shopping');
    assert.equal(resolveCategory(entry({ title: 'refund', amount: 5 }), rules, cats), 'other');
    for (const kind of ['transfer', 'opening'] as const) assert.equal(resolveCategory(entry({ kind, tag: 'food' }), rules, cats), null);
});

async function withEntries(url: string): Promise<Device> {
    const d = await boot(device(url));
    await d.repo.addAccount('Cash', 100, 'wallet');
    const id = d.repo.getView().accounts[0].id;
    await d.repo.adjustAccount(id, -10, 'tea');
    await d.repo.adjustAccount(id, -12, 'Tea ');
    await d.repo.adjustAccount(id, -15, 'TEA', { tag: 'travel' });
    await d.repo.adjustAccount(id, -20, '');
    await d.repo.adjustAccount(id, -21, 'spent  funds');
    return d;
}

test('a pick is remembered for the note, but never overrides another pick', () => withServer(async (url) => {
    const a = await withEntries(url);
    await a.repo.setEntryCategory(find(a, 'tea'), 'food');
    assert.deepEqual([cat(a, 'tea'), cat(a, 'Tea'), cat(a, 'TEA')], ['food', 'food', 'travel']);
    await a.repo.setEntryCategory(find(a, 'tea'), NONE);
    assert.deepEqual([cat(a, 'tea'), cat(a, 'Tea')], [null, 'food'], 'choosing Uncategorized affects only that entry');
    await assert.rejects(a.repo.setEntryCategory(find(a, 'tea'), 'nope'), /Category not found/);
}));

test('a pick on an entry without a real note stays on that entry', () => withServer(async (url) => {
    const a = await withEntries(url);
    await a.repo.setEntryCategory(find(a, 'Spent funds'), 'rent');
    assert.deepEqual([cat(a, 'Spent funds'), cat(a, 'spent  funds')], ['rent', null]);
}));

test("Claude's rules never replace the user's, even when synced later", () => withServer(async (url) => {
    const a = await withEntries(url);
    await a.repo.sync();
    const b = await boot(device(url));
    await b.repo.sync();

    a.online = b.online = false;
    await a.repo.setEntryCategory(find(a, 'tea'), 'food');
    await new Promise((r) => setTimeout(r, 10));
    await b.repo.addAiRules([{ note: 'tea', dir: 'out', c: 'groceries' }]); // later, on a device that has not seen the pick
    assert.equal(cat(b, 'Tea'), 'groceries');
    a.online = b.online = true;
    for (const order of [[a, b], [b, a]]) for (const d of order) await d.repo.sync();
    assert.deepEqual([cat(a, 'Tea'), cat(b, 'Tea')], ['food', 'food']);

    await a.repo.addAiRules([{ note: 'tea', dir: 'out', c: 'rent' }]);
    assert.equal(cat(a, 'Tea'), 'food');
    await a.repo.changeCategories((list) => list.filter((c) => c.id !== 'food'));
    assert.equal(cat(a, 'Tea'), null);
    await a.repo.addAiRules([{ note: 'tea', dir: 'out', c: 'groceries' }]);
    assert.equal(cat(a, 'Tea'), null, 'even after its category is deleted');

    await a.repo.addAiRules([{ note: 'bus', dir: 'out', c: 'transport' }]);
    await a.repo.changeCategories((list) => list.filter((c) => c.id !== 'transport'));
    await a.repo.addAiRules([{ note: 'bus', dir: 'out', c: 'travel' }]);
    assert.equal(a.repo.getView().rules.get(ruleKey('bus', 'out'))!.c, 'travel', 'its own rule for a deleted category is replaced');
}));

test('categories and rules reach a second device, and corrupt ones are ignored', () => withServer(async (url, server) => {
    const a = await withEntries(url);
    await a.repo.changeCategories(() => [{ id: 'food', name: 'Eating out' }]);
    await a.repo.setEntryCategory(find(a, 'tea'), 'food');
    await a.repo.sync();
    const b = await boot(device(url));
    await b.repo.sync();
    assert.deepEqual(b.repo.getView().categories, [{ id: 'food', name: 'Eating out' }]);
    assert.equal(cat(b, 'Tea'), 'food');

    server.db.exec(`UPDATE settings SET value = '{oops', updated_at = updated_at + 1`);
    const c = await boot(device(url));
    await c.repo.sync();
    assert.deepEqual(c.repo.getView().categories, DEFAULT_CATEGORIES);
    assert.equal(cat(c, 'Tea'), null);
}));

test('category names are checked', () => withServer(async (url) => {
    const a = await boot(device(url));
    await assert.rejects(a.repo.changeCategories(() => [{ id: 'x', name: ' ' }]), /cannot be empty/);
    await assert.rejects(a.repo.changeCategories(() => [{ id: 'x', name: 'Pets' }, { id: 'y', name: ' pets' }]), /already exists/);
}));

test('changes made in quick succession build on each other', () => withServer(async (url) => {
    const a = await boot(device(url));
    await Promise.all([ // the second starts before the first has reached the disk
        a.repo.changeCategories((list) => list.map((c) => (c.id === 'food' ? { ...c, name: 'Eating out' } : c))),
        a.repo.changeCategories((list) => [...list, { id: 'pets', name: 'Pets' }]),
        assert.rejects(a.repo.changeCategories((list) => [...list, { id: 'x', name: 'eating OUT' }]), /already exists/),
    ]);
    const names = a.repo.getView().categories.map((c) => c.name);
    assert.ok(names.includes('Eating out') && names.includes('Pets') && !names.includes('Food'));
}));
