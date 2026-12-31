import { Capacitor } from '@capacitor/core';

type DesktopFiles = { save(name: string, text: string): Promise<string> };

/**
 * Hands a text file to the user: straight into Downloads on Windows, through
 * the share sheet on Android. Resolves to a message to show, or null.
 */
export async function saveTextFile(name: string, text: string): Promise<string | null> {
    const desktop = (globalThis as { moneyTabsFiles?: DesktopFiles }).moneyTabsFiles;
    if (desktop) return `Saved to Downloads: ${await desktop.save(name, text)}`;

    if (Capacitor.isNativePlatform()) {
        const [{ Filesystem, Directory, Encoding }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')]);
        const { uri } = await Filesystem.writeFile({ path: name, data: text, directory: Directory.Cache, encoding: Encoding.UTF8 });
        await Share.share({ title: name, files: [uri] }).catch((err) => {
            if (!/cancel/i.test(String(err?.message))) throw err; // closing the sheet is fine
        });
        return null;
    }

    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return null;
}
