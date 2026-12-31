// Shared by the tests: simulated devices, each with its own local copy, that can be switched offline.
import type { DatabaseSync } from 'node:sqlite';
import { createClient, type Client } from '@libsql/client';
import { startHranaServer } from './hrana-server.mjs';
import { SyncedRepo } from '../../src/lib/sync.ts';
import { MemoryStore } from '../../src/lib/localStore.ts';

export const TOKEN = 'test-token';
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type Device = { repo: SyncedRepo; store: MemoryStore; client: Client; online: boolean };
const liveDevices: Device[] = [];

export function device(url: string, store = new MemoryStore(), token = TOKEN): Device {
    const d = { online: true } as Device;
    d.store = store;
    d.client = createClient({
        url,
        authToken: token,
        fetch: ((input: any, init?: any) => (d.online ? fetch(input, init) : Promise.reject(new TypeError('fetch failed')))) as any,
    });
    d.repo = new SyncedRepo(store, d.client);
    liveDevices.push(d);
    return d;
}

export async function boot(d: Device) {
    await d.repo.init();
    return d;
}

export const balances = (d: Device) => Object.fromEntries(d.repo.getView().accounts.map((a) => [a.name, a.balance]));

export async function withServer(fn: (url: string, server: Awaited<ReturnType<typeof startHranaServer>>) => Promise<void>) {
    const server = await startHranaServer({ token: TOKEN });
    try {
        await fn(server.url, server);
    } finally {
        liveDevices.splice(0).forEach((d) => d.repo.stop()); // cancel queued background syncs
        await server.close();
    }
}

export function createV1(db: DatabaseSync) {
    db.exec(`
        CREATE TABLE account (id INTEGER NOT NULL, name VARCHAR(100) NOT NULL, balance FLOAT NOT NULL, icon VARCHAR(20), PRIMARY KEY (id), UNIQUE (name));
        CREATE TABLE "transaction" (id INTEGER NOT NULL, title VARCHAR(100) NOT NULL, amount FLOAT NOT NULL, category VARCHAR(50), date_added VARCHAR(50) DEFAULT 'not timed', PRIMARY KEY (id));
        CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `);
}
