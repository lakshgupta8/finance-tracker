/* =============================================================================
 * SECRETS
 * The Anthropic API key and the database token are stored only in a form the
 * operating system encrypted: Electron safeStorage (Windows DPAPI) through
 * desktop/preload.cjs, or an Android Keystore key. There is no plain-text
 * fallback: where neither exists, saving fails with SecretStoreUnavailable.
 * ============================================================================= */

import { Capacitor } from '@capacitor/core';

export type SecretName = 'ai' | 'db';

export interface SecretBackend {
    get(name: SecretName): Promise<string | null>;
    set(name: SecretName, value: string): Promise<void>;
    remove(name: SecretName): Promise<void>;
}

/** `enabledAt`: only entries created from then on are categorized without asking. */
export type AiConfig = { apiKey: string; enabledAt: number };

export class SecretStoreUnavailable extends Error {
    constructor() {
        super("This device can't store secrets securely");
        this.name = 'SecretStoreUnavailable';
    }
}

// Android only. The plugin also has a browser version, but that one writes plain
// text to localStorage, so it must never be reached.
const androidKeystore: SecretBackend = {
    async get(name) {
        const { SecureStorage } = await import('@aparajita/capacitor-secure-storage');
        return SecureStorage.getItem(name);
    },
    async set(name, value) {
        const { SecureStorage } = await import('@aparajita/capacitor-secure-storage');
        await SecureStorage.setItem(name, value);
    },
    async remove(name) {
        const { SecureStorage } = await import('@aparajita/capacitor-secure-storage');
        await SecureStorage.removeItem(name);
    },
};

export function pickBackend(): SecretBackend | null {
    const desktop = (globalThis as { moneyTabsSecrets?: SecretBackend }).moneyTabsSecrets;
    if (desktop) return desktop;
    return Capacitor.getPlatform() === 'android' ? androidKeystore : null;
}

/** A secret that is missing, or that this device can no longer decrypt, is null. */
export async function readSecret(name: SecretName, backend: SecretBackend | null): Promise<unknown> {
    try {
        const text = await backend?.get(name);
        return text ? JSON.parse(text) : null;
    } catch {
        return null;
    }
}

/** Resolves only once the secret has been read back. */
export async function writeSecret(name: SecretName, value: object, backend: SecretBackend | null): Promise<void> {
    const text = JSON.stringify(value);
    let stored: string | null = null;
    try {
        await backend?.set(name, text);
        stored = (await backend?.get(name)) ?? null;
    } catch { /* reported below, without details that could contain the secret */ }
    if (stored !== text) throw new SecretStoreUnavailable();
}

export async function loadAiConfig(backend = pickBackend()): Promise<AiConfig | null> {
    const c = (await readSecret('ai', backend)) as Partial<AiConfig> | null;
    return c && typeof c.apiKey === 'string' && typeof c.enabledAt === 'number' ? { apiKey: c.apiKey, enabledAt: c.enabledAt } : null;
}

export async function saveAiConfig(config: AiConfig, backend = pickBackend()): Promise<void> {
    await writeSecret('ai', config, backend);
}

export async function clearAiConfig(backend = pickBackend()): Promise<void> {
    await backend?.remove('ai');
}
