import { useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowDownLeft, ArrowUpRight, Pencil, Receipt, Trash2, UserPlus, Users } from 'lucide-react';
import type { Account } from '../types';
import { toDateInput } from '../lib/dates';
import { money } from '../utils/money';
import { FormError, inputCls, primaryButtonCls, secondaryButtonCls } from './Modal';

export type PersonAction = 'gave' | 'got' | 'paid';
export type PersonMove = { action: PersonAction; amount: number; note: string; day: string; tabId: number | null };

interface PeopleSectionProps {
    people: Account[];
    accounts: Account[];
    onAdd: (name: string, balance: number) => Promise<void>;
    onMove: (person: Account, move: PersonMove) => Promise<void>;
    onRename: (person: Account) => void;
    onDelete: (person: Account) => void;
}

const HINTS: Record<PersonAction, string> = {
    gave: 'You lent money, or paid back what you owed.',
    got: 'They paid you back, or lent you money.',
    paid: 'They bought something for you. It counts as your spending, and you owe them.',
};

export function owesText(balance: number): string {
    if (balance > 0) return `Owes you ${money(balance)}`;
    if (balance < 0) return `You owe ${money(-balance)}`;
    return 'Settled';
}

function PersonCard({ person, accounts, onMove, onRename, onDelete }: { person: Account } & Pick<PeopleSectionProps, 'accounts' | 'onMove' | 'onRename' | 'onDelete'>) {
    const [action, setAction] = useState<PersonAction | null>(null);
    const [amount, setAmount] = useState('');
    const [note, setNote] = useState('');
    const [tabId, setTabId] = useState('');
    const [day, setDay] = useState('');
    const [isSaving, setIsSaving] = useState(false);
    const [errorMsg, setErrorMsg] = useState('');
    const { name, balance } = person;

    const open = (next: PersonAction) => {
        setErrorMsg('');
        setAction(action === next ? null : next);
        setDay(toDateInput(Date.now()));
        if (!accounts.some((a) => String(a.id) === tabId)) setTabId(String(accounts[0]?.id ?? ''));
    };

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault();
        if (!action) return;
        const parsed = parseFloat(amount);
        if (!(parsed > 0)) return setErrorMsg('Enter an amount greater than zero');
        if (action !== 'paid' && !tabId) return setErrorMsg('Add a tab first, so the money has somewhere to come from or go to.');
        try {
            setIsSaving(true);
            setErrorMsg('');
            await onMove(person, { action, amount: parsed, note, day, tabId: action === 'paid' ? null : Number(tabId) });
            setAmount('');
            setNote('');
            setAction(null);
        } catch (err: any) {
            setErrorMsg(err?.message || 'Could not save.');
        } finally {
            setIsSaving(false);
        }
    };

    const actionButton = (value: PersonAction, text: string, ariaLabel: string, Icon: typeof Receipt) => (
        <button
            type="button"
            onClick={() => open(value)}
            aria-label={ariaLabel}
            aria-expanded={action === value}
            className={`flex flex-col sm:flex-row justify-center items-center gap-1.5 px-2 py-2.5 border rounded-xl font-bold text-xs transition-all cursor-pointer ${action === value ? 'bg-indigo-500/20 border-indigo-500/40 text-indigo-300' : 'bg-neutral-950/60 hover:bg-neutral-900 border-neutral-800/80 text-neutral-300'}`}
        >
            <Icon className="w-4 h-4 shrink-0" />
            <span>{text}</span>
        </button>
    );

    return (
        <div data-testid={`person-${name}`} className="bg-neutral-900/40 p-4 sm:p-5 border border-white/4 rounded-3xl">
            <div className="flex justify-between items-start gap-2 mb-4">
                <div className="min-w-0">
                    <h3 className="font-bold text-neutral-200 text-lg truncate">{name}</h3>
                    <p className={`font-bold text-sm ${balance > 0 ? 'text-emerald-400' : balance < 0 ? 'text-rose-400' : 'text-neutral-500'}`}>{owesText(balance)}</p>
                </div>
                <div className="flex gap-1 shrink-0">
                    <button type="button" onClick={() => onRename(person)} aria-label={`Edit ${name}`} className="hover:bg-emerald-500/10 p-2.5 sm:p-2 rounded-xl text-neutral-500 hover:text-emerald-400 transition-all cursor-pointer">
                        <Pencil className="w-4 h-4" />
                    </button>
                    <button type="button" onClick={() => onDelete(person)} aria-label={`Delete ${name}`} className="hover:bg-rose-500/10 p-2.5 sm:p-2 rounded-xl text-neutral-500 hover:text-rose-400 transition-all cursor-pointer">
                        <Trash2 className="w-4 h-4" />
                    </button>
                </div>
            </div>

            <div className="gap-2 grid grid-cols-3">
                {actionButton('gave', 'Gave money', `Gave money to ${name}`, ArrowUpRight)}
                {actionButton('got', 'Got money', `Got money from ${name}`, ArrowDownLeft)}
                {actionButton('paid', 'They paid for me', `${name} paid for me`, Receipt)}
            </div>

            {action && (
                <form onSubmit={handleSubmit} noValidate className="space-y-3 mt-4">
                    <p className="text-neutral-500 text-xs leading-relaxed">{HINTS[action]}</p>
                    <FormError message={errorMsg} />
                    <div className="gap-3 grid grid-cols-1 sm:grid-cols-2">
                        <input type="number" inputMode="decimal" step="any" placeholder="Amount" aria-label={`Amount for ${name}`} value={amount} onChange={(e) => setAmount(e.target.value)} className={inputCls} />
                        <input type="text" placeholder={action === 'paid' ? 'What for?' : 'Note (optional)'} aria-label={`Note for ${name}`} value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} />
                        {action !== 'paid' && (
                            <select aria-label={`Tab for ${name}`} value={tabId} onChange={(e) => setTabId(e.target.value)} className={inputCls}>
                                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                            </select>
                        )}
                        <input type="date" aria-label={`Date for ${name}`} max={toDateInput(Date.now())} value={day} onChange={(e) => setDay(e.target.value)} className={inputCls} />
                    </div>
                    <div className="flex gap-3">
                        <button type="button" onClick={() => setAction(null)} className={secondaryButtonCls}>Cancel</button>
                        <button type="submit" disabled={isSaving} aria-label={`Save for ${name}`} className={primaryButtonCls}>Save</button>
                    </div>
                </form>
            )}
        </div>
    );
}

export function PeopleSection({ people, accounts, onAdd, onMove, onRename, onDelete }: PeopleSectionProps) {
    const [name, setName] = useState('');
    const [amount, setAmount] = useState('');
    const [theyOwe, setTheyOwe] = useState(true);
    const [isSaving, setIsSaving] = useState(false);
    const [errorMsg, setErrorMsg] = useState('');

    const handleAdd = async (e: FormEvent) => {
        e.preventDefault();
        const start = amount.trim() ? parseFloat(amount) : 0;
        if (!name.trim()) return setErrorMsg("Enter the person's name.");
        if (!(start >= 0)) return setErrorMsg('The amount must be zero or more.');
        try {
            setIsSaving(true);
            setErrorMsg('');
            await onAdd(name.trim(), theyOwe ? start : -start);
            setName('');
            setAmount('');
        } catch (err: any) {
            setErrorMsg(err?.message || 'Could not add the person.');
        } finally {
            setIsSaving(false);
        }
    };

    return (
        <section aria-label="People" className="space-y-4">
            <div>
                <h2 className="flex items-center gap-3 font-bold text-neutral-200 text-lg">
                    <Users className="w-5 h-5 text-indigo-400" />
                    People
                </h2>
                <p className="mt-1 text-neutral-500 text-xs">Who owes you, and who you owe. Not counted in the combined total.</p>
            </div>

            {people.length > 0 && (
                <div className="items-start gap-4 grid grid-cols-1 md:grid-cols-2">
                    {people.map((p) => <PersonCard key={p.id} person={p} accounts={accounts} onMove={onMove} onRename={onRename} onDelete={onDelete} />)}
                </div>
            )}

            <form onSubmit={handleAdd} noValidate className="space-y-3 bg-neutral-900/30 p-4 sm:p-5 border border-white/3 rounded-3xl">
                <FormError message={errorMsg} />
                <div className="gap-3 grid grid-cols-1 sm:grid-cols-[1fr_1fr_1fr_auto]">
                    <input type="text" placeholder="Person's name" aria-label="New person name" value={name} onChange={(e) => setName(e.target.value)} className={inputCls} />
                    <input type="number" inputMode="decimal" step="any" placeholder="Already owed (optional)" aria-label="Amount already owed" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputCls} />
                    <select aria-label="Who owes" value={theyOwe ? 'they' : 'me'} onChange={(e) => setTheyOwe(e.target.value === 'they')} className={inputCls}>
                        <option value="they">They owe me</option>
                        <option value="me">I owe them</option>
                    </select>
                    <button type="submit" disabled={isSaving} className="flex justify-center items-center gap-2 bg-indigo-500/15 hover:bg-indigo-500/25 disabled:opacity-50 px-4 py-3 border border-indigo-500/30 rounded-xl font-bold text-indigo-300 text-sm transition-all cursor-pointer whitespace-nowrap">
                        <UserPlus className="w-4 h-4" />
                        Add person
                    </button>
                </div>
            </form>
        </section>
    );
}
