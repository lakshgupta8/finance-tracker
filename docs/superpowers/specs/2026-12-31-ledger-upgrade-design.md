# Ledger upgrade: design

Status: direction and model agreed in chat on 2026-12-31. Items marked **(call)** were settled while writing this up.

## Why

Money Tabs answers "how much do I have, and where?". It should also answer "where does it go?" and "who owes me?",
and mistakes should be fixable without deleting and retyping.

## Goals

1. Transfer between tabs in one step
2. Edit an entry
3. Spending categories, filled in by Claude Haiku 5.5
4. Monthly summary
5. Backdated entries
6. Undo a delete
7. CSV export
8. People: who owes whom

**Non-goals:** budgets, recurring entries, CSV import, multiple currencies, a server.

**It has failed if** any existing balance changes, a transfer counts as income or spending, Claude overrides a category
the user picked, or the app needs a connection for anything except categorizing and syncing.

## Constraints

- One React client runs in Electron (`file://`) and Capacitor Android (`https://localhost`). There is no server.
- Works offline. Sync is row by row: the latest `updated_at` wins, and deletions always win.
- Existing v1 and v2 databases upgrade in place. Database changes only add columns.
- No native `alert`/`confirm`/`prompt`: they break typing in Electron.

## Approaches considered

| Decision | Chosen | Rejected |
|---|---|---|
| Where Claude's answers live | Synced rules, "this note -> this category", in the existing `settings` table | Writing to each entry: a background write could overwrite an edit made offline on another device |
| People | An account with `kind = 'person'`, so transfers, editing, sync and undo work unchanged | Separate debt tables: a second copy of all that logic |
| Transfers | Two ordinary entries sharing a `transfer_id`, so balances stay a plain sum | One row with from/to: every balance query changes |
| Undo | Delete at once; undo adds a copy under a new id | Delaying the delete: lost if the app closes. Un-deleting: sync makes deletions win |
| Storing the API key and database token | Encrypted by the operating system, per device | localStorage or IndexedDB: plain text on disk. Database: readable by anyone with the database token. Build: readable by anyone with the installer |
| Calling Claude | Directly from the app with the user's key (checked: the API accepts both app origins) | A proxy server: something to host |

## Behaviour

### Entries
- `kind`: `normal`, `transfer` or `opening`. Entries titled `Initial setup balance` or `Balance carried over` count as
  `opening`. Only `normal` entries count as income or spending.
- **Editing** covers amount, note, date, tab and category. Editing or deleting one side of a transfer changes both.
- A transfer whose other side is in a deleted tab can be deleted but not edited. **(call)**
- **Dates:** an entry dated today gets the current time. An earlier date keeps the current time of day, so entries added
  together stay in order. Future dates are refused. **(call)**
- Old `not timed` entries are **Undated** until the user gives them a date. They sort last.
- **Undo** shows for 6 seconds and replaces the confirmation for deleting an entry. Deleting a tab or person, and
  disconnecting, still ask first.

### People
- Shown in their own section, outside the combined total. Positive means they owe you; negative means you owe them.
- **Gave money** is a transfer from a tab to the person. **Got money** is the reverse. Both cover lending and repaying.
- **They paid for me** adds a negative entry on the person. It counts as spending and can have a category.
- A person can start with a balance in either direction (an `opening` entry).

### Categories
- Starter list: Food, Groceries, Transport, Rent, Bills, Shopping, Health, Entertainment, Travel, Education, Salary,
  Gifts, Other. The user can add, rename and delete. Entries refer to ids, so renaming is free.
- An entry's category is the user's pick for that entry, else the rule for its note and direction, else Uncategorized.
- Notes match after Unicode normalization, trimming, lowercasing and collapsing spaces. Money in and out have separate rules.
- Picking a category also saves it as the rule for that note, so the same correction is not needed twice. **(call)**
  This changes other entries with that note unless they have their own pick.
- Claude never replaces a rule the user made, not even after its category is deleted.
- Each category is saved separately, so category edits made on two offline devices are merged.
- Changing an entry's note keeps the category it showed.

### Claude
- Model `claude-haiku-5-5`, effort `low`, structured output, up to 40 notes per request.
- Sends only the note, money in or out, and the category names. Never amounts, balances, tab names, people or dates.
  The settings screen says so. Notes are free text, so a name typed into a note is sent.
- Never sends transfers, opening entries, or the default notes `Added funds` and `Spent funds`.
- Claude may answer "unsure". That is remembered so it is not asked again.
- With a key saved, entries created after that moment are categorized automatically. Older ones wait for a
  **Categorize old entries** button that first shows how many notes will be sent.
- The user types the key into the app on each device. It is never in the repository, the build, the database, a log or
  an export, and it is removed on Disconnect. **(call)**
- On disk the key is always encrypted by the operating system: Electron `safeStorage` (Windows DPAPI) on the desktop,
  an Android Keystore key (AES-GCM) on the phone. If encryption is unavailable the app refuses to save the key. It
  never falls back to plain text.
- A stored key that cannot be decrypted (restored backup, new Windows account) counts as no key, and the app asks for it
  again.
- Limit: this protects copied files, backups and other users of the PC. It cannot stop malware already running as the
  user, so the key should have a low spend limit in the Anthropic Console.
- Failures never block adding an entry. Offline is silent and retried on reconnect. A rejected key shows a message and
  pauses until the key changes.

### Database token
- The database URL and token move from plain localStorage into the same encrypted storage. On the first start after the
  update the app encrypts them, reads them back, and only then deletes the plain copy. The user re-enters nothing.
- If encryption is unavailable, an existing plain copy is left alone so the user is not locked out, and a newly entered
  token is used for that session only, with a message saying so. **(call)**
- Deleting the plain copy does not wipe old bytes from disk or old phone backups, so the release notes recommend
  replacing the token once after updating.
- Android automatic backup is turned off: the data is already in the cloud database, and backups would copy app files
  to the user's Google account. **(call)**

### Monthly summary
- For a chosen month: in, out, net, change from the previous month, and spending by category, largest first.
- The current month is labelled "so far", because the previous month it is compared with is complete. **(call)**
- Shows how many entries are undated and left out.

### Export
- Every live entry, oldest first: Date, Type, Account, Note, Category, Amount.
- UTF-8 with BOM so Excel shows ₹ and other scripts correctly. Notes that start like a formula are neutralized.
- Windows saves a file. Android opens the share sheet.

## Rollout

Ships as 1.3.0; update both devices together. Version 1.2.0 keeps syncing safely, but shows people as ordinary tabs and
counts them in the total. After updating, each device downloads everything once, so values an older version ignored are not missed.

## Left to the builder

Component structure and styling, matching the existing dark theme and touch sizes.
