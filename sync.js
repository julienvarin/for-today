'use strict';

/* Cloud sync with Supabase (schema "fortoday", separate from the habits app).
 * The device stays the source of truth for speed and offline use; changes are
 * pushed in the background and other devices' changes are pulled in.
 * Conflicts: the most recent edit wins (enforced by a database trigger too). */

const SUPA_URL = 'https://nzhvfbghskywymztotpf.supabase.co';
const SUPA_KEY = 'sb_publishable_iCxhitxrNupP3TJZoWx8Zg_eoi_2GIx'; // publishable: safe to ship
const AUTH_KEY = 'fortoday.auth';
const COLS = 'id,day,text,done,done_at,position,deleted,updated_at,synced_at';

let session = (() => { try { return JSON.parse(localStorage.getItem(AUTH_KEY)); } catch (e) { return null; } })();
let syncStatus = 'idle'; // idle | syncing | error | offline
let syncTimer = null;
let syncing = false;
let again = false;

function saveSession(s) {
  session = s;
  try {
    if (s) localStorage.setItem(AUTH_KEY, JSON.stringify(s));
    else localStorage.removeItem(AUTH_KEY);
  } catch (e) { /* ignore */ }
}

/* ---------- Auth (email + one-time code; works inside the Home Screen app) ---------- */
async function authCall(path, body) {
  const res = await fetch(`${SUPA_URL}/auth/v1/${path}`, {
    method: 'POST',
    headers: { apikey: SUPA_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.msg || data.error_description || data.message || 'Request failed'), { status: res.status });
  return data;
}

function keepSession(d) {
  saveSession({
    access_token: d.access_token,
    refresh_token: d.refresh_token,
    expires_at: d.expires_at || Math.floor(Date.now() / 1000) + (d.expires_in || 3600),
    email: d.user?.email || session?.email || '',
  });
}

async function accessToken() {
  if (!session) return null;
  if (session.expires_at - 60 > Date.now() / 1000) return session.access_token;
  try {
    keepSession(await authCall('token?grant_type=refresh_token', { refresh_token: session.refresh_token }));
    return session.access_token;
  } catch (e) {
    if (e.status === 400 || e.status === 401) { saveSession(null); renderSyncUI(); }
    throw e;
  }
}

async function rest(path, opts = {}) {
  const token = await accessToken();
  if (!token) throw new Error('signed out');
  const res = await fetch(`${SUPA_URL}/rest/v1/${path}`, {
    ...opts,
    headers: {
      apikey: SUPA_KEY,
      Authorization: `Bearer ${token}`,
      'Accept-Profile': 'fortoday',
      'Content-Profile': 'fortoday',
      'Content-Type': 'application/json',
      ...opts.headers,
    },
  });
  if (!res.ok) throw Object.assign(new Error(await res.text()), { status: res.status });
  return res.status === 204 ? null : res.json().catch(() => null);
}

/* ---------- Push / pull ---------- */
function locate(id) {
  for (const [k, list] of Object.entries(state.days)) {
    const i = list.findIndex((t) => t.id === id);
    if (i >= 0) return { k, i, t: list[i] };
  }
  return null;
}

async function push() {
  const ids = Object.keys(state.dirty);
  if (!ids.length) return;
  const sent = {};
  const rows = [];
  for (const id of ids) {
    const loc = locate(id);
    if (loc) {
      const u = loc.t.u || Date.now();
      sent[id] = u;
      rows.push({ id, day: loc.k, text: loc.t.text, done: !!loc.t.done, done_at: loc.t.done && loc.t.da ? new Date(loc.t.da).toISOString() : null, position: loc.i, deleted: false, updated_at: new Date(u).toISOString() });
    } else if (state.tomb[id]) {
      const tb = state.tomb[id];
      sent[id] = tb.u;
      rows.push({ id, day: tb.day, text: '', done: false, done_at: null, position: 0, deleted: true, updated_at: new Date(tb.u).toISOString() });
    } else {
      delete state.dirty[id];
    }
  }
  for (let i = 0; i < rows.length; i += 500) {
    await rest('tasks?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(rows.slice(i, i + 500)),
    });
  }
  // Clear only what didn't change again while the request was in flight.
  for (const [id, u] of Object.entries(sent)) {
    const loc = locate(id);
    const now = loc ? loc.t.u : state.tomb[id]?.u;
    if (now === u) { delete state.dirty[id]; delete state.tomb[id]; }
  }
  persist();
}

function applyRemote(r) {
  const ru = Date.parse(r.updated_at);
  const loc = locate(r.id);
  const lu = loc ? loc.t.u : state.tomb[r.id]?.u;
  if (state.dirty[r.id] && lu && lu > ru) return []; // local edit is newer; it will be pushed
  const touched = [];
  if (loc) {
    state.days[loc.k].splice(loc.i, 1);
    if (!state.days[loc.k].length) delete state.days[loc.k];
    touched.push(loc.k);
  }
  delete state.tomb[r.id];
  delete state.dirty[r.id];
  if (!r.deleted) {
    const list = state.days[r.day] || (state.days[r.day] = []);
    list.splice(Math.min(r.position, list.length), 0, { id: r.id, text: r.text, done: r.done, ...(r.done_at ? { da: Date.parse(r.done_at) } : {}), u: ru });
    touched.push(r.day);
  }
  return touched;
}

async function pull() {
  const changed = new Set();
  for (;;) {
    const since = state.cursor ? `&synced_at=gt.${encodeURIComponent(state.cursor)}` : '';
    const rows = await rest(`tasks?select=${COLS}${since}&order=synced_at.asc&limit=1000`);
    if (!rows || !rows.length) break;
    rows.forEach((r) => applyRemote(r).forEach((k) => changed.add(k)));
    state.cursor = rows[rows.length - 1].synced_at;
    if (rows.length < 1000) break;
  }
  persist();
  if (changed.size) refreshViews();
}

// Save without re-triggering a sync.
function persist() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
}

function refreshViews() {
  const ae = document.activeElement;
  if (ae && pager.contains(ae) && (ae.matches('input') || ae.isContentEditable)) {
    // Don't disturb typing; refresh once the field loses focus.
    ae.addEventListener('blur', () => setTimeout(refreshViews, 50), { once: true });
    return;
  }
  if (animating || $('.menu-layer')) { setTimeout(refreshViews, 500); return; }
  renderAll();
  if (openSheetEl === sheets.stats) renderStats();
}

async function syncNow() {
  if (!session) return;
  if (syncing) { again = true; return; }
  if (!navigator.onLine) { setStatus('offline'); return; }
  syncing = true;
  setStatus('syncing');
  try {
    await push();
    await pull();
    setStatus('idle');
  } catch (e) {
    setStatus(navigator.onLine ? 'error' : 'offline');
  } finally {
    syncing = false;
    if (again) { again = false; scheduleSync(300); }
  }
}

function scheduleSync(delay = 800) {
  if (!session) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, delay);
}

window.afterSave = () => {
  // Signed out: nothing to track (signing in uploads everything on the device).
  if (!session) {
    if (Object.keys(state.dirty).length || Object.keys(state.tomb).length) { state.dirty = {}; state.tomb = {}; persist(); }
    return;
  }
  scheduleSync();
};

/* ---------- Settings UI ---------- */
const STATUS_TEXT = { idle: 'On', syncing: 'Syncing…', error: 'Error', offline: 'Offline' };

function setStatus(s) {
  syncStatus = s;
  const el = $('#sync-status');
  if (el) el.textContent = STATUS_TEXT[s];
}

function renderSyncUI() {
  const g = $('#sync-group');
  if (!session) {
    g.innerHTML = `<button class="row has-tile action" id="btn-signin"><span class="row-main"><span class="tile" style="--t:#007AFF"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 18.5h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7.1 9.6 4.5 4.5 0 0 0 7 18.5z"/></svg></span><span class="row-label">Sign In to Sync</span></span></button>`;
    $('#btn-signin').addEventListener('click', signIn);
    return;
  }
  g.innerHTML =
    `<div class="row has-tile"><span class="row-main"><span class="tile" style="--t:#007AFF"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 18.5h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7.1 9.6 4.5 4.5 0 0 0 7 18.5z"/></svg></span><span class="row-label sync-email">${esc(session.email || 'Signed in')}</span></span><span class="value" id="sync-status">${STATUS_TEXT[syncStatus]}</span></div>` +
    `<button class="row destructive" id="btn-signout">Sign Out</button>`;
  $('#btn-signout').addEventListener('click', () => {
    showAlert({
      title: 'Sign Out?',
      message: 'Tasks stay on this device.',
      actions: [
        { label: 'Cancel', bold: true },
        {
          label: 'Sign Out', destructive: true, run: async () => {
            const token = session?.access_token;
            saveSession(null);
            state.cursor = null;
            persist();
            renderSyncUI();
            try { await fetch(`${SUPA_URL}/auth/v1/logout`, { method: 'POST', headers: { apikey: SUPA_KEY, Authorization: `Bearer ${token}` } }); } catch (e) { /* ignore */ }
          },
        },
      ],
    });
  });
}
window.renderSyncUI = renderSyncUI;

function fail(title, message) {
  showAlert({ title, message, actions: [{ label: 'OK', bold: true }] });
}

function signIn() {
  showAlert({
    title: 'Sign In',
    message: 'Enter your email to get a sign-in code.',
    input: { type: 'email', placeholder: 'Email', autocomplete: 'email', inputmode: 'email' },
    actions: [
      { label: 'Cancel' },
      {
        label: 'Send Code', bold: true, run: async (email) => {
          if (!email) return;
          try {
            await authCall('otp', { email, create_user: false });
          } catch (e) {
            fail('Couldn’t Send Code', e.status === 429 ? 'Too many attempts. Try again later.' : 'Check the email address and try again.');
            return;
          }
          askCode(email);
        },
      },
    ],
  });
}

function askCode(email) {
  showAlert({
    title: 'Enter Code',
    message: `Sent to ${email}`,
    input: { type: 'text', placeholder: 'Code', autocomplete: 'one-time-code', inputmode: 'numeric' },
    actions: [
      { label: 'Cancel' },
      {
        label: 'Verify', bold: true, run: async (code) => {
          if (!code) return;
          try {
            keepSession(await authCall('verify', { type: 'email', email, token: code.replace(/\s/g, '') }));
          } catch (e) {
            fail('Wrong Code', 'That code didn’t work. Try again.');
            return;
          }
          // First sign-in on this device: upload everything already here.
          for (const list of Object.values(state.days)) list.forEach((t) => { t.u = t.u || Date.now(); state.dirty[t.id] = 1; });
          state.cursor = null;
          persist();
          renderSyncUI();
          haptic();
          syncNow();
        },
      },
    ],
  });
}

/* ---------- Triggers ---------- */
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') scheduleSync(0); });
addEventListener('online', () => scheduleSync(0));
addEventListener('offline', () => setStatus('offline'));
setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, 60 * 1000);

renderSyncUI();
scheduleSync(0);
