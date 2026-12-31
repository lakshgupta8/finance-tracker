// Saves an exported file into the user's Downloads folder. There is no save
// window on purpose: on Windows, a native window can leave the page without
// keyboard focus (see ConfirmDialog.tsx).

const fs = require('fs');
const path = require('path');

/**
 * @param {Electron.IpcMain} ipcMain
 * @param {() => string} folder where to save
 */
function registerFiles(ipcMain, folder) {
    ipcMain.handle('files:save', (event, name, text) => {
        if (!event.senderFrame?.url.startsWith('file://')) throw new Error('Not allowed');
        if (!/^[\w-]+\.csv$/.test(name) || typeof text !== 'string') throw new Error('Not an export');
        const base = name.slice(0, -4);
        for (let n = 0; ; n++) {
            const file = n ? `${base} (${n}).csv` : name;
            try {
                fs.writeFileSync(path.join(folder(), file), text, { flag: 'wx' }); // never overwrites
                return file;
            } catch (err) {
                if (err.code !== 'EEXIST' || n > 999) throw err;
            }
        }
    });
}

module.exports = { registerFiles };
