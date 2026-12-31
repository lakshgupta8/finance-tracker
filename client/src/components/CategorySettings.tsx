import { useState } from 'react';
import type { FormEvent } from 'react';
import { Trash2 } from 'lucide-react';
import type { Category } from '../lib/categories';
import type { ConfirmOptions } from './ConfirmDialog';
import { FormError, Modal, inputCls } from './Modal';

interface CategorySettingsProps {
    categories: Category[];
    onSave: (list: Category[]) => Promise<void>;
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

export function CategorySettings({ categories, onSave, askConfirm, onClose }: CategorySettingsProps) {
    const [newName, setNewName] = useState('');
    const [errorMsg, setErrorMsg] = useState('');

    const save = async (list: Category[]): Promise<boolean> => {
        try {
            await onSave(list);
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
        if (await save([...categories, { id, name: newName }])) setNewName('');
    };

    const handleDelete = async (category: Category) => {
        if (await askConfirm({
            title: 'Delete category',
            message: `Delete "${category.name}"? Its entries become uncategorized. No money changes.`,
            confirmLabel: 'Delete',
        })) await save(categories.filter((c) => c.id !== category.id));
    };

    return (
        <Modal title="Categories" onClose={onClose}>
            <div className="space-y-3">
                <FormError message={errorMsg} />
                <form onSubmit={handleAdd} className="flex gap-2">
                    <input type="text" placeholder="New category" aria-label="New category name" value={newName} onChange={(e) => setNewName(e.target.value)} className={`${inputCls} py-2.5!`} />
                    <button type="submit" className="bg-emerald-500/15 hover:bg-emerald-500/25 px-5 border border-emerald-500/30 rounded-xl font-bold text-emerald-400 text-sm transition-all cursor-pointer">Add</button>
                </form>
                {categories.map((c) => (
                    <CategoryRow
                        key={`${c.id}:${c.name}`}
                        category={c}
                        onRename={(name) => save(categories.map((x) => (x.id === c.id ? { ...x, name } : x)))}
                        onDelete={() => handleDelete(c)}
                    />
                ))}
            </div>
        </Modal>
    );
}
