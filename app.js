'use strict';

/* ================= Helpers ================= */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

const STORE_KEY = 'fortoday.v1';
const SIZES = [24, 28, 32, 37, 43];
const ACCENTS = {
  blue: ['#007AFF', '#0A84FF'],
  indigo: ['#5856D6', '#5E5CE6'],
  purple: ['#AF52DE', '#BF5AF2'],
  pink: ['#FF2D55', '#FF375F'],
  orange: ['#FF9500', '#FF9F0A'],
  green: ['#34C759', '#30D158'],
};

const ICON = {
  check: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  pencil: '<svg viewBox="0 0 24 24"><path d="M16.5 3.5l4 4L8 20H4v-4L16.5 3.5z"/><path d="M14 6l4 4"/></svg>',
  forward: '<svg viewBox="0 0 24 24"><path d="M4 12h15M13 6l6 6-6 6"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="M20 12H5M11 6l-6 6 6 6"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5"/></svg>',
};

/* ================= State ================= */
function defaults() {
  // dirty: ids changed since the last sync; tomb: deleted ids not yet synced.
  return { days: {}, dirty: {}, tomb: {}, cursor: null, settings: { size: 2, theme: 'system', accent: 'blue' } };
}

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY));
    if (s && typeof s.days === 'object') return { ...defaults(), ...s, settings: { ...defaults().settings, ...s.settings } };
  } catch (e) { /* ignore */ }
  return defaults();
}

let state = load();

function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
  window.afterSave?.();
}

// Record a change so the sync layer pushes it.
function touch(t) {
  t.u = Date.now();
  state.dirty[t.id] = 1;
}

function tombstone(id, day) {
  state.tomb[id] = { day, u: Date.now() };
  state.dirty[id] = 1;
}

const tasksOf = (k) => state.days[k] || [];
function setTasks(k, list) {
  if (list.length) state.days[k] = list; else delete state.days[k];
  save();
}

/* ================= Dates ================= */
const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const diffDays = (a, b) => Math.round((a - b) / 86400000);
const fmt = (d, o) => d.toLocaleDateString('en-US', o);

function titleFor(d) {
  const n = diffDays(d, today());
  const sameYear = d.getFullYear() === today().getFullYear();
  const md = fmt(d, { month: 'long', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
  const wd = fmt(d, { weekday: 'long' });
  const rel = { 0: 'Today', 1: 'Tomorrow', '-1': 'Yesterday' }[n];
  return rel ? [rel, `${wd}, ${md}`] : [wd, md];
}

/* ================= Haptics ================= */
// navigator.vibrate where available; on iOS 18+ Safari, toggling a native
// switch input produces a light system haptic.
const hapticSwitch = (() => {
  const label = document.createElement('label');
  label.setAttribute('aria-hidden', 'true');
  label.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;overflow:hidden';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.setAttribute('switch', '');
  input.tabIndex = -1;
  label.append(input);
  document.body.append(label);
  return label;
})();

function haptic() {
  try {
    if (navigator.vibrate) navigator.vibrate(8);
    else hapticSwitch.click();
  } catch (e) { /* ignore */ }
}

/* ================= Settings / appearance ================= */
function isDark() {
  const t = state.settings.theme;
  return t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
}

function applySettings() {
  const s = state.settings;
  const r = document.documentElement;
  r.style.setProperty('--body', (SIZES[s.size] || SIZES[2]) + 'px');
  if (s.theme === 'light' || s.theme === 'dark') r.dataset.theme = s.theme; else delete r.dataset.theme;
  const [l, d] = ACCENTS[s.accent] || ACCENTS.blue;
  r.style.setProperty('--accent-l', l);
  r.style.setProperty('--accent-d', d);
  $('meta[name="theme-color"]').content = isDark() ? '#000000' : '#F2F2F7';
}

matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { applySettings(); if (openSheetEl === sheets.stats) renderStats(); });

/* ================= Day panes ================= */
const pager = $('#pager');
const track = $('#track');
const nav = $('#nav');
const navTitle = $('#nav-title');
const btnToday = $('#btn-today');
let panes = $$('.pane', track);
let current = today();
let animating = false;

function taskHTML(t) {
  return `<li class="task${t.done ? ' done' : ''}" data-id="${t.id}" role="checkbox" aria-checked="${!!t.done}" tabindex="0">` +
    `<span class="check" aria-hidden="true">${ICON.check}</span><span class="text">${esc(t.text)}</span></li>`;
}

function renderPane(pane, d) {
  const k = dayKey(d);
  const [title, sub] = titleFor(d);
  pane.dataset.key = k;
  pane.innerHTML =
    `<div class="scroll">` +
      `<header class="head"><div class="titles"><h1>${title}</h1><p>${sub}</p></div>` +
        `<svg class="ring hidden" viewBox="0 0 40 40" aria-hidden="true">` +
          `<circle class="ring-track" cx="20" cy="20" r="15.9155"/>` +
          `<circle class="ring-bar" cx="20" cy="20" r="15.9155" stroke-dasharray="0 100"/>` +
          `<circle class="ring-fill" cx="20" cy="20" r="17.8"/>` +
          `<path class="ring-check" d="M13 20.5l4.6 4.6L27.5 15"/>` +
        `</svg>` +
      `</header>` +
      `<ul class="tasks"></ul>` +
      `<label class="add"><span class="plus" aria-hidden="true">${ICON.plus}</span>` +
        `<input type="text" placeholder="Add task" autocomplete="off" autocapitalize="sentences" enterkeyhint="enter" aria-label="Add task"></label>` +
    `</div>`;
  $('.tasks', pane).innerHTML = tasksOf(k).map(taskHTML).join('');
  updateRing(pane);
}

function updateRing(pane) {
  const ring = $('.ring', pane);
  const list = tasksOf(pane.dataset.key);
  if (!list.length) { ring.classList.add('hidden'); return; }
  const p = list.filter((t) => t.done).length / list.length;
  ring.classList.remove('hidden');
  ring.classList.toggle('zero', p === 0);
  ring.classList.toggle('full', p === 1);
  $('.ring-bar', ring).setAttribute('stroke-dasharray', `${(p * 100).toFixed(2)} 100`);
}

const paneFor = (k) => panes.find((p) => p.dataset.key === k);
const activePane = () => panes[1];

function setInert() {
  panes.forEach((p, i) => {
    if (i === 1) { p.removeAttribute('inert'); p.removeAttribute('aria-hidden'); }
    else { p.setAttribute('inert', ''); p.setAttribute('aria-hidden', 'true'); }
  });
}

function renderAll() {
  panes.forEach((p, i) => renderPane(p, addDays(current, i - 1)));
  setInert();
  updateNav();
}

function updateNav() {
  btnToday.classList.toggle('is-today', dayKey(current) === dayKey(today()));
  navTitle.textContent = titleFor(current)[0];
  onScroll();
}

function onScroll() {
  const sc = $('.scroll', activePane());
  const h1 = sc && $('.head h1', sc);
  nav.classList.toggle('scrolled', !!sc && sc.scrollTop > 4);
  nav.classList.toggle('titled', !!h1 && h1.getBoundingClientRect().bottom < nav.getBoundingClientRect().bottom - 4);
}

// Focus can scroll clipped containers sideways; keep them pinned.
pager.addEventListener('scroll', () => { if (pager.scrollLeft) pager.scrollLeft = 0; });

track.addEventListener('scroll', (e) => {
  if (e.target.scrollLeft) e.target.scrollLeft = 0;
  if (e.target.closest('.pane') === activePane()) onScroll();
}, true);

/* ================= Paging (interruptible spring, like UIScrollView paging) ================= */
let pos = 0;            // px offset of the track from the centered pane (negative = toward next day)
let target = 0;
let vel = 0;            // px/s
let raf = 0;
let lastT = 0;
let pending = null;     // { dir, date } when jumping to a specific day (Today button)
const pageW = () => pager.clientWidth || innerWidth;
const SPRING_K = 300;   // stiffness; critically damped so there is no overshoot past the next pane
const SPRING_C = 2 * Math.sqrt(SPRING_K);

function paint() {
  track.style.transform = `translate3d(${-pageW() + pos}px, 0, 0)`;
}

// Re-center on the pane that is now mostly in view after moving one day in `dir`.
function commit(dir) {
  const date = pending && pending.dir === dir ? pending.date : addDays(current, dir);
  pending = null;
  current = date;
  if (dir > 0) { track.append(panes[0]); panes = [panes[1], panes[2], panes[0]]; }
  else { track.prepend(panes[2]); panes = [panes[2], panes[0], panes[1]]; }
  const w = pageW();
  pos += dir * w;
  target += dir * w;
  if (g && g.base != null) g.base += dir * w;
  paint();
  ensureNeighbors();
  setInert();
  updateNav();
}

function ensureNeighbors() {
  const prev = addDays(current, -1);
  const next = addDays(current, 1);
  if (panes[0].dataset.key !== dayKey(prev)) renderPane(panes[0], prev);
  if (panes[2].dataset.key !== dayKey(next)) renderPane(panes[2], next);
}

function step(t) {
  const dt = Math.min(0.034, Math.max(0.001, (t - lastT) / 1000));
  lastT = t;
  vel += (-SPRING_K * (pos - target) - SPRING_C * vel) * dt;
  pos += vel * dt;
  const w = pageW();
  if (pos <= -w / 2) commit(1);
  else if (pos >= w / 2) commit(-1);
  if (Math.abs(pos - target) < 0.5 && Math.abs(vel) < 10) {
    pos = target;
    vel = 0;
    paint();
    raf = 0;
    animating = false;
    if (pending) { pending = null; ensureNeighbors(); }
    return;
  }
  paint();
  raf = requestAnimationFrame(step);
}

function animateTo(t, v = 0) {
  target = t;
  vel = v;
  animating = true;
  if (!raf) {
    lastT = performance.now();
    raf = requestAnimationFrame(step);
  }
}

function stopAnimation() {
  cancelAnimationFrame(raf);
  raf = 0;
  vel = 0;
  animating = false;
}

function go(dir) {
  const ae = document.activeElement;
  if (ae && pager.contains(ae)) ae.blur();
  const w = pageW();
  // Already heading that way (fast repeated taps): jump ahead one more day.
  if (raf && Math.sign(target) === -dir) commit(dir);
  animateTo(-dir * w, vel);
}

function goToday() {
  const t = today();
  const n = diffDays(t, current);
  if (n === 0) return;
  const dir = n > 0 ? 1 : -1;
  if (Math.abs(n) > 1) {
    const side = dir > 0 ? panes[2] : panes[0];
    renderPane(side, t);
    pending = { dir, date: t };
  }
  go(dir);
}

btnToday.addEventListener('click', goToday);
$('#btn-prev').addEventListener('click', () => go(-1));
$('#btn-next').addEventListener('click', () => go(1));

/* ================= Gestures on the pager ================= */
let g = null;

pager.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  const caught = !!raf;
  if (caught) stopAnimation();
  const taskEl = caught ? null : e.target.closest('.task');
  const now = performance.now();
  g = { id: e.pointerId, x: e.clientX, y: e.clientY, mode: null, taskEl, caught, base: null, samples: [[now, e.clientX]] };
  if (taskEl && !taskEl.classList.contains('editing')) {
    g.pressT = setTimeout(() => g && !g.mode && taskEl.classList.add('pressed'), 50);
    g.longT = setTimeout(() => {
      if (g && !g.mode && g.taskEl === taskEl) {
        g.mode = 'menu';
        taskEl.classList.remove('pressed');
        openMenu(taskEl);
      }
    }, 460);
  }
});

function cancelPress() {
  if (!g) return;
  clearTimeout(g.pressT);
  clearTimeout(g.longT);
  g.taskEl?.classList.remove('pressed');
}

pager.addEventListener('pointermove', (e) => {
  if (!g || e.pointerId !== g.id) return;
  const dx = e.clientX - g.x;
  const dy = e.clientY - g.y;
  if (!g.mode) {
    const lock = g.caught ? 3 : 8;
    if (Math.abs(dx) > lock && Math.abs(dx) > Math.abs(dy)) {
      g.mode = 'drag';
      g.x = e.clientX;
      g.base = pos;
      cancelPress();
      pager.classList.add('h-drag');
      try { pager.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      const ae = document.activeElement;
      if (ae && pager.contains(ae)) ae.blur();
    } else if (Math.abs(dy) > 8 || Math.abs(dx) > 8) {
      g.mode = 'scroll';
      cancelPress();
    }
  }
  if (g.mode === 'drag') {
    const now = performance.now();
    g.samples.push([now, e.clientX]);
    while (g.samples.length > 2 && now - g.samples[0][0] > 90) g.samples.shift();
    const w = pageW();
    pos = Math.max(-w, Math.min(w, g.base + (e.clientX - g.x)));
    if (pos <= -w / 2) commit(1);
    else if (pos >= w / 2) commit(-1);
    paint();
  }
});

function releaseVelocity(s) {
  const a = s.samples[0];
  const b = s.samples[s.samples.length - 1];
  const dt = b[0] - a[0];
  return dt > 0 ? (b[1] - a[1]) / dt : 0; // px/ms
}

function endGesture(e) {
  if (!g || e.pointerId !== g.id) return;
  const s = g;
  g = null;
  clearTimeout(s.pressT);
  clearTimeout(s.longT);
  s.taskEl?.classList.remove('pressed');
  pager.classList.remove('h-drag');
  const w = pageW();
  if (s.mode === 'drag') {
    const v = releaseVelocity(s);
    const projected = pos + v * 160;
    let t = 0;
    if (projected < -w * 0.35 || v < -0.35) t = -w;
    else if (projected > w * 0.35 || v > 0.35) t = w;
    animateTo(t, Math.max(-6000, Math.min(6000, v * 1000)));
  } else if (s.caught) {
    animateTo(0);
  } else if (!s.mode && e.type === 'pointerup' && s.taskEl && !s.taskEl.classList.contains('editing')) {
    toggle(s.taskEl);
  }
}

pager.addEventListener('pointerup', endGesture);
pager.addEventListener('pointercancel', endGesture);

pager.addEventListener('contextmenu', (e) => {
  const t = e.target.closest('.task');
  if (!t || t.classList.contains('editing')) return;
  e.preventDefault();
  if (e.pointerType !== 'touch' && !$('.menu-layer')) { cancelPress(); g = null; openMenu(t); }
});

/* ================= Native feel: no pinch zoom, no page gestures ================= */
['gesturestart', 'gesturechange', 'gestureend'].forEach((type) => {
  document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
});
document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
document.addEventListener('dblclick', (e) => { if (!e.target.closest('input, [contenteditable]')) e.preventDefault(); });
document.addEventListener('contextmenu', (e) => { if (!e.target.closest('input, [contenteditable]')) e.preventDefault(); });

// Trackpad horizontal swipe
let wheelAcc = 0, wheelLock = 0;
pager.addEventListener('wheel', (e) => {
  if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
  e.preventDefault();
  const now = Date.now();
  if (now < wheelLock) return;
  wheelAcc += e.deltaX;
  if (Math.abs(wheelAcc) > 60) {
    go(wheelAcc > 0 ? 1 : -1);
    wheelAcc = 0;
    wheelLock = now + 600;
  }
}, { passive: false });

// Keyboard
document.addEventListener('keydown', (e) => {
  const typing = e.target.closest('input, [contenteditable="true"], [contenteditable="plaintext-only"]');
  if (e.key === 'Escape') {
    if ($('.alert-layer')) return;
    if ($('.menu-layer')) { closeMenu(); return; }
    if (openSheetEl) { closeSheet(); return; }
  }
  if (typing || openSheetEl || $('.menu-layer') || $('.alert-layer')) return;
  if (e.key === 'ArrowRight') go(1);
  else if (e.key === 'ArrowLeft') go(-1);
  else if (e.key === 't' || e.key === 'T') goToday();
  else if ((e.key === ' ' || e.key === 'Enter') && e.target.classList?.contains('task')) { e.preventDefault(); toggle(e.target); }
  else if (e.key === 'n' || e.key === 'N') { e.preventDefault(); $('.add input', activePane())?.focus(); }
});

/* ================= Task actions ================= */
function findTask(el) {
  const pane = el.closest('.pane');
  const k = pane.dataset.key;
  const list = tasksOf(k);
  return { pane, k, list, t: list.find((x) => x.id === el.dataset.id) };
}

function toggle(el) {
  const { pane, k, list, t } = findTask(el);
  if (!t) return;
  t.done = !t.done;
  if (t.done) t.da = Date.now(); else delete t.da;
  touch(t);
  setTasks(k, list);
  el.classList.toggle('done', t.done);
  el.setAttribute('aria-checked', String(t.done));
  el.classList.remove('just-done');
  if (t.done) { void el.offsetWidth; el.classList.add('just-done'); }
  updateRing(pane);
  haptic();
}

function addTask(pane, text) {
  const k = pane.dataset.key;
  const t = { id: uid(), text, done: false };
  touch(t);
  setTasks(k, [...tasksOf(k), t]);
  const ul = $('.tasks', pane);
  ul.insertAdjacentHTML('beforeend', taskHTML(t));
  ul.lastElementChild.classList.add('appear');
  updateRing(pane);
}

function removeEl(el, after) {
  el.style.height = el.offsetHeight + 'px';
  el.classList.add('removing');
  setTimeout(() => {
    el.style.transition = 'height 0.25s var(--spring), padding 0.25s var(--spring), margin 0.25s var(--spring)';
    el.style.height = '0px';
    el.style.paddingTop = el.style.paddingBottom = '0px';
    el.style.marginBottom = '-10px';
    setTimeout(() => { el.remove(); after?.(); }, 260);
  }, 180);
}

function deleteTask(el) {
  const { pane, k, list } = findTask(el);
  tombstone(el.dataset.id, k);
  setTasks(k, list.filter((x) => x.id !== el.dataset.id));
  updateRing(pane);
  removeEl(el);
}

function moveTask(el, destDate) {
  const { pane, k, list, t } = findTask(el);
  if (!t) return;
  const dk = dayKey(destDate);
  touch(t);
  setTasks(k, list.filter((x) => x.id !== t.id));
  setTasks(dk, [...tasksOf(dk), t]);
  updateRing(pane);
  removeEl(el, () => {
    const dp = paneFor(dk);
    if (dp) renderPane(dp, destDate);
  });
}

function editTask(el) {
  const text = $('.text', el);
  el.classList.add('editing');
  try { text.contentEditable = 'plaintext-only'; } catch (e) { text.contentEditable = 'true'; }
  if (text.contentEditable !== 'plaintext-only') text.contentEditable = 'true';
  text.focus();
  const range = document.createRange();
  range.selectNodeContents(text);
  range.collapse(false);
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(range);

  const onKey = (e) => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); text.blur(); }
    if (e.key === 'Escape') { text.textContent = original; text.blur(); }
  };
  const original = text.textContent;
  const finish = () => {
    text.removeEventListener('keydown', onKey);
    text.removeEventListener('blur', finish);
    text.contentEditable = 'false';
    el.classList.remove('editing');
    const v = text.textContent.replace(/\s+/g, ' ').trim();
    const { k, list, t } = findTask(el);
    if (!t) return;
    if (!v) { deleteTask(el); return; }
    text.textContent = v;
    if (t.text === v) return;
    t.text = v;
    touch(t);
    setTasks(k, list);
  };
  text.addEventListener('keydown', onKey);
  text.addEventListener('blur', finish);
}

// Add input: Return adds and keeps the keyboard open for the next one.
track.addEventListener('keydown', (e) => {
  const input = e.target;
  if (!input.matches('.add input') || e.key !== 'Enter' || e.isComposing) return;
  e.preventDefault();
  const v = input.value.trim();
  if (!v) { input.blur(); return; }
  addTask(input.closest('.pane'), v);
  input.value = '';
  haptic();
});

track.addEventListener('focusout', (e) => {
  const input = e.target;
  if (!input.matches?.('.add input')) return;
  const v = input.value.trim();
  if (v) { addTask(input.closest('.pane'), v); input.value = ''; }
});

/* ================= Context menu ================= */
function openMenu(taskEl) {
  const { k } = findTask(taskEl);
  const d = fromKey(k);
  const t0 = today();
  const n = diffDays(d, t0);
  const move = n < 0
    ? { label: 'Move to Today', icon: ICON.forward, date: t0 }
    : { label: n === 0 ? 'Move to Tomorrow' : 'Move to Next Day', icon: ICON.forward, date: addDays(d, 1) };

  haptic();
  const rect = taskEl.getBoundingClientRect();
  const layer = document.createElement('div');
  layer.className = 'menu-layer';
  layer.innerHTML =
    `<div class="menu-backdrop"></div>` +
    `<div class="menu-list" role="menu">` +
      `<button class="menu-item" role="menuitem" data-a="edit"><span>Edit</span>${ICON.pencil}</button>` +
      `<button class="menu-item" role="menuitem" data-a="move"><span>${move.label}</span>${move.icon}</button>` +
      `<button class="menu-item destructive" role="menuitem" data-a="delete"><span>Delete</span>${ICON.trash}</button>` +
    `</div>`;

  const preview = taskEl.cloneNode(true);
  preview.classList.remove('pressed', 'just-done', 'appear');
  preview.classList.add('menu-preview');
  preview.removeAttribute('tabindex');
  Object.assign(preview.style, { left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px' });
  layer.insertBefore(preview, layer.children[1]);
  document.body.append(layer);
  taskEl.classList.add('lifted');

  const list = $('.menu-list', layer);
  const vw = innerWidth, vh = innerHeight;
  const mw = Math.min(Math.max(280, rect.width * 0.78), vw - 32);
  list.style.width = mw + 'px';
  const mh = list.offsetHeight;
  const gap = 10;
  let top = rect.bottom + gap;
  let shift = 0;
  if (top + mh > vh - 20) {
    if (rect.top - gap - mh > 20) top = rect.top - gap - mh;
    else { shift = Math.min(0, vh - 20 - mh - gap - rect.bottom); top = rect.bottom + shift + gap; }
  }
  const above = top < rect.top;
  list.style.top = top + 'px';
  list.style.left = Math.min(Math.max(16, rect.left), vw - 16 - mw) + 'px';
  list.style.transformOrigin = above ? 'bottom left' : 'top left';
  requestAnimationFrame(() => { preview.style.transform = `translateY(${shift}px) scale(1.03)`; });

  const close = () => closeMenu();
  $('.menu-backdrop', layer).addEventListener('click', close);
  list.addEventListener('click', (e) => {
    const b = e.target.closest('.menu-item');
    if (!b) return;
    const a = b.dataset.a;
    closeMenu(true);
    if (a === 'edit') editTask(taskEl);
    else if (a === 'move') moveTask(taskEl, move.date);
    else if (a === 'delete') deleteTask(taskEl);
  });
  layer._task = taskEl;
  setTimeout(() => $('.menu-item', layer)?.focus({ preventScroll: true }), 50);
}

function closeMenu(instant) {
  const layer = $('.menu-layer:not(.closing)');
  if (!layer) return;
  layer.classList.add('closing');
  const preview = $('.menu-preview', layer);
  preview.style.transform = 'none';
  const done = () => { layer._task.classList.remove('lifted'); layer.remove(); };
  if (instant) { layer._task.classList.remove('lifted'); setTimeout(() => layer.remove(), 200); }
  else setTimeout(done, 220);
}

/* ================= Sheets ================= */
const sheets = { stats: $('#sheet-stats'), settings: $('#sheet-settings') };
let openSheetEl = null;
let lastFocus = null;

function openSheet(el) {
  if (openSheetEl) return;
  lastFocus = document.activeElement;
  document.activeElement?.blur();
  openSheetEl = el;
  document.body.classList.add('sheet-open');
  document.documentElement.classList.add('sheet-open');
  el.classList.add('open');
  $('#app').setAttribute('inert', '');
  if (el === sheets.stats) renderStats();
  if (el === sheets.settings) syncSettingsUI();
  setTimeout(() => $('.sheet-close', el).focus({ preventScroll: true }), 60);
}

function closeSheet() {
  const el = openSheetEl;
  if (!el) return;
  openSheetEl = null;
  el.style.transform = '';
  el.classList.remove('open', 'dragging');
  document.body.classList.remove('sheet-open');
  setTimeout(() => { if (!openSheetEl) document.documentElement.classList.remove('sheet-open'); }, 500);
  $('#app').removeAttribute('inert');
  lastFocus?.focus?.({ preventScroll: true });
}

$('#btn-stats').addEventListener('click', () => openSheet(sheets.stats));
$('#btn-settings').addEventListener('click', () => openSheet(sheets.settings));
$('#dim').addEventListener('click', closeSheet);
$$('.sheet-close').forEach((b) => b.addEventListener('click', closeSheet));

// Drag the sheet header down to dismiss.
$$('.sheet-head').forEach((head) => {
  let s = null;
  head.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    s = { id: e.pointerId, y: e.clientY, t: performance.now(), lastY: e.clientY, v: 0 };
    head.setPointerCapture(e.pointerId);
  });
  head.addEventListener('pointermove', (e) => {
    if (!s || e.pointerId !== s.id || !openSheetEl) return;
    const dy = Math.max(0, e.clientY - s.y);
    const now = performance.now();
    s.v = (e.clientY - s.lastY) / Math.max(1, now - s.t);
    s.t = now; s.lastY = e.clientY;
    openSheetEl.classList.add('dragging');
    openSheetEl.style.transform = `translate3d(0, ${dy}px, 0)`;
  });
  const end = (e) => {
    if (!s || e.pointerId !== s.id || !openSheetEl) { s = null; return; }
    const dy = e.clientY - s.y;
    openSheetEl.classList.remove('dragging');
    if (dy > 140 || (s.v > 0.5 && dy > 20)) closeSheet();
    else openSheetEl.style.transform = '';
    s = null;
  };
  head.addEventListener('pointerup', end);
  head.addEventListener('pointercancel', end);
});

/* ================= Segmented controls ================= */
function initSegmented(el, onChange) {
  const btns = $$('button', el);
  el._set = (v) => {
    const i = Math.max(0, btns.findIndex((b) => b.dataset.v === v));
    el.style.setProperty('--i', i);
    btns.forEach((b, j) => b.setAttribute('aria-pressed', String(i === j)));
  };
  btns.forEach((b) => b.addEventListener('click', () => { el._set(b.dataset.v); onChange(b.dataset.v); }));
}

/* ================= Settings ================= */
const sizeInput = $('#size');
const accentRow = $('#accent');

accentRow.innerHTML = Object.entries(ACCENTS)
  .map(([name, [l, d]]) => `<button class="swatch" data-v="${name}" aria-label="${name}" style="--cl:${l};--cd:${d}"></button>`)
  .join('');

function syncSettingsUI() {
  const s = state.settings;
  sizeInput.value = s.size;
  sizeInput.style.setProperty('--pct', (s.size / 4) * 100 + '%');
  $('#theme')._set(s.theme);
  $$('.swatch', accentRow).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === s.accent)));
  window.renderSyncUI?.();
}

sizeInput.addEventListener('input', () => {
  const v = Number(sizeInput.value);
  if (v !== state.settings.size) haptic();
  state.settings.size = v;
  sizeInput.style.setProperty('--pct', (v / 4) * 100 + '%');
  applySettings();
  save();
});

initSegmented($('#theme'), (v) => { state.settings.theme = v; applySettings(); save(); });

accentRow.addEventListener('click', (e) => {
  const b = e.target.closest('.swatch');
  if (!b) return;
  state.settings.accent = b.dataset.v;
  applySettings();
  save();
  syncSettingsUI();
  haptic();
});

$('#btn-export').addEventListener('click', async () => {
  const data = JSON.stringify({ app: 'for-today', version: 1, exportedAt: new Date().toISOString(), days: state.days }, null, 2);
  const name = `for-today-${dayKey(today())}.json`;
  const file = new File([data], name, { type: 'application/json' });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file] });
      return;
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});

$('#btn-import').addEventListener('click', () => $('#import-file').click());

$('#import-file').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  let days;
  try {
    const obj = JSON.parse(await f.text());
    days = obj.days;
    const ok = days && typeof days === 'object' && Object.entries(days).every(([k, v]) => /^\d{4}-\d{2}-\d{2}$/.test(k) && Array.isArray(v));
    if (!ok) throw new Error('bad');
  } catch (err) {
    showAlert({ title: 'Can’t Import', message: 'This file isn’t a valid export.', actions: [{ label: 'OK', bold: true }] });
    return;
  }
  showAlert({
    title: 'Replace All Tasks?',
    message: 'Your current tasks will be replaced by the imported ones.',
    actions: [
      { label: 'Cancel' },
      {
        label: 'Replace', bold: true, run: () => {
          const clean = {};
          for (const [k, list] of Object.entries(days)) {
            const items = list.filter((t) => t && typeof t.text === 'string' && t.text.trim())
              .map((t) => ({ id: String(t.id || uid()), text: t.text.trim(), done: !!t.done }));
            if (items.length) clean[k] = items;
          }
          const keep = new Set(Object.values(clean).flat().map((t) => t.id));
          for (const [k, list] of Object.entries(state.days)) list.forEach((t) => { if (!keep.has(t.id)) tombstone(t.id, k); });
          Object.values(clean).flat().forEach(touch);
          state.days = clean;
          save();
          renderAll();
        },
      },
    ],
  });
});

$('#btn-erase').addEventListener('click', () => {
  showAlert({
    title: 'Erase All Data?',
    message: 'All tasks and history will be permanently deleted, on every synced device.',
    actions: [
      { label: 'Cancel', bold: true },
      { label: 'Erase', destructive: true, run: () => {
        for (const [k, list] of Object.entries(state.days)) list.forEach((t) => tombstone(t.id, k));
        state.days = {};
        save();
        renderAll();
        closeSheet();
      } },
    ],
  });
});

/* ================= Alert ================= */
function showAlert({ title, message, actions, input }) {
  const layer = document.createElement('div');
  layer.className = 'alert-layer';
  const field = input
    ? `<input class="alert-input" type="${input.type || 'text'}" placeholder="${esc(input.placeholder || '')}"` +
      ` autocomplete="${input.autocomplete || 'off'}" inputmode="${input.inputmode || 'text'}" autocapitalize="off" spellcheck="false">`
    : '';
  layer.innerHTML =
    `<div class="alert" role="alertdialog" aria-modal="true" aria-label="${esc(title)}">` +
      `<h3>${esc(title)}</h3>${message ? `<p>${esc(message)}</p>` : ''}${field}` +
      `<div class="btns">${actions.map((a, i) => `<button data-i="${i}" class="${a.bold ? 'bold' : ''} ${a.destructive ? 'destructive' : ''}">${esc(a.label)}</button>`).join('')}</div>` +
    `</div>`;
  document.body.append(layer);
  const close = () => { layer.classList.add('closing'); setTimeout(() => layer.remove(), 180); };
  layer.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    close();
    actions[b.dataset.i].run?.(field ? $('.alert-input', layer).value.trim() : undefined);
  });
  layer.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    if (e.key === 'Enter' && field && !e.isComposing) { e.preventDefault(); ($('.bold', layer) || $('button', layer)).click(); }
  });
  (field ? $('.alert-input', layer) : (($$('.bold', layer)[0]) || $('button', layer))).focus();
}

/* ================= Analytics ================= */
let range = 'W';
let selIdx = null;
const chartEl = $('#chart');

// A task counts as "later" when it was ticked after the day it belongs to.
// Tasks ticked before completion times were recorded count as on the day.
function dayStats(d) {
  const k = dayKey(d);
  const list = tasksOf(k);
  if (!list.length) return null;
  const doneList = list.filter((t) => t.done);
  const late = doneList.filter((t) => t.da && dayKey(new Date(t.da)) > k).length;
  const done = doneList.length;
  const n = list.length;
  return { done, late, total: n, pct: done / n, onPct: (done - late) / n, latePct: late / n };
}

function buildBuckets() {
  const t = today();
  const out = [];
  const mk = (start, end) => {
    const days = [];
    for (let d = new Date(start); d <= end && d <= t; d = addDays(d, 1)) days.push(new Date(d));
    const st = days.map(dayStats).filter(Boolean);
    const avg = (f) => st.reduce((a, s) => a + s[f], 0) / st.length;
    return {
      start, end, days: st,
      value: st.length ? avg('pct') : null,
      on: st.length ? avg('onPct') : 0,
      late: st.length ? avg('latePct') : 0,
    };
  };
  if (range === 'W' || range === 'M') {
    const n = range === 'W' ? 7 : 30;
    for (let i = n - 1; i >= 0; i--) { const d = addDays(t, -i); out.push(mk(d, d)); }
  } else if (range === '6M') {
    const ws = addDays(t, -((t.getDay() + 6) % 7));
    for (let i = 25; i >= 0; i--) { const s = addDays(ws, -7 * i); out.push(mk(s, addDays(s, 6))); }
  } else {
    for (let i = 11; i >= 0; i--) {
      const s = new Date(t.getFullYear(), t.getMonth() - i, 1);
      out.push(mk(s, new Date(s.getFullYear(), s.getMonth() + 1, 0)));
    }
  }
  return out;
}

function rangeText(a, b, opts) {
  const f = new Intl.DateTimeFormat('en-US', opts);
  try { return f.formatRange(a, b); } catch (e) { return `${f.format(a)} – ${f.format(b)}`; }
}

function bucketLabel(b) {
  if (range === 'W' || range === 'M') return fmt(b.start, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  if (range === '6M') return rangeText(b.start, b.end, { month: 'short', day: 'numeric', year: 'numeric' });
  return fmt(b.start, { month: 'long', year: 'numeric' });
}

function axisLabel(b, i, all) {
  if (range === 'W') return fmt(b.start, { weekday: 'narrow' });
  if (range === 'M') return (all.length - 1 - i) % 7 === 0 ? String(b.start.getDate()) : '';
  if (range === '6M') {
    const prev = all[i - 1];
    return (!prev || prev.start.getMonth() !== b.start.getMonth()) && b.start.getDate() <= 7 ? fmt(b.start, { month: 'short' }) : '';
  }
  return fmt(b.start, { month: 'narrow' });
}

let buckets = [];

function renderStats() {
  buckets = buildBuckets();
  $('#range')._set(range);
  updateSummary();
  drawChart(true);
}

function updateSummary() {
  const all = buckets.flatMap((b) => b.days);
  const sel = selIdx != null ? buckets[selIdx] : null;
  const src = sel ? sel.days : all;
  const avg = src.length ? src.reduce((a, s) => a + s.pct, 0) / src.length : null;
  $('#sum-num').textContent = avg == null ? '–' : String(Math.round(avg * 100));
  $('#sum-range').textContent = sel
    ? bucketLabel(sel)
    : (range === 'Y'
      ? rangeText(buckets[0].start, today(), { month: 'short', year: 'numeric' })
      : rangeText(buckets[0].start, today(), { month: 'short', day: 'numeric', year: 'numeric' }));
  const done = src.reduce((a, s) => a + s.done, 0);
  const total = src.reduce((a, s) => a + s.total, 0);
  const late = src.reduce((a, s) => a + s.late, 0);
  const share = (x) => (done ? `${Math.round((x / done) * 100)}%` : '–');
  $('#st-ontime').textContent = share(done - late);
  $('#st-late').textContent = share(late);
  $('#st-done').textContent = total ? `${done} of ${total}` : '0';
  $('#st-perfect').textContent = String(src.filter((s) => s.done === s.total).length);
}

function barPath(x, y, w, h, r) {
  r = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

function drawChart(animate) {
  const W = chartEl.clientWidth || 320;
  const H = chartEl.clientHeight || 230;
  const fs = 12;
  const padR = 40, padT = 8, padB = 26;
  const pw = W - padR, ph = H - padT - padB;
  const n = buckets.length;
  const slot = pw / n;
  const bw = Math.max(2, slot * (n > 20 ? 0.62 : 0.56));
  const y = (v) => padT + (1 - v) * ph;

  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Daily completion chart">`;
  for (const v of [1, 0.5, 0]) {
    s += `<line class="grid${v === 0 ? ' base' : ''}" x1="0" x2="${pw}" y1="${y(v)}" y2="${y(v)}"/>`;
    s += `<text x="${pw + 6}" y="${y(v) + fs * 0.35}">${v * 100}%</text>`;
  }
  buckets.forEach((b, i) => {
    const x = i * slot + (slot - bw) / 2;
    const lbl = axisLabel(b, i, buckets);
    if (lbl) s += `<text x="${range === 'M' || range === '6M' ? i * slot + 1 : x + bw / 2}" y="${H - 6}" text-anchor="${range === 'M' || range === '6M' ? 'start' : 'middle'}">${lbl}</text>`;
    if (b.value == null) return;
    const delay = animate ? `style="animation-delay:${Math.min(i * 12, 240)}ms"` : 'style="animation:none"';
    const cls = `bar${b.value === 0 ? ' zero' : ''}${i === selIdx ? ' sel' : ''}`;
    const r = Math.min(8, bw / 2);
    if (b.value === 0) {
      s += `<rect class="${cls}" x="${x}" y="${y(0) - 3}" width="${bw}" height="3" rx="1.5" ${delay}/>`;
      return;
    }
    // On the day at the bottom, done later stacked on top; only the top piece is rounded.
    const onH = b.on * ph;
    const lateH = b.late * ph;
    s += `<g class="${cls}" ${delay}>`;
    if (lateH > 0.5) {
      s += `<path class="seg-late" d="${barPath(x, y(b.value), bw, lateH, r)}"/>`;
      if (onH > 0.5) s += `<rect class="seg-on" x="${x}" y="${y(b.on)}" width="${bw}" height="${onH}"/>`;
    } else {
      s += `<path class="seg-on" d="${barPath(x, y(b.value), bw, onH, r)}"/>`;
    }
    s += `</g>`;
  });
  s += `</svg>`;
  chartEl.innerHTML = s;
  chartEl.classList.toggle('has-sel', selIdx != null);
}

function select(i) {
  if (i === selIdx) return;
  selIdx = i;
  updateSummary();
  $$('.bar', chartEl).forEach((el) => el.classList.remove('sel'));
  chartEl.classList.toggle('has-sel', i != null);
  if (i != null) drawChart(false);
}

let chartPtr = null;
const idxAt = (e) => {
  const r = chartEl.getBoundingClientRect();
  const pw = r.width - 40;
  const i = Math.floor(((e.clientX - r.left) / pw) * buckets.length);
  return i >= 0 && i < buckets.length ? i : null;
};

chartEl.addEventListener('pointerdown', (e) => {
  const i = idxAt(e);
  chartPtr = { id: e.pointerId, x: e.clientX, y: e.clientY, clear: i === selIdx, moved: false };
  if (i != null && buckets[i].value != null && i !== selIdx) { select(i); haptic(); }
});
chartEl.addEventListener('pointermove', (e) => {
  if (!chartPtr || e.pointerId !== chartPtr.id) return;
  if (Math.abs(e.clientX - chartPtr.x) > 6) chartPtr.moved = true;
  const i = idxAt(e);
  if (i != null && buckets[i].value != null && i !== selIdx) { select(i); haptic(); }
});
chartEl.addEventListener('pointerup', (e) => {
  if (!chartPtr) return;
  const i = idxAt(e);
  if (chartPtr.clear && !chartPtr.moved) select(null);
  else if (i == null || buckets[i].value == null) { if (!chartPtr.moved) select(null); }
  chartPtr = null;
});
chartEl.addEventListener('pointercancel', () => { chartPtr = null; });

initSegmented($('#range'), (v) => { range = v; selIdx = null; renderStats(); });

/* ================= Lifecycle ================= */
let lastToday = dayKey(today());

function checkDayChange() {
  const k = dayKey(today());
  if (k === lastToday) return;
  const wasOnToday = dayKey(current) === lastToday;
  lastToday = k;
  if (wasOnToday) current = today();
  renderAll();
}

document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkDayChange(); });
setInterval(checkDayChange, 60 * 1000);

let resizeT;
addEventListener('resize', () => {
  clearTimeout(resizeT);
  resizeT = setTimeout(() => { if (openSheetEl === sheets.stats) drawChart(false); onScroll(); }, 120);
  if (!raf) { pos = 0; paint(); }
});

addEventListener('storage', (e) => {
  if (e.key !== STORE_KEY) return;
  state = load();
  applySettings();
  renderAll();
});

applySettings();
renderAll();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
