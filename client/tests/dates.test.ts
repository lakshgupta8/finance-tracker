import { test } from 'node:test';
import assert from 'node:assert/strict';
import { entryDate, entryTimestamp, toDateInput } from '../src/lib/dates.ts';

const NOW = new Date(2026, 11, 31, 14, 30, 15, 250).getTime();
const local = (...a: [number, number, number, number?, number?, number?, number?]) => new Date(...a).getTime();

test('an entry dated today, or not dated, gets the current time', () => {
    assert.equal(entryTimestamp(undefined, NOW), NOW);
    assert.equal(entryTimestamp('2026-12-31', NOW), NOW);
});

test('an earlier day keeps the current time of day', () => {
    assert.equal(entryTimestamp('2026-12-30', NOW), local(2026, 11, 30, 14, 30, 15, 250));
    assert.equal(entryTimestamp('2024-02-29', NOW), local(2024, 1, 29, 14, 30, 15, 250));
});

test('future and impossible dates are refused', () => {
    assert.throws(() => entryTimestamp('2027-01-01', NOW), /Date can't be in the future/);
    for (const bad of ['2026-02-31', '2026-13-01', '31/12/2026', '', '0001-01-01']) {
        assert.throws(() => entryTimestamp(bad, NOW), /Enter a valid date/, bad);
    }
});

test('toDateInput gives the local day', () => {
    assert.equal(toDateInput(local(2026, 0, 5, 0, 1)), '2026-01-05');
    assert.equal(toDateInput(local(2026, 0, 5, 23, 59)), '2026-01-05');
});

test('entryDate reads real timestamps, old date texts and undated entries', () => {
    assert.equal(entryDate({ created_at: NOW, date_added: 'not timed' }), NOW);
    assert.equal(entryDate({ created_at: 42, date_added: '05 Jan 2025, 03:04 PM' }), local(2025, 0, 5, 15, 4));
    assert.equal(entryDate({ created_at: 42, date_added: '05 Jan 2025, 12:00 AM' }), local(2025, 0, 5, 0, 0));
    assert.equal(entryDate({ created_at: 42, date_added: '05 Jan 2025, 12:09 PM' }), local(2025, 0, 5, 12, 9));
    assert.equal(entryDate({ created_at: 42, date_added: 'not timed' }), null);
    assert.equal(entryDate({ created_at: 0, date_added: 'nonsense' }), null);
});
