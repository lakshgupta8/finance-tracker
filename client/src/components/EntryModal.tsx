import { useState } from 'react';
import type { FormEvent } from 'react';
import type { Account, Transaction } from '../types';
import { toDateInput } from '../lib/dates';
import { AccountOptions } from './AccountOptions';
import { Field, FormError, Modal, inputCls, primaryButtonCls, secondaryButtonCls } from './Modal';

export type EntryPatch = { title?: string; amount?: number; day?: string; accountId?: number };

interface EntryModalProps {
    entry: Transaction;
    accounts: Account[];
    people: Account[];
    onSave: (patch: EntryPatch) => Promise<void>;
    onClose: () => void;
}

export function EntryModal({ entry, accounts, people, onSave, onClose }: EntryModalProps) {
    const originalDay = entry.date == null ? '' : toDateInput(entry.date);
    const [isIn, setIsIn] = useState(entry.amount >= 0);
    const [amount, setAmount] = useState(String(Math.abs(entry.amount)));
    const [note, setNote] = useState(entry.title);
    const [accountId, setAccountId] = useState(entry.account_id == null ? '' : String(entry.account_id));
    const [day, setDay] = useState(originalDay);
    const [isSaving, setIsSaving] = useState(false);
    const [errorMsg, setErrorMsg] = useState('');

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault();
        const parsed = parseFloat(amount);
        if (!(parsed > 0)) return setErrorMsg('Enter an amount greater than zero');
        if (originalDay && !day) return setErrorMsg('Enter a valid date');
        try {
            setIsSaving(true);
            setErrorMsg('');
            await onSave({
                amount: isIn ? parsed : -parsed,
                ...(note !== entry.title && { title: note }),
                ...(day !== originalDay && { day }),
                ...(accountId && { accountId: Number(accountId) }),
            });
            onClose();
        } catch (err: any) {
            setErrorMsg(err?.message || 'Could not save the entry.');
            setIsSaving(false);
        }
    };

    const direction = (value: boolean, text: string, on: string) => (
        <button
            type="button"
            aria-pressed={isIn === value}
            onClick={() => setIsIn(value)}
            className={`flex-1 py-2.5 border rounded-xl font-bold text-sm transition-all cursor-pointer ${isIn === value ? on : 'bg-neutral-900 border-neutral-800 text-neutral-500'}`}
        >
            {text}
        </button>
    );

    return (
        <Modal title="Edit entry" onClose={onClose}>
            <form onSubmit={handleSubmit} noValidate className="space-y-4">
                <FormError message={errorMsg} />
                <div className="flex gap-3">
                    {direction(true, 'Money in', 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400')}
                    {direction(false, 'Money out', 'bg-rose-500/15 border-rose-500/40 text-rose-400')}
                </div>
                <Field label="Amount">
                    <input type="number" inputMode="decimal" step="any" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputCls} />
                </Field>
                <Field label="Note">
                    <input type="text" value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} />
                </Field>
                <div className="gap-4 grid grid-cols-1 sm:grid-cols-2">
                    <Field label="Tab or person">
                        <select value={accountId} onChange={(e) => setAccountId(e.target.value)} className={inputCls}>
                            {entry.account_id == null && <option value="">{entry.category}</option>}
                            <AccountOptions accounts={accounts} people={people} />
                        </select>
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
