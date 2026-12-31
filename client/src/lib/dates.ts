/* =============================================================================
 * ENTRY DATES
 * An entry's date is its `created_at` (epoch ms). Entries that came from the
 * oldest app versions have a small number there instead, and their real date, if
 * they have one, is the text in `date_added`.
 * ============================================================================= */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FIRST_REAL_TIMESTAMP = Date.UTC(2000, 0, 1);

/** Mirrors the old backend's Python strftime('%d %b %Y, %I:%M %p'). */
export function formatNow(date = new Date()): string {
    const dd = String(date.getDate()).padStart(2, '0');
    const hh = String(date.getHours() % 12 || 12).padStart(2, '0');
    const mm = String(date.getMinutes()).padStart(2, '0');
    return `${dd} ${MONTHS[date.getMonth()]} ${date.getFullYear()}, ${hh}:${mm} ${date.getHours() >= 12 ? 'PM' : 'AM'}`;
}

/** The local day as 'YYYY-MM-DD', the format of <input type="date">. */
export function toDateInput(ms: number): string {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * When an entry for the given day ('YYYY-MM-DD', default today) happened.
 * An earlier day keeps the current time of day, so entries added together stay in order.
 */
export function entryTimestamp(day: string | undefined, now = Date.now()): number {
    const today = toDateInput(now);
    if (day === undefined || day === today) return now;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
    if (!m || day < '2000-01-02') throw new Error('Enter a valid date');
    const t = new Date(now);
    const ms = new Date(+m[1], +m[2] - 1, +m[3], t.getHours(), t.getMinutes(), t.getSeconds(), t.getMilliseconds()).getTime();
    if (toDateInput(ms) !== day) throw new Error('Enter a valid date');
    if (day > today) throw new Error("Date can't be in the future");
    return ms;
}

/** When an entry happened (epoch ms), or null if nobody recorded it. */
export function entryDate(row: { created_at: number; date_added: string }): number | null {
    if (row.created_at >= FIRST_REAL_TIMESTAMP) return row.created_at;
    const m = /^(\d{1,2}) ([A-Z][a-z]{2}) (\d{4}), (\d{1,2}):(\d{2}) (AM|PM)$/.exec(row.date_added.trim());
    const month = m ? MONTHS.indexOf(m[2]) : -1;
    if (!m || month < 0) return null;
    return new Date(+m[3], month, +m[1], (+m[4] % 12) + (m[6] === 'PM' ? 12 : 0), +m[5]).getTime();
}
