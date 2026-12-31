/** 1234.5 -> '₹1,234.50', -20 -> '-₹20.00' */
export function money(n: number): string {
    return `${n < 0 ? '-' : ''}₹${Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
