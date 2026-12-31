// =============================================================================
// Encrypted storage for the API key and the database token.
// Electron's safeStorage encrypts with a key that Windows (DPAPI) ties to the
// signed-in Windows account. One file per secret, in the app's data folder.
// The page reaches this only through the three functions in preload.cjs.
// =============================================================================

const fs = require('fs');
const path = require('path');

const NAMES = ['ai', 'db'];

/**
 * @param {Electron.IpcMain} ipcMain
 * @param {Electron.SafeStorage} safeStorage
 * @param {string} dir the app's userData folder
 */
function registerSecrets(ipcMain, safeStorage, dir) {
    const handle = (channel, fn) => ipcMain.handle(channel, (event, name, ...args) => {
        if (!event.senderFrame?.url.startsWith('file://')) throw new Error('Not allowed');
        if (!NAMES.includes(name)) throw new Error('Unknown secret');
        return fn(path.join(dir, `secret-${name}.bin`), ...args);
    });

    handle('secrets:get', (file) => {
        try {
            return safeStorage.decryptString(fs.readFileSync(file));
        } catch {
            return null; // not saved, or saved by another Windows account
        }
    });

    handle('secrets:set', (file, value) => {
        if (typeof value !== 'string') throw new Error('Not a string');
        if (!safeStorage.isEncryptionAvailable()) throw new Error('Encryption is not available');
        fs.writeFileSync(`${file}.tmp`, safeStorage.encryptString(value));
        fs.renameSync(`${file}.tmp`, file); // never leaves a half-written secret
    });

    handle('secrets:remove', (file) => fs.rmSync(file, { force: true }));
}

module.exports = { registerSecrets };
