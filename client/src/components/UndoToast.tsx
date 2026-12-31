import { useEffect } from 'react';

interface UndoToastProps {
    message: string;
    onUndo?: () => void;
    onExpire: () => void;
}

/** Shown for 6 seconds. Give it a new `key` for each message so the time starts over. */
export function UndoToast({ message, onUndo, onExpire }: UndoToastProps) {
    useEffect(() => {
        const timer = setTimeout(onExpire, 6000);
        return () => clearTimeout(timer);
        // The time runs from when the message appears, not from each re-render.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    return (
        <div
            role="status"
            data-testid="toast"
            className="bottom-4 sm:bottom-6 left-1/2 z-[65] fixed flex items-center gap-4 bg-neutral-900 shadow-2xl shadow-black py-2 pr-2 pl-4 border border-neutral-700 rounded-2xl w-max max-w-[calc(100%-2rem)] -translate-x-1/2 animate-fade-in"
        >
            <span className="min-w-0 text-neutral-200 text-sm truncate">{message}</span>
            {onUndo && (
                <button
                    type="button"
                    onClick={onUndo}
                    className="bg-emerald-500/15 hover:bg-emerald-500/25 px-4 py-2.5 rounded-xl font-bold text-emerald-400 text-sm transition-all cursor-pointer shrink-0"
                >
                    Undo
                </button>
            )}
        </div>
    );
}
