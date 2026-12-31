/* =============================================================================
 * DATABASE CONNECTION CONFIG
 * The apps talk directly to a hosted Turso (libSQL) database. The connection
 * details are either baked in at build time via VITE_TURSO_URL /
 * VITE_TURSO_AUTH_TOKEN, or entered once inside the app and kept in
 * encrypted storage (see secretStore.ts).
 * ============================================================================= */

import { pickBackend, readSecret, writeSecret } from './secretStore.ts';

export type DbConfig = {
    url: string;
    authToken: string;
};

const PLAIN_KEY = 'money_tabs_db_config';

function envDefaults(): DbConfig | null {
    const url = (import.meta.env?.VITE_TURSO_URL as string | undefined)?.trim();
    const authToken = (import.meta.env?.VITE_TURSO_AUTH_TOKEN as string | undefined)?.trim();
    if (url && authToken) return { url, authToken };
    return null;
}

/** Versions up to 1.2.0 kept the config here, in plain text. */
function readPlainCopy(): DbConfig | null {
    try {
        return asConfig(JSON.parse(localStorage.getItem(PLAIN_KEY) ?? 'null'));
    } catch {
        return null;
    }
}

function asConfig(c: any): DbConfig | null {
    return c && typeof c.url === 'string' && typeof c.authToken === 'string' ? { url: c.url, authToken: c.authToken } : null;
}

/**
 * Loads the connection, first moving a plain copy into encrypted storage. The
 * plain copy is deleted only once the encrypted one has been read back, so a
 * failed move cannot lock the user out. This version always deletes it, so if
 * one exists an old version wrote it last and it is the current one.
 */
export async function loadDbConfig(backend = pickBackend()): Promise<DbConfig | null> {
    const plain = readPlainCopy();
    if (plain) {
        await saveDbConfig(plain, backend).catch(() => console.warn('The database token could not be moved to encrypted storage'));
        return plain;
    }
    return asConfig(await readSecret('db', backend)) ?? envDefaults();
}

/** Throws SecretStoreUnavailable, storing nothing, on a device without encryption. */
export async function saveDbConfig(cfg: DbConfig, backend = pickBackend()): Promise<void> {
    await writeSecret('db', cfg, backend);
    localStorage.removeItem(PLAIN_KEY);
}

export async function clearDbConfig(backend = pickBackend()): Promise<void> {
    localStorage.removeItem(PLAIN_KEY);
    await backend?.remove('db');
}

/** Accepts libsql://, https:// or a bare host and returns a clean URL. */
export function normalizeDbUrl(input: string): string {
    let url = input.trim();
    if (!url) return url;
    if (!/^[a-z]+:\/\//i.test(url)) url = `libsql://${url}`;
    return url.replace(/\/+$/, '');
}
