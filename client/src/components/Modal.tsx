import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { X } from 'lucide-react';

export const inputCls = 'bg-neutral-900 px-4 py-3 border border-neutral-800/80 focus:border-emerald-500/80 focus:ring-2 focus:ring-emerald-500/20 rounded-xl focus:outline-none w-full min-w-0 text-neutral-200 text-base sm:text-sm transition-all placeholder-neutral-600 [color-scheme:dark]';
export const secondaryButtonCls = 'flex-1 bg-neutral-900 hover:bg-neutral-800 disabled:opacity-50 border border-neutral-800 hover:border-neutral-700 text-neutral-300 font-bold text-sm py-3 px-4 rounded-xl transition-all disabled:pointer-events-none cursor-pointer';
export const primaryButtonCls = 'flex-1 bg-linear-to-r from-emerald-500 to-emerald-600 hover:from-emerald-400 hover:to-emerald-500 text-neutral-950 font-bold text-sm py-3 px-4 rounded-xl transition-all disabled:opacity-50 disabled:pointer-events-none cursor-pointer shadow-lg shadow-emerald-500/20';

export function Field({ label, children }: { label: string; children: ReactNode }) {
    return (
        <label className="block">
            <span className="block mb-2 font-medium text-[11px] text-neutral-500 uppercase tracking-wider">{label}</span>
            {children}
        </label>
    );
}

export function FormError({ message }: { message: string }) {
    if (!message) return null;
    return <div role="alert" className="bg-rose-500/10 p-3 border border-rose-500/15 rounded-xl text-rose-400 text-xs wrap-break-word">{message}</div>;
}

interface ModalProps {
    title: string;
    onClose: () => void;
    children: ReactNode;
}

export function Modal({ title, onClose, children }: ModalProps) {
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            // A question on top of this dialog takes the key for itself.
            if (e.key === 'Escape' && !document.querySelector('[role=alertdialog]')) onClose();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [onClose]);

    return (
        <>
            <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs animate-fade-in" onClick={onClose} />
            <div
                role="dialog"
                aria-modal="true"
                aria-label={title}
                className="fixed top-1/2 left-1/2 z-50 -translate-x-1/2 -translate-y-1/2 w-[calc(100%-2rem)] max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto [color-scheme:dark] p-5 sm:p-6 bg-neutral-950 border border-neutral-800/80 rounded-3xl shadow-2xl animate-scale-up"
            >
                <div className="flex justify-between items-center gap-3 mb-5">
                    <h3 className="min-w-0 font-bold text-neutral-200 text-lg truncate">{title}</h3>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label={`Close ${title}`}
                        className="hover:bg-neutral-900 p-2.5 rounded-xl text-neutral-400 hover:text-white transition-colors cursor-pointer shrink-0"
                    >
                        <X className="w-5 h-5" />
                    </button>
                </div>
                {children}
            </div>
        </>
    );
}
