import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import {
    SecretStoreUnavailable, clearAiConfig, loadAiConfig, pickBackend, saveAiConfig, type SecretBackend, type SecretName,
} from '../src/lib/secretStore.ts';
import { clearDbConfig, loadDbConfig, saveDbConfig } from '../src/lib/config.ts';

const AI = { apiKey: 'sk-ant-FAKE', enabledAt: 123 };
const DB = { url: 'libsql://x', authToken: 'secret-token' };
const PLAIN = 'money_tabs_db_config';

class FakeBackend implements SecretBackend {
    data = new Map<SecretName, string>();
    async get(name: SecretName) { return this.data.get(name) ?? null; }
    async set(name: SecretName, value: string) { this.data.set(name, value); }
    async remove(name: SecretName) { this.data.delete(name); }
}

let plain: Map<string, string>;
beforeEach(() => {
    plain = new Map();
    (globalThis as any).localStorage = {
        getItem: (k: string) => plain.get(k) ?? null, setItem: (k: string, v: string) => plain.set(k, v), removeItem: (k: string) => plain.delete(k),
    };
});
afterEach(() => { delete (globalThis as any).localStorage; });

test('the API key is saved, loaded and cleared, and never touches localStorage', async () => {
    const b = new FakeBackend();
    await saveAiConfig(AI, b);
    assert.deepEqual(await loadAiConfig(b), AI);
    assert.equal(plain.size, 0);
    await clearAiConfig(b);
    assert.equal(await loadAiConfig(b), null);
});

test('without encryption nothing is saved', async () => {
    assert.equal(pickBackend(), null, 'a plain browser has none');
    assert.equal(await loadAiConfig(null), null);
    await assert.rejects(saveAiConfig(AI, null), SecretStoreUnavailable);
    await assert.rejects(saveDbConfig(DB, null), SecretStoreUnavailable);
    const refuses = new FakeBackend();
    refuses.set = async () => { throw new Error('encryption is not available'); };
    await assert.rejects(saveAiConfig(AI, refuses), SecretStoreUnavailable);
    await assert.rejects(saveDbConfig(DB, refuses), SecretStoreUnavailable);
    assert.equal(plain.size, 0);
});

test('an unreadable or invalid stored key counts as none', async () => {
    const b = new FakeBackend();
    for (const bad of ['junk', '{}', '{"apiKey":5,"enabledAt":1}', 'null']) {
        b.data.set('ai', bad);
        assert.equal(await loadAiConfig(b), null, bad);
    }
    b.get = async () => { throw new Error('cannot decrypt'); };
    assert.equal(await loadAiConfig(b), null);
    assert.equal(await loadDbConfig(b), null);
});

test('an old plain database config moves over', async () => {
    const b = new FakeBackend();
    plain.set(PLAIN, JSON.stringify(DB));
    assert.deepEqual(await loadDbConfig(b), DB);
    assert.equal(plain.size, 0);
    assert.deepEqual(await loadDbConfig(b), DB, 'still there on the next start');
});

test('a failed move keeps the plain copy', async () => {
    const throws = new FakeBackend();
    throws.set = async () => { throw new Error('no'); };
    const forgets = new FakeBackend();
    forgets.set = async () => undefined;
    for (const b of [throws, forgets, null]) {
        plain.set(PLAIN, JSON.stringify(DB));
        assert.deepEqual(await loadDbConfig(b), DB);
        assert.equal(plain.has(PLAIN), true);
    }
});

test('a plain copy next to an encrypted one was written later by an old version, so it wins', async () => {
    const b = new FakeBackend();
    await saveDbConfig(DB, b);
    const newer = { ...DB, authToken: 'newer' };
    plain.set(PLAIN, JSON.stringify(newer));
    assert.deepEqual(await loadDbConfig(b), newer);
    assert.equal(plain.size, 0);
    assert.deepEqual(await loadDbConfig(b), newer);
});

test('saving or clearing the database config also removes a plain copy', async () => {
    const b = new FakeBackend();
    plain.set(PLAIN, '{"url":"old","authToken":"old"}');
    await saveDbConfig(DB, b);
    assert.equal(plain.size, 0);
    plain.set(PLAIN, JSON.stringify(DB));
    await clearDbConfig(b);
    assert.equal(plain.size, 0);
    assert.equal(await loadDbConfig(b), null);
});
