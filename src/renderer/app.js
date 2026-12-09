'use strict';

/* ============================================================
   Nova Launcher — renderer
   ============================================================ */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const state = {
  cfg: null,
  installed: [],
  java: [],
  launch: { status: 'idle', message: 'Готов к запуску' },
  manifest: null,
  manifestLoading: false,
  page: 'home',
  filter: 'release',
  search: '',
  loaderType: 'vanilla',
  previews: {},
  skins: {},
  logs: { game: [], launcher: [], installer: [] },
  channel: 'game',
  unread: { game: false, launcher: false, installer: false },
  consoleCollapsed: false,
  busy: false,
  versionLimit: 150,
  mods: {
    hits: [],
    total: 0,
    offset: 0,
    limit: 20,
    loading: false,
    initialized: false,
    reqId: 0,
    mc: '',
    loader: 'fabric',
    installed: [],
  },
};

const ICONS = {
  play: '<svg viewBox="0 0 24 24"><path d="M8 5.2v13.6L19 12Z" fill="currentColor" stroke="none"/></svg>',
  cube: '<svg viewBox="0 0 24 24"><path d="M12 3 20 7.5v9L12 21 4 16.5v-9Z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/></svg>',
  download: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7.5 11.5 12 16l4.5-4.5M5 19.5h14"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M5 7h14M9 7V5h6v2M7 7l1 13h8l1-13"/></svg>',
  refresh: '<svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 4v4.5h-4.5"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  spark: '<svg viewBox="0 0 24 24"><path d="M12 3v4M12 17v4M4.5 12h-3M22.5 12h-3M6.7 6.7 4.6 4.6M19.4 19.4l-2.1-2.1M17.3 6.7l2.1-2.1M4.6 19.4l2.1-2.1"/></svg>',
};

/* ─────────────────────────── утилиты ─────────────────────────── */

function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('ru-RU', { day: '2-digit', month: 'short', year: 'numeric' });
}

function fmtMb(mb) {
  const n = Number(mb) || 0;
  return n >= 1024 ? `${(n / 1024).toFixed(n % 1024 ? 1 : 0)} ГБ` : `${n} МБ`;
}

function timeAgo(ts) {
  if (!ts) return 'ещё не запускался';
  const diff = Date.now() - Number(ts);
  if (diff < 60000) return 'только что';
  const mins = Math.round(diff / 60000);
  if (mins < 60) return `${mins} мин назад`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} ч назад`;
  return `${Math.round(hours / 24)} дн назад`;
}

function shortPath(p, max = 34) {
  const s = String(p || '');
  return s.length > max ? '…' + s.slice(-max) : s;
}

let toastId = 0;
function toast(message, type = 'info', ms = 4200) {
  const root = $('#toasts');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.dataset.id = String(++toastId);
  el.innerHTML = `<span class="t-dot"></span><div class="t-body">${esc(message)}</div>`;
  root.appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity .2s, transform .2s';
    el.style.opacity = '0';
    el.style.transform = 'translateX(12px)';
    setTimeout(() => el.remove(), 220);
  }, ms);
}

function activeProfile() {
  if (!state.cfg) return null;
  return state.cfg.profiles.find((p) => p.id === state.cfg.lastProfileId) || state.cfg.profiles[0] || null;
}

function loaderLabel(loader) {
  if (!loader || loader.type === 'vanilla' || !loader.type) return 'Vanilla';
  const names = { fabric: 'Fabric', forge: 'Forge', neoforge: 'NeoForge' };
  return `${names[loader.type] || loader.type}${loader.loaderVersion ? ' ' + loader.loaderVersion : ''}`;
}

/* ─────────────────────────── скины ─────────────────────────── */

const imageCache = new Map();

function loadImage(src) {
  if (imageCache.has(src)) return Promise.resolve(imageCache.get(src));
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      imageCache.set(src, img);
      resolve(img);
    };
    img.onerror = () => reject(new Error('Не удалось загрузить скин'));
    img.src = src;
  });
}

function drawPlaceholder(canvas) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  const u = Math.min(W / 20, H / 36);
  const ox = (W - 16 * u) / 2;
  const oy = (H - 32 * u) / 2;
  ctx.fillStyle = '#243040';
  const rect = (x, y, w, h, r = 2) => {
    ctx.beginPath();
    ctx.roundRect(ox + x * u, oy + y * u, w * u, h * u, r);
    ctx.fill();
  };
  rect(4, 0, 8, 8, 2);
  rect(4, 8, 8, 12, 1);
  rect(0, 8, 4, 12, 1);
  rect(12, 8, 4, 12, 1);
  rect(4, 20, 4, 12, 1);
  rect(8, 20, 4, 12, 1);
}

function drawHead(canvas, skin) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!skin || !skin.dataUrl) {
    ctx.fillStyle = '#243040';
    ctx.fillRect(6, 6, canvas.width - 12, canvas.height - 12);
    return;
  }
  loadImage(skin.dataUrl)
    .then((img) => {
      const scale = img.width / 64;
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 8 * scale, 8 * scale, 8 * scale, 8 * scale, 0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 40 * scale, 8 * scale, 8 * scale, 8 * scale, 0, 0, canvas.width, canvas.height);
    })
    .catch(() => {});
}

function drawSkin(canvas, skin) {
  if (!canvas) return;
  if (!skin || !skin.dataUrl) {
    drawPlaceholder(canvas);
    return;
  }
  loadImage(skin.dataUrl)
    .then((img) => {
      const ctx = canvas.getContext('2d');
      const W = canvas.width;
      const H = canvas.height;
      ctx.clearRect(0, 0, W, H);
      ctx.imageSmoothingEnabled = false;

      const u = Math.min(W / 17.5, H / 35);
      const ox = (W - 16 * u) / 2;
      const oy = (H - 32 * u) / 2;
      const s = img.width / 64;
      const legacy = img.height < 40;

      const draw = (sx, sy, sw, sh, dx, dy, dw, dh, flip = false) => {
        if (flip) {
          ctx.save();
          ctx.translate(ox + (dx + dw) * u, oy + dy * u);
          ctx.scale(-1, 1);
          ctx.drawImage(img, sx * s, sy * s, sw * s, sh * s, 0, 0, dw * u, dh * u);
          ctx.restore();
        } else {
          ctx.drawImage(img, sx * s, sy * s, sw * s, sh * s, ox + dx * u, oy + dy * u, dw * u, dh * u);
        }
      };

      // тень
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = '#000';
      ctx.beginPath();
      ctx.ellipse(W / 2, oy + 32.6 * u, 7 * u, 0.9 * u, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;

      // задние конечности (для объёма)
      ctx.globalAlpha = 0.9;

      // правая рука / нога (вид слева)
      draw(44, 20, 4, 12, 0, 8, 4, 12);
      draw(4, 20, 4, 12, 4, 20, 4, 12);

      // тело
      draw(20, 20, 8, 12, 4, 8, 8, 12);

      // левая рука / нога
      if (legacy) {
        draw(44, 20, 4, 12, 12, 8, 4, 12, true);
        draw(4, 20, 4, 12, 8, 20, 4, 12, true);
      } else {
        draw(36, 52, 4, 12, 12, 8, 4, 12);
        draw(20, 52, 4, 12, 8, 20, 4, 12);
      }

      // голова
      draw(8, 8, 8, 8, 4, 0, 8, 8);

      // оверлеи (второй слой)
      ctx.globalAlpha = 1;
      if (!legacy) {
        draw(20, 36, 8, 12, 4, 8, 8, 12);
        draw(44, 36, 4, 12, 0, 8, 4, 12);
        draw(52, 52, 4, 12, 12, 8, 4, 12);
        draw(4, 36, 4, 12, 4, 20, 4, 12);
        draw(4, 52, 4, 12, 8, 20, 4, 12);
      }
      draw(40, 8, 8, 8, 4, 0, 8, 8);
    })
    .catch(() => drawPlaceholder(canvas));
}

async function ensurePreview(profile, force = false) {
  if (!profile) return null;
  const key =
    profile.skin && profile.skin.mode === 'file'
      ? 'file:' + profile.skin.file
      : 'nick:' + ((profile.skin && profile.skin.nick) || profile.nick);
  const cached = state.previews[profile.id];
  if (!force && cached && cached.key === key) return cached.data;
  try {
    const data = await api.skinPreview(profile.id, force);
    state.previews[profile.id] = { key, data };
    return data;
  } catch (err) {
    state.previews[profile.id] = { key, data: { error: err.message } };
    return { error: err.message };
  }
}

/* ─────────────────────────── прогресс ─────────────────────────── */

let taskHideTimer = null;
function setTask(label, percent, detail) {
  const bar = $('#taskbar');
  if (percent < 0) {
    clearTimeout(taskHideTimer);
    taskHideTimer = setTimeout(() => bar.classList.add('hidden'), 400);
    $('#console-stat').textContent = '';
    return;
  }
  clearTimeout(taskHideTimer);
  bar.classList.remove('hidden');
  $('#taskbar-label').textContent = label || 'Загрузка…';
  $('#taskbar-pct').textContent = `${Math.round(percent)}%`;
  $('#taskbar-fill').style.width = `${Math.max(0, Math.min(100, percent))}%`;
  $('#taskbar-detail').textContent = detail || '';
  $('#console-stat').textContent = `${label} ${Math.round(percent)}%`;
}

/* ─────────────────────────── логи ─────────────────────────── */

function logTime(ts) {
  return new Date(ts).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function pushLog(entry) {
  const ch = state.logs[entry.channel] ? entry.channel : 'launcher';
  state.logs[ch].push(entry);
  if (state.logs[ch].length > 3000) state.logs[ch].splice(0, state.logs[ch].length - 3000);

  if (state.channel === ch) {
    appendLogLine(entry);
  } else {
    state.unread[ch] = true;
    markTabs();
  }
}

function appendLogLine(entry) {
  const body = $('#console-body');
  const empty = body.querySelector('.console-empty');
  if (empty) empty.remove();

  const nearBottom = body.scrollTop + body.clientHeight >= body.scrollHeight - 40;
  const line = document.createElement('div');
  line.className = `log-line ${entry.level || ''}`;
  line.innerHTML = `<span class="log-time">${logTime(entry.time)}</span>${esc(entry.text)}`;
  body.appendChild(line);
  while (body.childElementCount > 2000) body.firstElementChild.remove();
  if (nearBottom) body.scrollTop = body.scrollHeight;
}

function renderConsole() {
  const body = $('#console-body');
  const items = state.logs[state.channel] || [];
  if (!items.length) {
    body.innerHTML = '<div class="console-empty">Пока пусто…</div>';
    return;
  }
  const frag = document.createDocumentFragment();
  for (const entry of items.slice(-1500)) {
    const line = document.createElement('div');
    line.className = `log-line ${entry.level || ''}`;
    line.innerHTML = `<span class="log-time">${logTime(entry.time)}</span>${esc(entry.text)}`;
    frag.appendChild(line);
  }
  body.innerHTML = '';
  body.appendChild(frag);
  body.scrollTop = body.scrollHeight;
}

function markTabs() {
  $$('#console-tabs .tab').forEach((tab) => {
    tab.classList.toggle('has-new', Boolean(state.unread[tab.dataset.ch]));
  });
}

function switchChannel(ch) {
  state.channel = ch;
  state.unread[ch] = false;
  $$('#console-tabs .tab').forEach((t) => t.classList.toggle('active', t.dataset.ch === ch));
  markTabs();
  renderConsole();
}

function setConsoleCollapsed(collapsed) {
  state.consoleCollapsed = collapsed;
  $('#console').classList.toggle('collapsed', collapsed);
  $('#console-fold').innerHTML = collapsed
    ? '<svg viewBox="0 0 24 24"><path d="m7 10 5 5 5-5"/></svg>'
    : '<svg viewBox="0 0 24 24"><path d="m7 14 5-5 5 5"/></svg>';
  if (!collapsed) renderConsole();
}

/* ─────────────────────────── навигация ─────────────────────────── */

function nav(page) {
  state.page = page;
  $$('.nav-item[data-page]').forEach((b) => b.classList.toggle('active', b.dataset.page === page));
  $$('.page').forEach((p) => p.classList.toggle('active', p.dataset.page === page));
  api.saveConfig({ lastPage: page }).catch(() => {});
  if (page === 'versions') {
    loadManifest();
    renderVersions();
  }
  if (page === 'skins') renderSkinsPage();
  if (page === 'mods') renderModsPage();
}

/* ─────────────────────────── главная ─────────────────────────── */

function renderHome() {
  const profile = activeProfile();
  if (!profile) return;
  const installedIds = new Set(state.installed.map((v) => v.id));
  const version = state.installed.find((v) => v.id === profile.versionId);
  const isInstalled = profile.versionId && installedIds.has(profile.versionId);
  const preview = state.previews[profile.id] ? state.previews[profile.id].data : null;

  $('#hero-name').textContent = profile.name || 'Профиль';
  $('#hero-nick').value = profile.nick || '';

  const chips = [];
  if (profile.versionId) {
    const loaderBadge = profile.loader && profile.loader.type !== 'vanilla'
      ? `<span class="chip accent">${esc(loaderLabel(profile.loader))}</span>`
      : '';
    chips.push(`<span class="chip">${ICONS.cube.replace('<svg', '<svg width="13" height="13"')}${esc(profile.versionId)}</span>`);
    if (loaderBadge) chips.push(loaderBadge);
    if (!isInstalled) chips.push('<span class="chip warn">не установлена</span>');
  } else {
    chips.push('<span class="chip warn">версия не выбрана</span>');
  }
  $('#hero-chips').innerHTML = chips.join('');

  const mem = profile.memoryMb || state.cfg.memoryMb;
  $('#hero-stats').innerHTML = `
    <div class="stat"><b>${esc(profile.versionId || '—')}</b><span>версия</span></div>
    <div class="stat"><b>${fmtMb(mem)}</b><span>память</span></div>
    <div class="stat"><b>${esc(timeAgo(profile.lastPlayed))}</b><span>последний запуск</span></div>`;

  drawSkin($('#hero-skin'), preview);
  renderAvatar(profile.id, preview);

  const btn = $('#btn-play');
  const running = state.launch.status === 'running';
  const preparing = state.launch.status === 'preparing';
  btn.classList.toggle('running', running);
  btn.disabled = state.busy || preparing;
  $('#btn-play-label').textContent = running ? 'Остановить' : preparing ? 'Запуск…' : 'Играть';
  btn.querySelector('svg').innerHTML = running
    ? '<rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor" stroke="none"/>'
    : '<path d="M8 5.2v13.6L19 12Z" fill="currentColor" stroke="none"/>';

  const st = $('#launch-status');
  st.textContent = state.launch.message || 'Готов к запуску';
  st.className = 'launch-status ' + (
    state.launch.status === 'running' ? 'ok' : state.launch.status === 'error' ? 'err' : preparing ? 'busy' : ''
  );

  renderProfileList();
  renderInstalledMini();
}

function renderAvatar(profileId, preview) {
  const canvas = document.querySelector(`canvas[data-avatar="${profileId}"]`);
  if (canvas) drawHead(canvas, preview);
}

function renderProfileList() {
  const list = $('#profile-list');
  const active = activeProfile();
  if (!state.cfg.profiles.length) {
    list.innerHTML = '<div class="empty">Нет профилей</div>';
    return;
  }
  list.innerHTML = state.cfg.profiles
    .map((p) => {
      const version = p.versionId || 'версия не выбрана';
      const loader = p.loader && p.loader.type !== 'vanilla' ? ` · ${loaderLabel(p.loader)}` : '';
      return `
      <div class="profile-item ${p.id === active.id ? 'active' : ''}" data-profile="${p.id}">
        <canvas class="avatar" width="64" height="64" data-avatar="${p.id}"></canvas>
        <div class="pi-main">
          <div class="pi-name">${esc(p.name)}</div>
          <div class="pi-sub">${esc(version)}${esc(loader)}</div>
        </div>
        <button class="icon-btn danger pi-del" data-del-profile="${p.id}" title="Удалить">${ICONS.trash}</button>
      </div>`;
    })
    .join('');

  for (const p of state.cfg.profiles) {
    const cached = state.previews[p.id];
    if (cached) renderAvatar(p.id, cached.data);
    else ensurePreview(p).then((data) => {
      renderAvatar(p.id, data);
      if (p.id === active.id) drawSkin($('#hero-skin'), data);
    });
  }
}

function renderInstalledMini() {
  const list = $('#home-installed');
  if (!state.installed.length) {
    list.innerHTML = '<div class="empty">Версии ещё не установлены</div>';
    return;
  }
  list.innerHTML = state.installed
    .slice(0, 6)
    .map((v) => {
      const mod = v.inheritsFrom ? 'mod' : v.type === 'snapshot' ? 'snapshot' : 'release';
      return `<div class="mini-item" data-play-version="${esc(v.id)}">
        <span class="mi-dot" style="background:${mod === 'mod' ? '#b482ff' : mod === 'snapshot' ? '#6cb6ff' : '#3ddc84'}"></span>
        <span>${esc(v.id)}</span>
        <span class="mi-type">${esc(mod === 'mod' ? 'mod' : v.type)}</span>
      </div>`;
    })
    .join('');
}

async function onNickSave() {
  const profile = activeProfile();
  if (!profile) return;
  const nick = ($('#hero-nick').value || '').trim().slice(0, 16);
  if (!nick) return toast('Ник не может быть пустым', 'warn');
  const updated = await api.saveProfile({ id: profile.id, nick, skin: { ...profile.skin, mode: profile.skin.mode === 'file' ? 'file' : 'auto' } });
  state.cfg = await api.saveConfig({});
  const idx = state.cfg.profiles.findIndex((p) => p.id === updated.id);
  if (idx >= 0) state.cfg.profiles[idx] = updated;
  delete state.previews[profile.id];
  await ensurePreview(updated, true);
  renderHome();
  toast('Ник сохранён', 'ok', 2000);
}

async function onPlay() {
  const profile = activeProfile();
  if (!profile) return;
  if (state.launch.status === 'running') {
    await api.kill();
    return;
  }
  if (!profile.versionId) {
    nav('versions');
    toast('Сначала выберите и установите версию', 'warn');
    return;
  }
  if (!state.installed.some((v) => v.id === profile.versionId)) {
    nav('versions');
    toast('Версия не установлена — установите её во вкладке «Версии»', 'warn');
    return;
  }
  state.busy = true;
  renderHome();
  try {
    await api.play(profile.id);
  } catch (err) {
    toast(err.message, 'err', 7000);
    pushLog({ channel: 'launcher', level: 'err', text: err.message, time: Date.now() });
  } finally {
    state.busy = false;
    renderHome();
  }
}

/* ─────────────────────────── версии ─────────────────────────── */

async function loadManifest(force = false) {
  if (state.manifest && !force) return state.manifest;
  if (state.manifestLoading) return null;
  state.manifestLoading = true;
  try {
    state.manifest = await api.manifest();
  } catch (err) {
    toast('Не удалось получить список версий: ' + err.message, 'err', 6000);
    state.manifest = { versions: [] };
  } finally {
    state.manifestLoading = false;
    if (state.page === 'versions') renderVersions();
  }
  return state.manifest;
}

function versionRows() {
  const installedIds = new Set(state.installed.map((v) => v.id));
  const loaderMods = state.installed.filter((v) => v.inheritsFrom);
  const query = state.search.trim().toLowerCase();
  const out = [];

  const vanilla = (state.manifest && state.manifest.versions) || [];
  for (const v of vanilla) {
    if (state.filter === 'installed' && !installedIds.has(v.id)) continue;
    if (state.filter === 'release' && v.type !== 'release') continue;
    if (state.filter === 'snapshot' && v.type !== 'snapshot') continue;
    if (query && !v.id.toLowerCase().includes(query)) continue;
    out.push({ ...v, installed: installedIds.has(v.id), mod: false });
  }
  if (state.filter === 'installed' || state.filter === 'all') {
    for (const v of loaderMods) {
      if (installedIds.has(v.id) && vanilla.some((x) => x.id === v.id)) continue;
      if (query && !v.id.toLowerCase().includes(query)) continue;
      out.push({
        id: v.id,
        type: 'mod',
        releaseTime: v.releaseTime,
        installed: true,
        mod: true,
        inheritsFrom: v.inheritsFrom,
      });
    }
  }
  return out;
}

function renderVersions() {
  const list = $('#version-list');
  if (!state.manifest) {
    list.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>';
    loadManifest();
    return;
  }
  const rows = versionRows();
  if (!rows.length) {
    list.innerHTML = '<div class="empty" style="padding:40px 0">Ничего не найдено</div>';
    return;
  }
  const shown = rows.slice(0, state.versionLimit);
  const html = shown.map((v) => {
    const isMod = v.mod || /fabric|forge|neoforge|quilt/i.test(v.id);
    const typeLabel = isMod ? 'сборка' : v.type === 'snapshot' ? 'снапшот' : v.type === 'release' ? 'релиз' : v.type;
    const badgeClass = isMod ? 'mod' : v.type === 'snapshot' ? 'snap' : v.type === 'release' ? 'rel' : '';
    const loaderNames = { fabric: 'Fabric', forge: 'Forge', neoforge: 'NeoForge' };
    const addLoader = !isMod && v.installed && state.loaderType !== 'vanilla'
      ? `<button class="btn ghost" data-act="loader" data-id="${esc(v.id)}">+ ${loaderNames[state.loaderType] || ''}</button>`
      : '';
    const actions = v.installed
      ? `${addLoader}<button class="btn soft" data-act="play" data-id="${esc(v.id)}">Играть</button>
         <button class="icon-btn danger" data-act="delete" data-id="${esc(v.id)}" title="Удалить">${ICONS.trash}</button>`
      : `<button class="btn primary" data-act="install" data-id="${esc(v.id)}">${ICONS.download.replace('<svg', '<svg width="15" height="15"')} ${state.loaderType === 'vanilla' ? 'Установить' : 'Установить ' + (loaderNames[state.loaderType] || '')}</button>`;
    return `<div class="version-row">
      <div class="vr-icon">${ICONS.cube}</div>
      <div class="vr-main">
        <div class="vr-id">${esc(v.id)} <span class="badge ${badgeClass}">${esc(typeLabel)}</span>${v.installed ? '<span class="badge subtle">установлена</span>' : ''}</div>
        <div class="vr-sub"><span>${esc(fmtDate(v.releaseTime))}</span>${v.inheritsFrom ? `<span>на базе ${esc(v.inheritsFrom)}</span>` : ''}</div>
      </div>
      <div class="vr-actions">${actions}</div>
    </div>`;
  }).join('');
  list.innerHTML = html + (rows.length > shown.length
    ? `<button class="btn ghost block" id="version-more">Показать ещё ${Math.min(150, rows.length - shown.length)}</button>`
    : '');
}

async function refreshInstalled() {
  state.installed = await api.installed();
  renderInstalledMini();
  renderHome();
}

async function doInstall(mc) {
  const type = state.loaderType;
  if (type === 'vanilla') {
    if (state.busy) return;
    state.busy = true;
    try {
      toast(`Установка Minecraft ${mc}…`, 'info', 3000);
      await api.install({ mc });
      await refreshInstalled();
      toast(`Minecraft ${mc} установлен`, 'ok');
      const p = activeProfile();
      if (p && !p.versionId) await selectVersionForProfile(mc, { type: 'vanilla', loaderVersion: '' });
    } catch (err) {
      toast('Ошибка установки: ' + err.message, 'err', 8000);
    } finally {
      state.busy = false;
      renderVersions();
      renderHome();
    }
  } else {
    openLoaderModal(mc, type);
  }
}

async function selectVersionForProfile(id, loader) {
  const profile = activeProfile();
  if (!profile) return;
  const updated = await api.saveProfile({ id: profile.id, versionId: id, loader });
  const idx = state.cfg.profiles.findIndex((p) => p.id === updated.id);
  if (idx >= 0) state.cfg.profiles[idx] = updated;
  renderHome();
}

async function playVersion(id) {
  const isMod = state.installed.find((v) => v.id === id && v.inheritsFrom);
  let loader = { type: 'vanilla', loaderVersion: '' };
  if (isMod) {
    const lower = id.toLowerCase();
    loader = {
      type: lower.includes('neoforge') ? 'neoforge' : lower.includes('fabric') ? 'fabric' : 'forge',
      loaderVersion: '',
    };
  }
  await selectVersionForProfile(id, loader);
  nav('home');
  await onPlay();
}

function openLoaderModal(mc, type) {
  const names = { fabric: 'Fabric', forge: 'Forge', neoforge: 'NeoForge' };
  const modal = openModal({
    title: `${names[type] || type} для Minecraft ${mc}`,
    body: '<div style="display:flex;align-items:center;gap:10px;color:#8b98a9"><span class="spinner"></span> Загружаю список версий…</div>',
    foot: '<button class="btn ghost" data-close>Отмена</button><button class="btn primary" id="loader-install" disabled>Установить</button>',
  });

  let selected = null;
  api
    .loaders({ type, mc })
    .then((list) => {
      if (!list.length) {
        modal.setBody(`<p class="muted">Для Minecraft ${esc(mc)} нет версий ${esc(names[type] || type)}.</p>`);
        return;
      }
      const options = list.slice(0, 400);
      modal.setBody(`
        <input id="loader-search" placeholder="Поиск версии загрузчика…" style="margin-bottom:12px" />
        <div id="loader-options" style="max-height:320px;overflow:auto"></div>
      `);
      const renderOptions = (q = '') => {
        const filtered = options.filter((o) => o.version.toLowerCase().includes(q.toLowerCase()));
        $('#loader-options').innerHTML = filtered
          .slice(0, 120)
          .map(
            (o) => `<div class="loader-option ${selected === o.version ? 'sel' : ''}" data-v="${esc(o.version)}">
              <span class="lo-v">${esc(o.version)}</span>
              <span class="lo-meta">${o.stable ? 'stable' : ''}</span>
            </div>`
          )
          .join('') || '<div class="empty">Нет совпадений</div>';
      };
      renderOptions();
      $('#loader-search').addEventListener('input', (e) => renderOptions(e.target.value));
      $('#loader-options').addEventListener('click', (e) => {
        const item = e.target.closest('.loader-option');
        if (!item) return;
        selected = item.dataset.v;
        $$('#loader-options .loader-option').forEach((el) => el.classList.toggle('sel', el === item));
        $('#loader-install').disabled = false;
      });
      selected = (options.find((o) => o.stable) || options[0]).version;
      $('#loader-install').disabled = false;
      renderOptions();
    })
    .catch((err) => modal.setBody(`<p class="muted" style="color:#ff8a8a">${esc(err.message)}</p>`));

  modal.el.querySelector('#loader-install').addEventListener('click', async (e) => {
    if (!selected) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> Установка…';
    try {
      const res = await api.installLoader({ type, mc, loaderVersion: selected });
      modal.close();
      await refreshInstalled();
      toast(`Установлено: ${res.id}`, 'ok');
      await selectVersionForProfile(res.id, { type, loaderVersion: selected });
      renderVersions();
    } catch (err) {
      btn.disabled = false;
      btn.textContent = 'Установить';
      toast('Ошибка установки: ' + err.message, 'err', 8000);
    }
  });
}

function openProfileEditor(profile) {
  const p = profile || {
    id: '',
    name: 'Новый профиль',
    nick: 'Steve',
    versionId: '',
    loader: { type: 'vanilla', loaderVersion: '' },
    memoryMb: null,
    skin: { mode: 'auto', file: '', nick: '' },
  };
  const options = state.installed
    .map((v) => `<option value="${esc(v.id)}" ${v.id === p.versionId ? 'selected' : ''}>${esc(v.id)}${v.inheritsFrom ? ' (мод)' : ''}</option>`)
    .join('');

  const modal = openModal({
    title: profile ? 'Профиль' : 'Новый профиль',
    body: `
      <div class="form-row"><label>Название</label><input id="pf-name" value="${esc(p.name)}" maxlength="40" /></div>
      <div class="form-row"><label>Ник (offline)</label><input id="pf-nick" value="${esc(p.nick)}" maxlength="16" /></div>
      <div class="form-row"><label>Версия</label>
        <select id="pf-version"><option value="">— не выбрана —</option>${options}</select>
      </div>
      <div class="form-row"><label>Память профиля (МБ, пусто — общая)</label><input id="pf-mem" type="number" min="512" max="32768" value="${p.memoryMb || ''}" /></div>
      <div class="hint">Профилей может быть сколько угодно: разные ники и версии для разных случаев.</div>
    `,
    foot: `<button class="btn ghost" data-close>Отмена</button><button class="btn primary" id="pf-save">Сохранить</button>`,
  });

  modal.el.querySelector('#pf-save').addEventListener('click', async () => {
    const name = modal.el.querySelector('#pf-name').value.trim() || 'Профиль';
    const nick = modal.el.querySelector('#pf-nick').value.trim().slice(0, 16) || 'Steve';
    const versionId = modal.el.querySelector('#pf-version').value;
    const memRaw = modal.el.querySelector('#pf-mem').value;
    const memoryMb = memRaw ? Number(memRaw) : null;

    const installed = state.installed.find((v) => v.id === versionId);
    let loader = p.loader || { type: 'vanilla', loaderVersion: '' };
    if (installed && installed.inheritsFrom) {
      const lower = versionId.toLowerCase();
      loader = {
        type: lower.includes('neoforge') ? 'neoforge' : lower.includes('fabric') ? 'fabric' : 'forge',
        loaderVersion: p.loader && p.loader.loaderVersion ? p.loader.loaderVersion : '',
      };
    } else if (!installed || !installed.inheritsFrom) {
      loader = { type: 'vanilla', loaderVersion: '' };
    }

    try {
      const saved = await api.saveProfile({
        ...p,
        name,
        nick,
        versionId,
        memoryMb,
        loader,
      });
      const fresh = await api.getState();
      state.cfg = fresh.config;
      state.previews = {};
      modal.close();
      renderHome();
      if (state.page === 'skins') renderSkinsPage();
      toast('Профиль сохранён', 'ok', 2200);
      ensureAllPreviews();
    } catch (err) {
      toast(err.message, 'err');
    }
  });
}

function ensureAllPreviews() {
  for (const p of state.cfg.profiles) {
    if (!state.previews[p.id]) ensurePreview(p);
  }
  const active = activeProfile();
  if (!active) return;
  ensurePreview(active).then((data) => {
    drawSkin($('#hero-skin'), data);
    renderAvatar(active.id, data);
    if (state.page === 'skins') drawSkin($('#skin-preview'), data);
  });
}

/* ─────────────────────────── скины ─────────────────────────── */

async function renderSkinsPage() {
  const profile = activeProfile();
  if (!profile) return;
  const data = state.previews[profile.id] ? state.previews[profile.id].data : await ensurePreview(profile);
  drawSkin($('#skin-preview'), data);
  $('#skin-nick').value = (profile.skin && profile.skin.nick) || profile.nick || '';
  const mode = (profile.skin && profile.skin.mode) || 'auto';
  $('#skin-source').innerHTML =
    mode === 'file'
      ? '<span class="chip accent">файл PNG</span>'
      : `<span class="chip">по нику: ${esc((profile.skin && profile.skin.nick) || profile.nick)}</span>`;
  const hint = $('#skin-hint');
  if (data && data.error) hint.textContent = 'Не удалось загрузить скин: ' + data.error;
  else hint.textContent = `Профиль: ${profile.name} · ${profile.nick}`;
}

async function applySkinResult(res) {
  if (!res) return;
  const idx = state.cfg.profiles.findIndex((p) => p.id === res.profile.id);
  if (idx >= 0) state.cfg.profiles[idx] = res.profile;
  state.previews[res.profile.id] = { key: 'fresh', data: res.preview };
  drawSkin($('#skin-preview'), res.preview);
  drawSkin($('#hero-skin'), res.preview);
  renderAvatar(res.profile.id, res.preview);
  renderHome();
  renderSkinsPage();
  renderProfileList();
}

/* ─────────────────────────── настройки ─────────────────────────── */

function renderSettings() {
  const c = state.cfg;
  if (!c) return;
  $('#set-game-dir').value = c.gameDir || '';
  $('#set-memory').value = c.memoryMb || 4096;
  $('#mem-value').textContent = `${c.memoryMb} МБ`;
  $('#set-width').value = c.width || 1280;
  $('#set-height').value = c.height || 720;
  $('#set-fullscreen').checked = Boolean(c.fullscreen);
  $('#set-closeonlaunch').checked = Boolean(c.closeOnLaunch);
  $('#set-autojava').checked = Boolean(c.autoJava);
  $('#set-jvm').value = c.jvmArgs || '';
  renderJavaSelect();
}

function renderJavaSelect() {
  const c = state.cfg;
  const select = $('#set-java');
  const list = state.java.slice();
  const options = ['<option value="">Автоматически (рекомендуется)</option>'];
  for (const j of list) {
    options.push(
      `<option value="${esc(j.path)}">Java ${j.major} · ${esc(j.vendor)}${j.arch === 'x86' ? ' x86' : ''} — ${esc(shortPath(j.path, 46))}</option>`
    );
  }
  if (c.javaPath && !list.some((j) => j.path.toLowerCase() === String(c.javaPath).toLowerCase())) {
    options.push(`<option value="${esc(c.javaPath)}">Указана вручную — ${esc(shortPath(c.javaPath, 46))}</option>`);
  }
  select.innerHTML = options.join('');
  select.value = c.javaPath || '';
  $('#java-count').textContent = list.length ? `${list.length} найдено` : 'не найдена';
}

function renderJavaStatus() {
  const preferred = state.cfg && state.cfg.javaPath;
  const found = preferred || (state.java[0] && state.java[0].path);
  const dot = $('#java-dot');
  if (found) {
    dot.className = 'dot ok';
    const j = state.java.find((x) => x.path === found);
    $('#java-label').textContent = j ? `Java ${j.major} · ${j.vendor}` : 'Java указана';
  } else {
    dot.className = 'dot bad';
    $('#java-label').textContent = 'Java не найдена';
  }
  if (state.cfg) $('#game-dir-label').textContent = shortPath(state.cfg.gameDir, 26);
  $('#tb-version').textContent = 'v' + (state.appVersion || '1.0.0');
}

async function saveSettings() {
  const patch = {
    gameDir: $('#set-game-dir').value.trim(),
    memoryMb: Number($('#set-memory').value),
    width: Number($('#set-width').value) || 1280,
    height: Number($('#set-height').value) || 720,
    fullscreen: $('#set-fullscreen').checked,
    closeOnLaunch: $('#set-closeonlaunch').checked,
    autoJava: $('#set-autojava').checked,
    jvmArgs: $('#set-jvm').value.trim(),
    javaPath: $('#set-java').value,
  };
  try {
    state.cfg = await api.saveConfig(patch);
    state.installed = await api.installed();
    renderSettings();
    renderHome();
    renderJavaStatus();
    toast('Настройки сохранены', 'ok', 2200);
  } catch (err) {
    toast(err.message, 'err');
  }
}

/* ─────────────────────────── моды ─────────────────────────── */

const MOD_LOADER_NAMES = { fabric: 'Fabric', forge: 'Forge', neoforge: 'NeoForge', quilt: 'Quilt' };

function fmtCount(n) {
  const num = Number(n) || 0;
  if (num >= 1e9) return (num / 1e9).toFixed(1).replace('.0', '') + 'B';
  if (num >= 1e6) return (num / 1e6).toFixed(1).replace('.0', '') + 'M';
  if (num >= 1e3) return (num / 1e3).toFixed(1).replace('.0', '') + 'K';
  return String(num);
}

function baseGameVersion(profile) {
  if (!profile) return '';
  const inst = state.installed.find((v) => v.id === profile.versionId);
  return (inst && (inst.inheritsFrom || inst.id)) || profile.versionId || '';
}

function fillModFilters() {
  const profile = activeProfile();
  const base = baseGameVersion(profile);
  const mcSel = $('#mod-mc');
  const loaderSel = $('#mod-loader');
  if (!mcSel || !loaderSel) return;

  const ids = [];
  const seen = new Set();
  const add = (id) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    ids.push(id);
  };
  add(base);
  for (const v of state.installed) add(v.inheritsFrom || v.id);
  const manifest = state.manifest && state.manifest.versions;
  if (manifest) for (const v of manifest) if (v.type === 'release') add(v.id);

  const currentMc = mcSel.value;
  mcSel.innerHTML = ids.map((id) => `<option value="${esc(id)}">${esc(id)}</option>`).join('');
  mcSel.value = seen.has(currentMc) ? currentMc : base || ids[0] || '';

  const wantLoader = profile && profile.loader && profile.loader.type !== 'vanilla' ? profile.loader.type : 'fabric';
  if (!state.mods.initialized) loaderSel.value = wantLoader;
}

function renderInstalledMods() {
  const box = $('#mods-installed');
  const count = $('#mods-installed-count');
  if (!box) return;
  const list = state.mods.installed;
  if (count) count.textContent = String(list.length);
  if (!list.length) {
    box.innerHTML = '<div class="empty">В папке mods пока нет модов</div>';
    return;
  }
  box.innerHTML = list
    .map(
      (m) => `<span class="mod-chip ${m.disabled ? 'off' : ''}" title="${esc(m.file)}">
        <span class="mc-name">${esc(m.name)}</span>
        ${m.version ? `<span class="mc-ver">${esc(m.version)}</span>` : ''}
        <button data-toggle-mod="${esc(m.file)}" title="${m.disabled ? 'Включить' : 'Отключить'}">${m.disabled ? '○' : '●'}</button>
        <button data-del-mod="${esc(m.file)}" title="Удалить">×</button>
      </span>`
    )
    .join('');
}

async function refreshInstalledMods() {
  try {
    state.mods.installed = await api.modsInstalled();
  } catch {
    state.mods.installed = [];
  }
  renderInstalledMods();
}

async function renderModsPage() {
  fillModFilters();
  if (!state.mods.initialized) {
    state.mods.initialized = true;
    await Promise.all([refreshInstalledMods(), loadManifest().catch(() => {})]);
    fillModFilters();
    searchMods(true);
  } else {
    renderInstalledMods();
  }
}

let modsTimer = null;
function scheduleModsSearch() {
  clearTimeout(modsTimer);
  modsTimer = setTimeout(() => searchMods(true), 380);
}

async function searchMods(reset) {
  const s = state.mods;
  s.query = ($('#mod-search') && $('#mod-search').value.trim()) || '';
  s.mc = ($('#mod-mc') && $('#mod-mc').value) || '';
  s.loader = ($('#mod-loader') && $('#mod-loader').value) || '';
  if (reset) {
    s.offset = 0;
    s.hits = [];
  }
  s.loading = true;
  s.reqId += 1;
  const reqId = s.reqId;
  const list = $('#mods-list');
  if (reset && list) {
    list.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>';
  }
  renderModsStatus('Ищу моды на Modrinth…');
  try {
    const res = await api.modsSearch({
      query: s.query,
      mc: s.mc,
      loader: s.loader,
      offset: s.offset,
      limit: s.limit,
    });
    if (reqId !== s.reqId) return;
    s.hits = reset ? res.hits : s.hits.concat(res.hits);
    s.total = res.total;
    s.offset = s.hits.length;
  } catch (err) {
    if (reqId !== s.reqId) return;
    if (reset) s.hits = [];
    toast('Не удалось получить моды: ' + err.message, 'err', 7000);
  } finally {
    if (reqId === s.reqId) {
      s.loading = false;
      renderModHits();
    }
  }
}

function renderModsStatus(text) {
  const el = $('#mods-status');
  if (el) el.textContent = text || '';
}

function renderModHits() {
  const s = state.mods;
  const list = $('#mods-list');
  const more = $('#mods-more');
  if (!list) return;

  if (!s.hits.length) {
    list.innerHTML = '<div class="empty" style="grid-column:1/-1;padding:34px 0">Моды не найдены. Попробуйте другой запрос или версию.</div>';
  } else {
    list.innerHTML = s.hits
      .map((h) => {
        const loaders = (h.categories || []).filter((c) => MOD_LOADER_NAMES[c]).map((c) => MOD_LOADER_NAMES[c]);
        const tags = loaders
          .map((l) => `<span class="mod-tag accent">${esc(l)}</span>`)
          .concat((h.categories || []).filter((c) => !MOD_LOADER_NAMES[c]).slice(0, 3).map((c) => `<span class="mod-tag">${esc(c)}</span>`))
          .join('');
        const icon = h.icon
          ? `<img src="${esc(h.icon)}" alt="" loading="lazy" />`
          : ICONS.cube;
        return `<article class="mod-card" data-mod="${esc(h.id)}">
          <div class="mod-card-top">
            <div class="mod-icon">${icon}</div>
            <div class="mod-title">
              <div class="mod-name">${esc(h.title)}</div>
              <div class="mod-author">${esc(h.author)} · ${fmtCount(h.downloads)} загрузок</div>
            </div>
            <button class="btn soft sm" data-install-mod="${esc(h.id)}" data-mod-title="${esc(h.title)}">Установить</button>
          </div>
          <p class="mod-desc">${esc(h.description)}</p>
          <div class="mod-meta">${tags}</div>
        </article>`;
      })
      .join('');
  }

  if (more) more.classList.toggle('is-hidden', s.hits.length >= s.total || s.loading);
  renderModsStatus(
    s.hits.length
      ? `Найдено ${s.total.toLocaleString('ru-RU')} · показано ${s.hits.length}`
      : s.loading
      ? 'Ищу моды на Modrinth…'
      : 'Ничего не найдено'
  );
}

async function installModByProject(projectId, title) {
  const s = state.mods;
  try {
    toast(`Установка «${title}»…`, 'info', 2600);
    const res = await api.modsInstall({ projectId, mc: s.mc, loader: s.loader });
    await refreshInstalledMods();
    toast(`«${title}»: установлено файлов — ${res.files.length}`, 'ok', 5000);
  } catch (err) {
    toast('Не удалось установить мод: ' + err.message, 'err', 9000);
  }
}

async function installModVersion(projectId, versionId, title, btn) {
  const s = state.mods;
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Загрузка…';
  }
  try {
    const res = await api.modsInstall({ projectId, versionId, mc: s.mc, loader: s.loader });
    await refreshInstalledMods();
    if (btn) {
      btn.textContent = 'Установлено';
      btn.classList.remove('soft');
      btn.classList.add('soft');
    }
    toast(`«${title}» установлен (${res.files.length} файл(ов))`, 'ok', 5000);
  } catch (err) {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Установить';
    }
    toast('Не удалось установить мод: ' + err.message, 'err', 9000);
  }
}

async function openModVersions(hit) {
  const s = state.mods;
  const modal = openModal({
    title: hit.title,
    width: 760,
    body: '<div style="display:flex;align-items:center;gap:10px;color:#8b98a9"><span class="spinner"></span> Загружаю версии…</div>',
  });
  try {
    const list = await api.modsVersions({ projectId: hit.id, mc: s.mc, loader: s.loader });
    if (!list.length) {
      modal.setBody(
        `<p class="muted">Для ${esc(s.mc || 'выбранной версии')}${s.loader ? ' и ' + esc(MOD_LOADER_NAMES[s.loader] || s.loader) : ''} у этого мода нет версий.</p>`
      );
      return;
    }
    const rows = list
      .slice(0, 60)
      .map(
        (v) => `<div class="mod-ver-row">
          <div class="mod-ver-main">
            <div class="mod-ver-name">${esc(v.name || v.versionNumber)}</div>
            <div class="mod-ver-sub">${esc(v.gameVersions.slice(0, 4).join(', '))} · ${esc(v.loaders.join(', '))} · ${esc(fmtDate(v.date))}${v.file ? ' · ' + (v.file.size / 1048576).toFixed(1) + ' МБ' : ''}</div>
          </div>
          <button class="btn soft sm" data-install-version="${esc(v.id)}" data-ver-title="${esc(v.name || hit.title)}" ${v.file ? '' : 'disabled'}>Установить</button>
        </div>`
      )
      .join('');
    modal.setBody(
      `<p class="muted small" style="margin-bottom:12px">${esc(hit.description)}</p>${rows}`
    );
    modal.el.querySelectorAll('[data-install-version]').forEach((btn) => {
      btn.addEventListener('click', () =>
        installModVersion(hit.id, btn.dataset.installVersion, btn.dataset.verTitle, btn)
      );
    });
  } catch (err) {
    modal.setBody(`<p class="muted">Не удалось загрузить версии: ${esc(err.message)}</p>`);
  }
}

function bindMods() {
  const search = $('#mod-search');
  if (!search) return;
  search.addEventListener('input', scheduleModsSearch);
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      clearTimeout(modsTimer);
      searchMods(true);
    }
  });
  $('#mod-mc').addEventListener('change', () => searchMods(true));
  $('#mod-loader').addEventListener('change', () => searchMods(true));
  $('#mods-refresh-installed').addEventListener('click', refreshInstalledMods);
  $('#mods-more').addEventListener('click', () => searchMods(false));

  $('#mods-list').addEventListener('click', (e) => {
    const installBtn = e.target.closest('[data-install-mod]');
    if (installBtn) {
      e.stopPropagation();
      installModByProject(installBtn.dataset.installMod, installBtn.dataset.modTitle);
      return;
    }
    const card = e.target.closest('[data-mod]');
    if (!card) return;
    const hit = state.mods.hits.find((h) => h.id === card.dataset.mod);
    if (hit) openModVersions(hit);
  });

  $('#mods-installed').addEventListener('click', (e) => {
    const del = e.target.closest('[data-del-mod]');
    if (del) {
      const file = del.dataset.delMod;
      confirmDialog('Удалить мод?', `Файл «${file}» будет удалён из папки mods.`, async () => {
        try {
          await api.modsDelete({ file });
          await refreshInstalledMods();
          toast('Мод удалён', 'warn', 2500);
        } catch (err) {
          toast('Не удалось удалить: ' + err.message, 'err', 6000);
        }
      });
      return;
    }
    const toggle = e.target.closest('[data-toggle-mod]');
    if (toggle) {
      api
        .modsToggle({ file: toggle.dataset.toggleMod })
        .then(refreshInstalledMods)
        .catch((err) => toast('Не удалось переключить: ' + err.message, 'err', 6000));
    }
  });
}

/* ─────────────────────────── модальные окна ─────────────────────────── */

function openModal({ title, body, foot = '', width }) {
  const root = $('#modal-root');
  root.innerHTML = `
    <div class="modal-backdrop"></div>
    <div class="modal" ${width ? `style="width:min(${width}px, calc(100vw - 48px))"` : ''}>
      <div class="modal-head"><h3>${esc(title)}</h3><button class="icon-btn" data-close>${ICONS.x}</button></div>
      <div class="modal-body">${body}</div>
      ${foot ? `<div class="modal-foot">${foot}</div>` : ''}
    </div>`;
  root.classList.add('open');
  const close = () => {
    root.classList.remove('open');
    root.innerHTML = '';
  };
  root.querySelector('.modal-backdrop').addEventListener('click', close);
  $$('[data-close]', root).forEach((b) => b.addEventListener('click', close));
  return {
    el: root.querySelector('.modal'),
    close,
    setBody: (html) => {
      root.querySelector('.modal-body').innerHTML = html;
    },
  };
}

function confirmDialog(title, text, onConfirm, confirmLabel = 'Удалить') {
  const modal = openModal({
    title,
    body: `<p class="muted" style="line-height:1.6">${esc(text)}</p>`,
    foot: `<button class="btn ghost" data-close>Отмена</button><button class="btn" id="cf-ok" style="background:rgba(255,107,107,.16);border-color:rgba(255,107,107,.4);color:#ffb3b3">${esc(confirmLabel)}</button>`,
  });
  modal.el.querySelector('#cf-ok').addEventListener('click', async () => {
    modal.close();
    await onConfirm();
  });
}

/* ─────────────────────────── события ─────────────────────────── */

function bindChrome() {
  $('#tb-min').addEventListener('click', () => api.window.minimize());
  $('#tb-max').addEventListener('click', () => api.window.maximize());
  $('#tb-close').addEventListener('click', () => api.window.close());
}

function bindNav() {
  $$('.nav-item[data-page]').forEach((btn) => {
    btn.addEventListener('click', () => nav(btn.dataset.page));
  });
}

function bindHome() {
  $('#btn-play').addEventListener('click', onPlay);
  $('#hero-nick-save').addEventListener('click', onNickSave);
  $('#hero-nick').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') onNickSave();
  });
  $('#btn-edit-profile').addEventListener('click', () => openProfileEditor(activeProfile()));
  $('#btn-add-profile').addEventListener('click', () => openProfileEditor(null));
  $('#btn-goto-versions').addEventListener('click', () => nav('versions'));

  $('#profile-list').addEventListener('click', (e) => {
    const del = e.target.closest('[data-del-profile]');
    if (del) {
      e.stopPropagation();
      const id = del.dataset.delProfile;
      const p = state.cfg.profiles.find((x) => x.id === id);
      confirmDialog('Удалить профиль?', `Профиль «${p ? p.name : id}» будет удалён. Файлы игры останутся на месте.`, async () => {
        const active = await api.deleteProfile(id);
        state.cfg = await api.saveConfig({});
        delete state.previews[id];
        renderHome();
        toast('Профиль удалён', 'warn', 2200);
      });
      return;
    }
    const item = e.target.closest('[data-profile]');
    if (!item) return;
    const id = item.dataset.profile;
    api.saveConfig({ lastProfileId: id }).then((cfg) => {
      state.cfg = cfg;
      renderHome();
      ensureAllPreviews();
    });
  });

  $('#home-installed').addEventListener('click', (e) => {
    const item = e.target.closest('[data-play-version]');
    if (item) playVersion(item.dataset.playVersion);
  });
}

function bindVersions() {
  $('#version-search').addEventListener('input', (e) => {
    state.search = e.target.value;
    state.versionLimit = 150;
    renderVersions();
  });

  $('#version-filter').addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-item');
    if (!btn) return;
    state.filter = btn.dataset.filter;
    state.versionLimit = 150;
    $$('#version-filter .seg-item').forEach((b) => b.classList.toggle('active', b === btn));
    renderVersions();
  });

  $('#loader-type').addEventListener('change', (e) => {
    state.loaderType = e.target.value;
    renderVersions();
  });

  $('#version-list').addEventListener('click', async (e) => {
    const more = e.target.closest('#version-more');
    if (more) {
      state.versionLimit += 150;
      renderVersions();
      return;
    }
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const id = btn.dataset.id;
    const act = btn.dataset.act;
    if (act === 'install') return doInstall(id);
    if (act === 'loader') return openLoaderModal(id, state.loaderType);
    if (act === 'play') return playVersion(id);
    if (act === 'delete') {
      confirmDialog('Удалить версию?', `Папка versions/${id} и её файлы будут удалены.`, async () => {
        try {
          await api.removeVersion({ id });
          await refreshInstalled();
          renderVersions();
          toast('Версия удалена', 'warn', 2200);
        } catch (err) {
          toast(err.message, 'err');
        }
      });
    }
  });
}

function bindSkins() {
  $('#skin-nick-apply').addEventListener('click', async () => {
    const profile = activeProfile();
    const nick = ($('#skin-nick').value || '').trim();
    try {
      const res = await api.skinSetNick(profile.id, nick);
      await applySkinResult(res);
      toast('Скин обновлён', 'ok', 2200);
    } catch (err) {
      toast(err.message, 'err', 6000);
    }
  });

  $('#skin-upload').addEventListener('click', async () => {
    const profile = activeProfile();
    try {
      const res = await api.skinSetFile(profile.id);
      if (!res) return;
      await applySkinResult(res);
      toast('Скин загружен', 'ok', 2200);
    } catch (err) {
      toast(err.message, 'err', 6000);
    }
  });

  $('#skin-reset').addEventListener('click', async () => {
    const profile = activeProfile();
    try {
      const res = await api.skinReset(profile.id);
      await applySkinResult(res);
      toast('Скин сброшен на ник профиля', 'ok', 2200);
    } catch (err) {
      toast(err.message, 'err', 6000);
    }
  });
}

function bindSettings() {
  $('#set-memory').addEventListener('input', (e) => {
    $('#mem-value').textContent = `${e.target.value} МБ`;
  });
  $('#btn-save-settings').addEventListener('click', saveSettings);
  $('#btn-browse-game').addEventListener('click', async () => {
    const dir = await api.pick('gameDir');
    if (dir) $('#set-game-dir').value = dir;
  });

  $('#btn-move-game').addEventListener('click', async () => {
    let target;
    try {
      target = await api.pick('moveDir');
    } catch (err) {
      toast('Не удалось выбрать папку: ' + err.message, 'err', 6000);
      return;
    }
    if (!target) return;
    const from = state.cfg.gameDir;
    confirmDialog(
      'Перенести файлы игры?',
      `Всё содержимое «${from}» (версии, библиотеки, ассеты, моды, миры) будет скопировано в «${target}», а старые файлы удалены. Игра должна быть закрыта.`,
      async () => {
        const btn = $('#btn-move-game');
        const hint = $('#move-game-hint');
        btn.disabled = true;
        if (hint) hint.textContent = 'Переношу файлы… не закрывайте лаунчер';
        try {
          const res = await api.moveGameDir(target);
          state.cfg = res.config;
          state.paths = { ...(state.paths || {}), gameDir: res.to };
          renderSettings();
          renderJavaStatus();
          renderHome();
          if (hint) hint.textContent = `Готово: ${res.files} файлов перенесено`;
          toast(`Игра перенесена в ${res.to}`, 'ok', 7000);
          await refreshInstalled();
        } catch (err) {
          if (hint) hint.textContent = 'Перенос отменён, файлы остались на месте';
          toast('Ошибка переноса: ' + err.message, 'err', 12000);
        } finally {
          btn.disabled = false;
        }
      },
      'Перенести'
    );
  });
  $('#btn-browse-java').addEventListener('click', async () => {
    const file = await api.pick('java');
    if (file) {
      state.cfg.javaPath = file;
      renderJavaSelect();
      $('#set-java').value = file;
      await saveSettings();
    }
  });
  $('#btn-rescan-java').addEventListener('click', async () => {
    toast('Ищу установленные Java…', 'info', 1800);
    state.java = await api.detectJava(true);
    renderJavaSelect();
    renderJavaStatus();
    toast(state.java.length ? `Найдено Java: ${state.java.length}` : 'Java не найдена', state.java.length ? 'ok' : 'warn');
  });
  $('#btn-download-java').addEventListener('click', async () => {
    const major = Number($('#java-download-version').value) || 21;
    const btn = $('#btn-download-java');
    btn.disabled = true;
    try {
      const res = await api.downloadJava({ major });
      state.java = res.list || (await api.detectJava(true));
      state.cfg.javaPath = res.path;
      renderJavaSelect();
      renderJavaStatus();
      toast(`Java ${major} установлена`, 'ok');
    } catch (err) {
      toast('Не удалось скачать Java: ' + err.message, 'err', 8000);
    } finally {
      btn.disabled = false;
    }
  });
  $$('[data-open]').forEach((btn) => {
    btn.addEventListener('click', () => api.openFolder(btn.dataset.open));
  });
}

function bindConsole() {
  $('#console-tabs').addEventListener('click', (e) => {
    const tab = e.target.closest('.tab');
    if (tab) switchChannel(tab.dataset.ch);
  });
  $('#console-clear').addEventListener('click', () => {
    state.logs[state.channel] = [];
    renderConsole();
  });
  $('#console-fold').addEventListener('click', () => setConsoleCollapsed(!state.consoleCollapsed));
  $('#btn-console-toggle').addEventListener('click', () => setConsoleCollapsed(!state.consoleCollapsed));
}

function subscribeEvents() {
  api.onLog((entry) => {
    pushLog(entry);
    if (entry.level === 'err' && state.channel !== entry.channel) {
      // ошибки всегда стоит показать
    }
  });

  api.onProgress((p) => {
    if (!p || p.percent < 0) {
      setTask('', -1, '');
      return;
    }
    setTask(p.label || p.task || 'Загрузка', p.percent, p.detail);
  });

  api.onLaunch((launch) => {
    state.launch = launch;
    renderHome();
    if (launch.status === 'error' && launch.message) toast(launch.message, 'err', 6000);
  });

  api.onWindowShow(() => {});
  api.onWindowHide(() => {});
}

/* ─────────────────────────── старт ─────────────────────────── */

async function init() {
  bindChrome();
  bindNav();
  bindHome();
  bindVersions();
  bindMods();
  bindSkins();
  bindSettings();
  bindConsole();
  subscribeEvents();

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const root = $('#modal-root');
      if (root.classList.contains('open')) {
        root.classList.remove('open');
        root.innerHTML = '';
      }
    }
  });

  try {
    const st = await api.getState();
    state.cfg = st.config;
    state.installed = st.installed;
    state.java = st.java;
    state.launch = st.launch || state.launch;
    state.appVersion = st.version;
    state.paths = st.paths;
  } catch (err) {
    toast('Не удалось загрузить состояние: ' + err.message, 'err', 8000);
    return;
  }

  renderJavaStatus();
  renderSettings();
  renderHome();
  renderConsole();
  markTabs();
  nav(state.cfg.lastPage || 'home');
  loadManifest();
  ensureAllPreviews();

  pushLog({
    channel: 'launcher',
    level: 'ok',
    text: `Nova Launcher готов. Папка игры: ${state.cfg.gameDir}`,
    time: Date.now(),
  });
  if (state.java.length === 0) {
    pushLog({ channel: 'launcher', level: 'warn', text: 'Java не найдена. Скачайте её в «Настройки → Java».', time: Date.now() });
  }
}

window.addEventListener('DOMContentLoaded', init);
