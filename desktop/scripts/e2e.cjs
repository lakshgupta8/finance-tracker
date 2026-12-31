// Click-through test of the built app (client/dist). Run with:  npm run e2e
//
// It can never touch real data: it uses a throwaway profile folder, points the
// app at a dead address, and cancels every request that leaves the machine.

const { app, BrowserWindow, ipcMain, safeStorage, session } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { registerSecrets } = require('../secrets.cjs');
const { registerFiles } = require('../files.cjs');

const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'money-tabs-e2e-'));
const SHOTS = process.env.E2E_SHOTS; // optional folder for screenshots
const INDEX = path.join(__dirname, '..', '..', 'client', 'dist', 'index.html');
const EXPORTS = path.join(PROFILE, 'exports');
fs.mkdirSync(EXPORTS);
const DB_URL = 'http://127.0.0.1:9';

app.commandLine.appendSwitch('no-sandbox');
// Another window in front must not pause the page's animations
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.setPath('userData', PROFILE);
const watchdog = setTimeout(() => finish(new Error('Timed out after 60 s')), 60_000);

let win;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const js = (code) => win.webContents.executeJavaScript(code, true);
const S = JSON.stringify;

function finish(err) {
    clearTimeout(watchdog);
    if (err) console.error(`FAILED: ${err.message}`);
    else console.log('All checks passed.');
    app.exit(err ? 1 : 0);
}
process.on('exit', () => { try { fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 3 }); } catch { /* locked: the OS cleans temp */ } });

/** Waits until an expression in the page is true. */
async function check(label, expr) {
    if (await js(`document.title === 'NATIVE DIALOG'`)) throw new Error('The app opened a native dialog, which breaks typing on Windows');
    for (let i = 0; i < 40; i++) {
        if (await js(`(() => { try { return !!(${expr}); } catch { return false; } })()`)) { console.log(`  ok  ${label}`); return; }
        await wait(75);
    }
    if (SHOTS) await shot('failure');
    throw new Error(`${label}\n  expected: ${expr}\n  fields: ${await js(`[...document.querySelectorAll('[role=dialog] input, [role=dialog] select')].map((e) => e.ariaLabel + '=' + (e.type === 'password' ? '***' : e.value)).join(' | ')`)}\n  page: ${(await js('document.body.innerText')).slice(0, 1500)}`);
}

async function shot(name) {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    await wait(700);
    win.webContents.invalidate();
    await win.webContents.capturePage(); // the first capture can be an old frame
    await wait(100);
    fs.writeFileSync(path.join(SHOTS, `${name}.png`), (await win.webContents.capturePage()).toPNG());
}

/** Real mouse click on the element an expression returns. Fails if something covers it. */
async function click(expr) {
    await check(`find ${expr}`.slice(0, 90), expr);
    let last = '';
    let arrived = null;
    for (let i = 0; i < 40; i++) {
        const p = await js(`(() => { const e = ${expr}; if (!e) return null; e.scrollIntoView({ block: 'center' });
            const r = e.getBoundingClientRect(); const x = Math.round(r.x + r.width / 2), y = Math.round(r.y + r.height / 2);
            const top = document.elementFromPoint(x, y); return { x, y, ok: !!top && (e.contains(top) || top.contains(e)), disabled: !!e.disabled }; })()`);
        const now = S(p);
        if (p && p.ok && !p.disabled && now === last) {
            const at = { x: p.x, y: p.y };
            await js(`window.arrived = null; window.addEventListener('click', (e) => { window.arrived = (${expr})?.contains(e.target) ? 'hit' : 'miss'; }, { capture: true, once: true })`);
            win.webContents.sendInputEvent({ type: 'mouseMove', ...at });
            win.webContents.sendInputEvent({ type: 'mouseDown', ...at, button: 'left', clickCount: 1 });
            win.webContents.sendInputEvent({ type: 'mouseUp', ...at, button: 'left', clickCount: 1 });
            // Under heavy load the browser can drop a simulated click before the page sees it. Only
            // that is retried: a click the page did receive is never repeated.
            for (let n = 0; n < 30 && !(arrived = await js('window.arrived')); n++) await wait(50);
            if (arrived === 'hit') { await wait(60); return; }
            console.log(`  --  click ${arrived ?? 'lost'}, trying again: ${expr.slice(0, 80)}`);
        }
        last = now;
        await wait(75);
    }
    throw new Error(`Could not click ${expr}: ${last}`);
}

/** Clicks into a field and types with real key events, so lost keyboard focus is caught. */
async function type(expr, text) {
    await click(expr);
    await js(`(${expr}).select?.()`);
    for (const c of text) {
        win.webContents.sendInputEvent({ type: 'keyDown', keyCode: c });
        win.webContents.sendInputEvent({ type: 'char', keyCode: c });
        win.webContents.sendInputEvent({ type: 'keyUp', keyCode: c });
    }
    await check(`typed ${S(text)}`, `(${expr}).value === ${S(text)}`);
}

/** Sets a date or select, whose native pickers cannot be driven with key events. */
async function set(expr, value) {
    await check(`find ${expr}`.slice(0, 90), expr);
    await js(`(() => { const e = ${expr}; const proto = e.tagName === 'SELECT' ? HTMLSelectElement : HTMLInputElement;
        Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(e, ${S(value)});
        e.dispatchEvent(new Event(e.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); })()`);
}
const choose = async (expr, label) => set(expr, await js(`[...(${expr}).options].find((o) => o.textContent.trim() === ${S(label)}).value`));

const label = (text) => `document.querySelector('[aria-label=${S(text)}]')`;
const button = (text) => `[...document.querySelectorAll('button')].filter((b) => b.textContent.trim() === ${S(text)}).pop()`;
const inDialog = (text) => `[...document.querySelectorAll('[role=dialog] button')].filter((b) => b.textContent.trim() === ${S(text)}).pop()`;
const field = (text) => `[...document.querySelectorAll('[role=dialog] label')].find((l) => l.firstChild.textContent.trim() === ${S(text)}).querySelector('input,select')`;
const balance = (name, text) => `document.querySelector('[data-testid=${S(`balance-${name}`)}]').textContent.trim() === ${S(text)}`;
const ledger = (text) => `document.querySelector('[data-testid=ledger]').innerText.includes(${S(text)})`;
const total = (text) => `document.querySelector('[data-testid=total]').textContent.trim() === ${S(text)}`;
const openLedger = async () => { await click(button('Ledger')); await wait(550); };
const closeLedger = async () => { await click(label('Close ledger')); await wait(550); };

async function openApp() {
    win = new BrowserWindow({ width: 1240, height: 860, webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false, preload: path.join(__dirname, '..', 'preload.cjs') } });
    await win.loadFile(INDEX); // the debugger needs a page to attach to
    // The page behaves as focused even while the person at this PC uses another window:
    // without focus, a browser does not report leaving a field, which is what saves a rename.
    win.webContents.debugger.attach();
    await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    // That would hide what a native dialog does to focus on Windows, so opening one is an error in itself.
    await win.webContents.debugger.sendCommand('Page.enable');
    await win.webContents.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', {
        source: `for (const f of ['alert', 'confirm', 'prompt']) window[f] = () => { document.title = 'NATIVE DIALOG'; throw new Error('native ' + f + '()'); };`,
    });
}

async function addTab(name, amount) {
    await type(`document.querySelector('[aria-label="New tab name"]')`, name);
    await type(`document.querySelector('[aria-label="New tab starting balance"]')`, amount);
    await click(button('Create Separate Tab'));
    await check(`${name} was created`, `document.querySelector('[data-testid=${S(`balance-${name}`)}]')`);
}

async function spend(tab, amount, note, day) {
    await type(label(`Amount for ${tab}`), amount);
    await type(label(`Note for ${tab}`), note);
    if (day) await set(label(`Date for ${tab}`), day);
    await click(label(`Spend from ${tab}`));
    await check(`${note} was added`, `${label(`Amount for ${tab}`)}.value === ''`);
}

const localDay = (offset) => {
    const d = new Date(Date.now() + offset * 86_400_000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const ledgerDay = (offset) => {
    const d = new Date(Date.now() + offset * 86_400_000);
    return `${String(d.getDate()).padStart(2, '0')} ${d.toLocaleString('en-US', { month: 'short' })} ${d.getFullYear()}`;
};

async function entriesAndPeople() {
    console.log('Entries');
    await addTab('Cash', '1000');
    await addTab('Bank', '0');
    await spend('Cash', '50', 'snacks', localDay(-1));
    await check('Cash is 950', balance('Cash', '₹950.00'));
    await check('the date goes back to today', `${label('Date for Cash')}.value === ${S(localDay(0))}`);
    await openLedger();
    await check("the ledger shows yesterday's date", ledger(ledgerDay(-1)));

    await click(label('Edit snacks'));
    await type(field('Amount'), '80');
    await shot('entry-editor');
    await click(inDialog('Save'));
    await check('editing to 80 leaves 920', balance('Cash', '₹920.00'));

    await click(label('Delete ledger entry snacks'));
    await check('deleting returns the money', balance('Cash', '₹1,000.00'));
    await check('the undo message appears', `document.querySelector('[data-testid=toast]').innerText.includes('Deleted "snacks"')`);
    await shot('undo');
    await click(button('Undo'));
    await check('undo takes it out again', balance('Cash', '₹920.00'));
    await closeLedger();
    await type(label('Amount for Cash'), '7'); // the 1.2.0 bug: no typing after a delete
    await js(`${label('Amount for Cash')}.select()`);

    console.log('Transfers');
    await click(button('Transfer'));
    await type(field('Amount'), '200');
    await choose(field('From'), 'Cash');
    await choose(field('To'), 'Bank');
    await shot('transfer');
    await click(inDialog('Save'));
    await check('Cash is 720', balance('Cash', '₹720.00'));
    await check('Bank is 200', balance('Bank', '₹200.00'));
    await check('the total did not change', total('₹920.00'));
    await openLedger();
    await check('the ledger shows both names', ledger('Cash → Bank'));
    await shot('ledger');
    await closeLedger();

    console.log('People');
    await type(label('New person name'), 'Ravi');
    await click(button('Add person'));
    await check('Ravi starts settled', `document.querySelector('[data-testid=person-Ravi]').innerText.includes('Settled')`);
    await click(label('Gave money to Ravi'));
    await type(label('Amount for Ravi'), '100');
    await choose(label('Tab for Ravi'), 'Cash');
    await shot('people');
    await click(label('Save for Ravi'));
    await check('Ravi owes 100', `document.querySelector('[data-testid=person-Ravi]').innerText.includes('Owes you ₹100.00')`);
    await check('the total drops by 100', total('₹820.00'));
    await check('Cash is 620', balance('Cash', '₹620.00'));

    await click(label('Delete Ravi'));
    await check('deleting a person warns about the debt', `document.querySelector('[role=alertdialog]').innerText.includes('owes you ₹100.00')`);
    await click(button('Cancel'));
    await click(label('Delete Bank'));
    await click(`document.querySelector('[role=alertdialog] button:last-child')`);
    await check('Bank is gone', `!document.querySelector('[data-testid=balance-Bank]')`);
}

async function categoriesAndSummary() {
    console.log('Categories');
    const food = `document.querySelector('[data-testid="category-Food"]')`;
    await spend('Cash', '40', 'tea');
    await openLedger();
    await check('tea starts uncategorized', `document.querySelector('[aria-label="Edit tea"]').innerText.includes('Uncategorized')`);
    await click(label('Edit tea'));
    await choose(field('Category'), 'Food');
    await shot('entry-category');
    await click(inDialog('Save'));
    await check('tea is Food', `document.querySelector('[aria-label="Edit tea"]').innerText.includes('Food')`);
    await choose(label('Filter by category'), 'Food');
    await check('the category filter works', `document.querySelectorAll('[aria-label^="Delete ledger entry"]').length === 1`);
    await click(button('Clear Filters'));
    await closeLedger();

    await click(button('Summary'));
    // On the 1st, yesterday's snacks (80) belong to the month before.
    const out = localDay(-1).slice(0, 7) === localDay(0).slice(0, 7) ? '₹120.00' : '₹40.00';
    await check('out is snacks and tea, not the transfers', `document.querySelector('[data-testid=summary-out]').innerText.includes(${S(out)})`);
    await check('Food is 40', `${food}.innerText.includes('₹40.00')`);
    await check('this month is marked unfinished', `document.querySelector('[role=dialog]').innerText.includes('so far')`);
    await shot('summary');
    await click(food);
    await wait(550);
    await check('it says what is shown', `document.querySelector('[data-testid=ledger]').innerText.includes('Only spending in ')`);
    await check('tapping a category opens its entries', `document.querySelectorAll('[aria-label^="Delete ledger entry"]').length === 1`);
    await click(button('Clear Filters'));
    await closeLedger();

    await spend('Cash', '25', 'Tea');
    await openLedger();
    await check('a second tea is Food by itself', `document.querySelector('[aria-label="Edit Tea"]').innerText.includes('Food')`);
    await closeLedger();
    await click(label('Categories'));
    await type(label('Name of Food'), 'Eating out');
    await click(label('Name of Rent')); // leaving the field saves it
    await shot('category-settings');
    await type(label('New category name'), 'eating OUT');
    await click(inDialog('Add'));
    await check('a duplicate name is refused', `document.querySelector('[role=dialog] [role=alert]').innerText.includes('already exists')`);
    await click(label('Delete category Gifts'));
    await click(`document.querySelector('[role=alertdialog] button:last-child')`);
    await check('Gifts is gone', `!document.querySelector('[aria-label="Name of Gifts"]')`);
    await click(label('Close Categories'));
    await openLedger();
    await click(label('Edit tea'));
    await type(field('Note'), 'tea with Ravi');
    await click(inDialog('Save'));
    await check('changing the note keeps the category', `document.querySelector('[aria-label="Edit tea with Ravi"]').innerText.includes('Eating out')`);
    await click(label('Edit tea with Ravi'));
    await type(field('Note'), 'tea');
    await click(inDialog('Save'));
    await type(`document.querySelector('[placeholder="Search note..."]')`, 'zzz'); // must not limit what the summary opens
    await check('the search hides everything', `!document.querySelector('[aria-label="Edit tea"]')`);
    await closeLedger();
    await click(button('Summary'));
    await click(`document.querySelector('[data-testid="category-Eating out"]')`);
    await wait(550);
    await check('both entries show the new name', `[...document.querySelectorAll('[aria-label="Edit tea"], [aria-label="Edit Tea"]')].filter((e) => e.innerText.includes('Eating out')).length === 2`);
    await closeLedger();
}

/** Every file in the profile that contains the text, as UTF-8 or UTF-16. */
function filesContaining(text) {
    const needles = [Buffer.from(text, 'utf8'), Buffer.from(text, 'utf16le')];
    const hits = [];
    let read = 0;
    for (const entry of fs.readdirSync(PROFILE, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue;
        try {
            const data = fs.readFileSync(path.join(entry.parentPath, entry.name));
            read++;
            if (needles.some((n) => data.includes(n))) hits.push(entry.name);
        } catch { /* locked by the running browser */ }
    }
    if (read < 10) throw new Error(`Only ${read} profile files could be read`);
    return hits;
}

async function secrets() {
    console.log('Secrets');
    const key = 'sk-ant-FAKE-e2e-0123456789';
    await check('the old plain database config left localStorage', `localStorage.getItem('money_tabs_db_config') === null`);
    await check('and is readable from encrypted storage', `(window.db ??= void moneyTabsSecrets.get('db').then((t) => { window.db = JSON.parse(t); })) && db.url === ${S(DB_URL)}`);
    await js(`moneyTabsSecrets.set('ai', ${S(key)})`);
    await win.loadFile(INDEX);
    if (await js(`moneyTabsSecrets.get('ai')`) !== key) throw new Error('The key did not survive a reload');
    await js(`localStorage.setItem('canary', 'plain-canary-e2e')`);
    await wait(300);
    session.defaultSession.flushStorageData();
    for (let i = 0; i < 40 && filesContaining('plain-canary-e2e').length === 0; i++) await wait(100);
    if (filesContaining('plain-canary-e2e').length === 0) throw new Error('The file search cannot find text that is there');
    const hits = filesContaining(key);
    if (hits.length) throw new Error(`The key is readable in ${hits.join(', ')}`);
    console.log('  ok  the key is not readable in any profile file');
    fs.writeFileSync(path.join(PROFILE, 'secret-ai.bin'), 'junk');
    if (await js(`moneyTabsSecrets.get('ai')`) !== null) throw new Error('A damaged file should count as no key');
    await js(`moneyTabsSecrets.set('other', 'x').then(() => { throw new Error('accepted'); }, () => 1)`);
    await win.loadFile(INDEX);
    await check('the app starts with a damaged key file', total('₹555.00'));
}

async function exporting() {
    console.log('Export');
    await openLedger();
    await choose(label('Filter by category'), 'Eating out'); // the filter must not limit the export
    const count = async () => fs.readdirSync(EXPORTS).length;
    await click(label('Export to CSV'));
    await check('it says where the file is', `document.querySelector('[data-testid=toast]').innerText.includes('Downloads')`);
    await click(label('Export to CSV'));
    for (let i = 0; i < 40 && await count() < 2; i++) await wait(75);
    const files = fs.readdirSync(EXPORTS).sort();
    if (files.length !== 2) throw new Error(`Expected two files, saw ${files}`);
    const lines = fs.readFileSync(path.join(EXPORTS, files[0]), 'utf8').trimEnd().split('\r\n');
    // Opening, snacks, tea, Tea, one side of the transfer to the deleted Bank, both sides of Ravi's
    if (lines.length !== 1 + 7) throw new Error(`Unexpected rows:\n${lines.join('\n')}`);
    console.log('  ok  both exports were saved, with every entry');
    await click(button('Clear Filters'));
    await closeLedger();
    await type(label('Amount for Cash'), '7');
    await js(`${label('Amount for Cash')}.select()`);
}

const KEY = 'sk-ant-FAKE-e2e-typed-in-the-app';
const claude = { status: 200, requests: [] };

/** Stands in for api.anthropic.com. Knows zomato and snacks, and is unsure about the rest. */
async function fakeClaude(request) {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json' };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    const text = await request.text();
    claude.requests.push({ text, key: request.headers.get('authorization') });
    if (claude.status !== 200) return new Response(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }), { status: claude.status, headers });
    const { notes } = JSON.parse(JSON.parse(text).messages[0].content);
    const results = notes.map((n) => ({ i: n.i, category: /zomato|snacks/.test(n.note) ? 'food' : 'unsure' }));
    return new Response(JSON.stringify({
        id: 'm', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', stop_reason: 'end_turn', stop_sequence: null,
        content: [{ type: 'text', text: JSON.stringify({ results }) }], usage: { input_tokens: 1, output_tokens: 1 },
    }), { status: 200, headers });
}

async function categorizing() {
    console.log('Claude (faked)');
    const shows = (note, category) => `document.querySelector('[aria-label="Edit ${note}"]').innerText.includes(${S(category)})`;
    await click(label('Categories'));
    await type(label('Anthropic API key'), 'eyJ-a-database-token');
    await click(inDialog('Save key'));
    await check('something that is not a key is refused', `document.querySelector('[role=dialog] [role=alert]').innerText.includes('sk-ant-')`);
    await type(label('Anthropic API key'), KEY);
    await click(inDialog('Save key'));
    await check('the key is saved and not shown', `document.querySelector('[role=dialog]').innerText.includes('Key saved') && !document.body.innerHTML.includes(${S(KEY)})`);
    await shot('ai-settings');
    await click(label('Close Categories'));
    await wait(1700);
    if (claude.requests.length) throw new Error('Old entries were sent without asking');

    await spend('Cash', '321', 'zomato');
    await openLedger();
    await check('zomato is categorized by itself', shows('zomato', 'Eating out'));
    await check('snacks, an old entry, is left alone', shows('snacks', 'Uncategorized'));
    await closeLedger();
    if (claude.requests.length !== 1) throw new Error(`Expected 1 request, saw ${claude.requests.length}`);
    const sent = claude.requests[0];
    if (sent.key !== `Bearer ${KEY}`) throw new Error('The request did not carry the key');
    if (/321|Cash|Ravi|snacks/.test(sent.text)) throw new Error(`The request says too much: ${sent.text}`);
    console.log('  ok  the request has no amount, tab or person');

    await click(label('Categories'));
    await click(inDialog('Categorize old entries'));
    await check('it says how much will be sent', `document.querySelector('[role=alertdialog]').innerText.includes('Send 1 note to Claude?')`);
    await click(`document.querySelector('[role=alertdialog] button:last-child')`);
    await check('the button goes away when nothing is left', `![...document.querySelectorAll('[role=dialog] button')].some((b) => b.textContent.includes('Categorize old'))`);
    await click(label('Close Categories'));
    await openLedger();
    await check('snacks is categorized', shows('snacks', 'Eating out'));
    await closeLedger();

    claude.status = 401;
    const before = claude.requests.length;
    await spend('Cash', '1', 'mystery');
    await check('a rejected key is reported', `document.body.innerText.includes('Anthropic rejected the API key')`);
    await spend('Cash', '1', 'another');
    await wait(1900);
    if (claude.requests.length !== before + 1) throw new Error('It kept asking with a rejected key');
    console.log('  ok  adding still works and nothing more is sent');

    session.defaultSession.flushStorageData();
    const hits = filesContaining(KEY);
    if (hits.length) throw new Error(`The key is readable in ${hits.join(', ')}`);
    await click(label('Database settings'));
    await click(button('Disconnect'));
    await click(`document.querySelector('[role=alertdialog] button:last-child')`);
    await check('disconnecting shows the connect screen', `document.body.innerText.includes('Connect Your Database')`);
    await wait(200);
    if (await js(`Promise.all(['ai', 'db'].map((n) => moneyTabsSecrets.get(n))).then((a) => a.some(Boolean))`)) throw new Error('Disconnect left a secret behind');
    console.log('  ok  disconnecting removes both secrets');
}

app.whenReady().then(async () => {
    try {
        session.defaultSession.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !/^(file|data|blob|devtools):|^https:\/\/api\.anthropic\.com\/v1\/messages/.test(d.url) }));
        // Everything https is answered here, so that one address cannot reach the network either.
        session.defaultSession.protocol.handle('https', fakeClaude);
        registerSecrets(ipcMain, safeStorage, PROFILE);
        registerFiles(ipcMain, () => EXPORTS);
        await openApp();
        await js(`localStorage.setItem('money_tabs_db_config', ${S(S({ url: DB_URL, authToken: 'x' }))})`);
        await win.loadFile(INDEX);
        await check('the app opens offline', `document.querySelector('[data-testid=total]')`);
        await entriesAndPeople();
        await categoriesAndSummary();
        await exporting();
        await secrets();
        if (SHOTS) {
            await shot('wide');
            win.setSize(420, 860);
            await js('window.scrollTo(0, 0)');
            await shot('narrow-top');
            await js(`document.querySelector('[data-testid=person-Ravi]').scrollIntoView({ block: 'center' })`);
            await shot('narrow-people');
            win.setSize(1240, 860);
            await js('window.scrollTo(0, 0)');
        }
        await categorizing();
        finish();
    } catch (err) {
        finish(err);
    }
});
