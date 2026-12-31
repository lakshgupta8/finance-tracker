import { useState } from 'react';
import type { FormEvent } from 'react';
import { KeyRound, Sparkles, Trash2 } from 'lucide-react';
import type { Category } from '../lib/categories';
import type { ConfirmOptions } from './ConfirmDialog';
import { FormError, Modal, inputCls, primaryButtonCls, secondaryButtonCls } from './Modal';

export interface AiSettingsProps {
    hasKey: boolean;
    /** Throws when the device cannot store it securely. */
    onSaveKey: (apiKey: string) => Promise<void>;
    onRemoveKey: () => Promise<void>;
    /** How many notes the "old entries" button would send. */
    oldCount: number;
    onSortOld: () => Promise<void>;
    progress: { done: number; total: number } | null;
    message: string | null;
}

interface CategorySettingsProps {
    /** Null where secrets cannot be stored, e.g. a plain browser. */
    ai: AiSettingsProps | null;
    categories: Category[];
    onChange: (change: (list: Category[]) => Category[]) => Promise<void>;
    askConfirm: (options: ConfirmOptions) => Promise<boolean>;
    onClose: () => void;
}

function CategoryRow({ category, onRename, onDelete }: { category: Category; onRename: (name: string) => Promise<boolean>; onDelete: () => void }) {
    const [name, setName] = useState(category.name);
    const save = async () => {
        if (name.trim() === category.name || !await onRename(name)) setName(category.name);
    };
    return (
        <div className="flex items-center gap-2">
            <input
                type="text"
                value={name}
                aria-label={`Name of ${category.name}`}
                onChange={(e) => setName(e.target.value)}
                onBlur={save}
                onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                className={`${inputCls} py-2.5!`}
            />
            <button
                type="button"
                onClick={onDelete}
                aria-label={`Delete category ${category.name}`}
                className="hover:bg-rose-500/10 p-2.5 rounded-xl text-neutral-500 hover:text-rose-400 transition-all cursor-pointer shrink-0"
            >
                <Trash2 className="w-4 h-4" />
            </button>
        </div>
    );
}

function AiSettings({ hasKey, onSaveKey, onRemoveKey, oldCount, onSortOld, progress, message, askConfirm }: AiSettingsProps & Pick<CategorySettingsProps, 'askConfirm'>) {
    const [key, setKey] = useState('');
    const [isReplacing, setIsReplacing] = useState(false);
    const [errorMsg, setErrorMsg] = useState('');

    const handleSave = async (e: FormEvent) => {
        e.preventDefault();
        const clean = key.trim();
        if (!/^sk-ant-\S+$/.test(clean)) return setErrorMsg('An Anthropic API key starts with sk-ant-');
        try {
            await onSaveKey(clean);
            setKey('');
            setErrorMsg('');
            setIsReplacing(false);
        } catch (err: any) {
            setErrorMsg(err?.name === 'SecretStoreUnavailable'
                ? "This device can't store the key securely, so it was not saved."
                : 'The key could not be saved.');
        }
    };

    const handleRemove = async () => {
        try {
            await onRemoveKey();
            setErrorMsg('');
        } catch {
            setErrorMsg('The key could not be removed.');
        }
    };

    const handleSortOld = async () => {
        if (await askConfirm({
            title: 'Categorize old entries',
            message: `Send ${oldCount} note${oldCount === 1 ? '' : 's'} to Claude?\n\nEach different note is sent once, with whether it was money in or out.`,
            confirmLabel: 'Send',
        })) await onSortOld();
    };

    return (
        <section className="space-y-3 bg-neutral-900/40 p-4 border border-neutral-800/80 rounded-2xl">
            <h4 className="flex items-center gap-2 font-bold text-neutral-200 text-sm">
                <Sparkles className="w-4 h-4 text-indigo-400" />
                Categorize automatically with Claude
            </h4>
            <p className="text-neutral-500 text-xs leading-relaxed">
                Your notes, and whether each was money in or out, are sent to Anthropic to pick a category. Amounts, balances and tab names are not sent. The key is stored encrypted on this device only.
            </p>
            <FormError message={errorMsg || message || ''} />
            {hasKey && !isReplacing ? (
                <>
                    <div className="flex items-center gap-2">
                        <span className="flex flex-1 items-center gap-2 font-bold text-emerald-400 text-sm"><KeyRound className="w-4 h-4" /> Key saved</span>
                        <button type="button" onClick={() => setIsReplacing(true)} className="hover:bg-neutral-800 px-3 py-2 rounded-lg font-bold text-neutral-300 text-xs cursor-pointer">Replace</button>
                        <button type="button" onClick={handleRemove} className="hover:bg-rose-500/10 px-3 py-2 rounded-lg font-bold text-rose-400 text-xs cursor-pointer">Remove</button>
                    </div>
                    {progress ? (
                        <p role="status" className="text-neutral-400 text-xs">Categorizing: {progress.done} of {progress.total} notes</p>
                    ) : oldCount > 0 && (
                        <button type="button" onClick={handleSortOld} className={`${secondaryButtonCls} w-full`}>Categorize old entries</button>
                    )}
                </>
            ) : (
                <form onSubmit={handleSave} className="space-y-3">
                    <input
                        type="password"
                        autoComplete="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        placeholder="sk-ant-..."
                        aria-label="Anthropic API key"
                        value={key}
                        onChange={(e) => setKey(e.target.value)}
                        className={`${inputCls} font-mono`}
                    />
                    <div className="flex gap-3">
                        {isReplacing && <button type="button" onClick={() => { setIsReplacing(false); setKey(''); setErrorMsg(''); }} className={secondaryButtonCls}>Cancel</button>}
                        <button type="submit" className={primaryButtonCls}>Save key</button>
                    </div>
                </form>
            )}
        </section>
    );
}

export function CategorySettings({ ai, categories, onChange, askConfirm, onClose }: CategorySettingsProps) {
    const [newName, setNewName] = useState('');
    const [errorMsg, setErrorMsg] = useState('');

    const save = async (change: (list: Category[]) => Category[]): Promise<boolean> => {
        try {
            await onChange(change);
            setErrorMsg('');
            return true;
        } catch (err: any) {
            setErrorMsg(err?.message || 'Could not save the categories.');
            return false;
        }
    };

    const handleAdd = async (e: FormEvent) => {
        e.preventDefault();
        const id = `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
        if (await save((list) => [...list, { id, name: newName }])) setNewName('');
    };

    const handleDelete = async (category: Category) => {
        if (await askConfirm({
            title: 'Delete category',
            message: `Delete "${category.name}"? Its entries become uncategorized. No money changes.`,
            confirmLabel: 'Delete',
        })) await save((list) => list.filter((c) => c.id !== category.id));
    };

    return (
        <Modal title="Categories" onClose={onClose}>
            <div className="space-y-3">
                {ai && <AiSettings {...ai} askConfirm={askConfirm} />}
                <FormError message={errorMsg} />
                <form onSubmit={handleAdd} className="flex gap-2">
                    <input type="text" placeholder="New category" aria-label="New category name" value={newName} onChange={(e) => setNewName(e.target.value)} className={`${inputCls} py-2.5!`} />
                    <button type="submit" className="bg-emerald-500/15 hover:bg-emerald-500/25 px-5 border border-emerald-500/30 rounded-xl font-bold text-emerald-400 text-sm transition-all cursor-pointer">Add</button>
                </form>
                {categories.map((c) => (
                    <CategoryRow
                        key={`${c.id}:${c.name}`}
                        category={c}
                        onRename={(name) => save((list) => list.map((x) => (x.id === c.id ? { ...x, name } : x)))}
                        onDelete={() => handleDelete(c)}
                    />
                ))}
            </div>
        </Modal>
    );
}
