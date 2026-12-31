import { useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowDown } from 'lucide-react';
import type { Account } from '../types';
import { toDateInput } from '../lib/dates';
import { AccountOptions } from './AccountOptions';
import { Field, FormError, Modal, inputCls, primaryButtonCls, secondaryButtonCls } from './Modal';

export type TransferValues = { fromId: number; toId: number; amount: number; note: string; day?: string };

interface TransferModalProps {
    /** The transfer being edited, or null for a new one. `date` null means it has no known date. */
    editing: { fromId: number; toId: number; amount: number; note: string; date: number | null } | null;
    /** The other side is in a deleted tab: explain instead of offering a form. */
    locked?: boolean;
    accounts: Account[];
    people: Account[];
    onSave: (values: TransferValues) => Promise<void>;
    onClose: () => void;
}

export function TransferModal({ editing, locked, accounts, people, onSave, onClose }: TransferModalProps) {
    const everyone = [...accounts, ...people];
    const originalDay = editing ? (editing.date == null ? '' : toDateInput(editing.date)) : toDateInput(Date.now());
    const [fromId, setFromId] = useState(String(editing?.fromId ?? everyone[0]?.id ?? ''));
    const [toId, setToId] = useState(String(editing?.toId ?? everyone[1]?.id ?? ''));
    const [amount, setAmount] = useState(editing ? String(editing.amount) : '');
    const [note, setNote] = useState(editing && editing.note !== 'Transfer' ? editing.note : '');
    const [day, setDay] = useState(originalDay);
    const [isSaving, setIsSaving] = useState(false);
    const [errorMsg, setErrorMsg] = useState('');

    const title = editing || locked ? 'Edit transfer' : 'Transfer money';
    if (locked) {
        return (
            <Modal title={title} onClose={onClose}>
                <p className="text-neutral-400 text-sm leading-relaxed">
                    The other side of this transfer is in a deleted tab, so it can be deleted but not changed.
                </p>
                <div className="flex mt-5"><button type="button" onClick={onClose} className={secondaryButtonCls}>Close</button></div>
            </Modal>
        );
    }

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault();
        if (originalDay && !day) return setErrorMsg('Enter a valid date');
        try {
            setIsSaving(true);
            setErrorMsg('');
            await onSave({
                fromId: Number(fromId), toId: Number(toId), amount: parseFloat(amount), note,
                ...((!editing || day !== originalDay) && { day }),
            });
            onClose();
        } catch (err: any) {
            setErrorMsg(err?.message || 'Could not save the transfer.');
            setIsSaving(false);
        }
    };

    return (
        <Modal title={title} onClose={onClose}>
            <form onSubmit={handleSubmit} noValidate className="space-y-4">
                <FormError message={errorMsg} />
                <Field label="Amount">
                    <input type="number" inputMode="decimal" step="any" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputCls} />
                </Field>
                <div>
                    <Field label="From">
                        <select value={fromId} onChange={(e) => setFromId(e.target.value)} className={inputCls}>
                            <AccountOptions accounts={accounts} people={people} />
                        </select>
                    </Field>
                    <ArrowDown className="mx-auto mt-3 -mb-3 w-4 h-4 text-neutral-600" />
                    <Field label="To">
                        <select value={toId} onChange={(e) => setToId(e.target.value)} className={inputCls}>
                            <AccountOptions accounts={accounts} people={people} />
                        </select>
                    </Field>
                </div>
                <div className="gap-4 grid grid-cols-1 sm:grid-cols-2">
                    <Field label="Note (optional)">
                        <input type="text" value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} />
                    </Field>
                    <Field label={originalDay ? 'Date' : 'Date (unknown)'}>
                        <input type="date" max={toDateInput(Date.now())} value={day} onChange={(e) => setDay(e.target.value)} className={inputCls} />
                    </Field>
                </div>
                <div className="flex gap-3 pt-2">
                    <button type="button" onClick={onClose} className={secondaryButtonCls}>Cancel</button>
                    <button type="submit" disabled={isSaving} className={primaryButtonCls}>Save</button>
                </div>
            </form>
        </Modal>
    );
}
