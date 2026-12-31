import { useEffect } from 'react';

export interface ConfirmOptions {
    title: string;
    message: string;
    confirmLabel: string;
}

interface ConfirmDialogProps extends ConfirmOptions {
    onAnswer: (confirmed: boolean) => void;
}

/**
 * In-app replacement for window.confirm(). Do not use the native one: on Windows,
 * Electron leaves the page without keyboard focus after a native dialog closes,
 * so no input accepts typing until the window is refocused or restarted.
 */
export function ConfirmDialog({ title, message, confirmLabel, onAnswer }: ConfirmDialogProps) {
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onAnswer(false);
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [onAnswer]);

    return (
        <>
            <div
                className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-xs animate-fade-in"
                onClick={() => onAnswer(false)}
            />
            <div
                role="alertdialog"
                aria-modal="true"
                aria-labelledby="confirm-title"
                aria-describedby="confirm-message"
                className="fixed top-1/2 left-1/2 z-[70] -translate-x-1/2 -translate-y-1/2 w-[calc(100%-2rem)] max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto p-5 sm:p-6 bg-neutral-950 border border-neutral-800/80 rounded-3xl shadow-2xl animate-scale-up"
            >
                <h3 id="confirm-title" className="font-bold text-neutral-200 text-lg">{title}</h3>
                <p id="confirm-message" className="mt-3 text-neutral-400 text-sm leading-relaxed whitespace-pre-line wrap-break-word">{message}</p>
                <div className="flex gap-3 mt-6">
                    <button
                        type="button"
                        autoFocus
                        onClick={() => onAnswer(false)}
                        className="flex-1 bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 hover:border-neutral-700 text-neutral-300 font-bold text-sm py-3 rounded-xl transition-all cursor-pointer"
                    >
                        Cancel
                    </button>
                    <button
                        type="button"
                        onClick={() => onAnswer(true)}
                        className="flex-1 bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 font-bold text-sm py-3 rounded-xl transition-all cursor-pointer"
                    >
                        {confirmLabel}
                    </button>
                </div>
            </div>
        </>
    );
}
