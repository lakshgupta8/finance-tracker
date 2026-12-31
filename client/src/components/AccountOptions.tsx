import type { Account } from '../types';

/** The <option>s of a picker that offers tabs and, when there are any, people. */
export function AccountOptions({ accounts, people }: { accounts: Account[]; people: Account[] }) {
    const options = (list: Account[]) => list.map((a) => <option key={a.id} value={a.id}>{a.name}</option>);
    if (people.length === 0) return <>{options(accounts)}</>;
    return (
        <>
            <optgroup label="Tabs">{options(accounts)}</optgroup>
            <optgroup label="People">{options(people)}</optgroup>
        </>
    );
}
