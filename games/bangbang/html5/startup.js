const byId = (id) => document.getElementById(id);
const loading = byId('bb-loading');
const retry = byId('bb-loading-retry');
const overlay = byId('bb-create');
const picker = byId('bb-players');
const character = byId('bb-character');
const list = byId('bb-player-list');
const addPlayer = byId('bb-player-new');
const nameInput = byId('bb-create-name');
const bodies = byId('bb-create-bodies');
const tabs = byId('bb-create-tabs');
const submit = byId('bb-create-submit');
const back = byId('bb-create-back');
const playerKey = 'bb-local-players';
const cacheName = 'bangbang-web-v42';
const app = '/games/bangbang/html5/';
const manifestPath = app + 'cache-manifest.json';
const groups = { boy: [], girl: [], body: [] };
let group = 'boy', selected, players, entering = false;

function progress(done, total, text) {
  const pct = total ? Math.floor(done / total * 100) : 0;
  byId('bb-loading-text').textContent = text;
  byId('bb-loading-fill').style.width = `${pct}%`;
  byId('bb-loading-percent').textContent = `${pct}%`;
  byId('bb-loading-bar').setAttribute('aria-valuenow', pct);
}

async function installAssets() {
  if (!navigator.serviceWorker || !window.caches || !crossOriginIsolated) {
    throw new Error('Cần mở game qua HTTPS (hoặc localhost) trong trình duyệt hỗ trợ lưu tài nguyên.');
  }
  const worker = new URL('/sw.js', location.origin).href;
  const cache = await caches.open(cacheName);
  const version = Number(cacheName.split('-v')[1]);
  // Drop older local releases before downloading; keep only the current one.
  await Promise.allSettled((await caches.keys()).filter((key) => {
    const old = /^bangbang-web-v(\d+)$/.exec(key);
    return old && Number(old[1]) < version;
  }).map((key) => caches.delete(key)));
  const manifestUrl = manifestPath + '?v=27';
  const response = await fetch(manifestUrl, { cache: 'no-store', signal: AbortSignal.timeout(30000) })
    .catch(() => cache.match(manifestPath));
  if (!response?.ok) throw new Error('Không tải được danh sách tài nguyên. Kiểm tra kết nối rồi thử lại.');
  const manifest = await response.clone().json();
  const manifestText = JSON.stringify(manifest);
  if (manifest.cache !== cacheName || !Array.isArray(manifest.assets) || !manifest.assets.length) {
    throw new Error('Phiên bản tài nguyên chưa khớp. Hãy tải lại trang.');
  }
  // A stale registration without a matching controller must not block the game.
  // Cache Storage still receives the install; the worker can claim on reload.
  if (navigator.serviceWorker.controller?.scriptURL !== worker) {
    try { await navigator.serviceWorker.register(worker, { scope: '/', updateViaCache: 'none' }); } catch {}
    await new Promise((resolve) => {
      const check = () => { if (navigator.serviceWorker.controller?.scriptURL === worker) finish(); };
      const finish = () => {
        clearTimeout(timer);
        navigator.serviceWorker.removeEventListener('controllerchange', check);
        resolve();
      };
      const timer = setTimeout(finish, 10000);
      navigator.serviceWorker.addEventListener('controllerchange', check);
      check();
    });
  }
  const urls = [...new Set([...manifest.assets, ...manifest.essential].map((path) => {
    const url = new URL(path, location.origin);
    if (url.origin !== location.origin || !url.pathname.startsWith('/games/bangbang/')) throw new Error('Đường dẫn tài nguyên không hợp lệ.');
    return url.href.replace(/\?v=[^&]+$/, '');
  }))].filter((url) => url !== location.origin + manifestPath);
  if (Number.isFinite(manifest.bytes)) {
    byId('bb-loading-note').textContent = `Bộ tài nguyên khoảng ${new Intl.NumberFormat('vi', { maximumFractionDigits: 2 }).format(manifest.bytes / 1e9)} GB. Lần đầu nên dùng Wi-Fi. Tải lại chỉ lấy phần còn thiếu.`;
  }
  let done = 0;
  const update = () => progress(done, urls.length, `Đã lưu ${done.toLocaleString('vi')}/${urls.length.toLocaleString('vi')} tài nguyên`);
  update();
  const failures = [];
  let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < urls.length) {
      const url = urls[next++];
      // Chromium rejects cache.keys() on a cache this large; check one key at a time.
      if ((await cache.keys(url)).length) { done += 1; continue; }
      let lastError = null;
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
          const resource = await fetch(url, {
            cache: 'no-store', headers: { 'X-BangBang-Install': '1' },
            signal: AbortSignal.timeout(120000),
          });
          if (!resource.ok || resource.status === 206 || (!/\.html$/.test(new URL(url).pathname) && resource.headers.get('content-type')?.includes('text/html'))) {
            throw new Error(`Không tải được ${new URL(url).pathname.split('/').pop()} (HTTP ${resource.status}).`);
          }
          await cache.put(url, resource);
          lastError = null;
          break;
        } catch (error) {
          lastError = error;
          if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 300 * attempt));
        }
      }
      if (lastError) failures.push({ url, error: lastError });
      done += 1;
      if (done % 25 === 0 || done === urls.length) update();
    }
  }));
  if (failures.length) {
    update();
    const quota = failures.find(({ error }) => error?.name === 'QuotaExceededError');
    if (quota) throw quota.error;
    const names = failures.slice(0, 3).map(({ url }) => new URL(url).pathname.split('/').pop()).join(', ');
    throw new Error(`Không lưu được ${failures.length} tài nguyên (${names}). Bấm Thử lại để tải lại phần thiếu.`);
  }
  // The manifest response is fetched with a 30s timeout; after a long install
  // its body can be aborted. Cache the parsed JSON in a fresh Response instead.
  try { await cache.put(manifestPath, new Response(manifestText, { headers: { 'Content-Type': 'application/json' } })); } catch {}
  progress(urls.length, urls.length, 'Đã tải đủ tài nguyên.');
  // ponytail: retain only the current BangBang release once its cache is complete.
  // A side-by-side rollback would need a per-release disk reservation.
  await Promise.allSettled((await caches.keys()).filter((key) => {
    const old = /^bangbang-web-v(\d+)$/.exec(key);
    return old && Number(old[1]) < version;
  }).map((key) => caches.delete(key)));
  return cache;
}

function renderPlayers() {
  list.replaceChildren();
  for (const player of players) {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    const sprite = Object.values(groups).flat().find((item) => item.key === player.body);
    if (sprite) {
      const image = document.createElement('img');
      image.src = sprite.url;
      image.alt = '';
      button.append(image);
    }
    button.append(player.name);
    button.addEventListener('click', () => enter(player, byId('bb-player-status')));
    li.append(button);
    list.append(li);
  }
  picker.hidden = false;
  character.hidden = true;
  overlay.setAttribute('aria-labelledby', 'bb-player-title');
  byId('bb-player-title').focus();
}

async function enter(player, status) {
  if (entering) return;
  entering = true;
  for (const button of overlay.querySelectorAll('button')) button.disabled = true;
  status.textContent = 'Đang mở hồ sơ và vào sảnh…';
  try {
    const timeout = AbortSignal.timeout(60000);
    await Promise.race([
      window.__bbOffline.enter(player),
      new Promise((_, reject) => timeout.addEventListener('abort', () => reject(new Error('Không mở được hồ sơ.')), { once: true })),
    ]);
    await import('./app.js?v=m81345-inventory-click-fix-9e251171f0314e86641a');
    const until = Date.now() + 60000;
    while (window.bbM8?.snapshot().phase !== 'ready') {
      if (Date.now() >= until) throw new Error('Không kết nối được sảnh.');
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    overlay.hidden = true;
    byId('m8-shell').inert = document.querySelector('.shell').inert = false;
    document.querySelector('[data-testid="m8-pvp"]')?.focus();
  } catch (error) {
    status.textContent = `${error.message} Tải lại trang để thử lại; hồ sơ vẫn được giữ.`;
    const reload = document.createElement('button');
    reload.type = 'button';
    reload.className = 'bb-create-back';
    reload.textContent = 'Tải lại trang';
    reload.onclick = () => location.reload();
    status.after(reload);
    reload.focus();
  }
}

function choose(item) {
  selected = item;
  const preview = byId('bb-create-preview');
  preview.src = item.url;
  preview.alt = item.label;
  for (const node of bodies.children) {
    const active = node.dataset.key === item.key;
    node.classList.toggle('is-selected', active);
    node.setAttribute('aria-pressed', String(active));
  }
}

function setGroup(next) {
  group = next;
  for (const tab of tabs.querySelectorAll('button')) {
    tab.classList.toggle('is-active', tab.dataset.group === group);
    tab.setAttribute('aria-pressed', String(tab.dataset.group === group));
  }
  bodies.replaceChildren();
  for (const item of groups[group]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'bb-body-option';
    button.dataset.key = item.key;
    button.setAttribute('aria-label', item.label);
    const image = document.createElement('img');
    image.src = item.url;
    image.alt = '';
    button.append(image);
    button.onclick = () => choose(item);
    bodies.append(button);
  }
  choose(groups[group][0]);
}

addPlayer.onclick = () => {
  picker.hidden = true;
  character.hidden = false;
  overlay.setAttribute('aria-labelledby', 'bb-create-title');
  byId('bb-create-status').textContent = '';
  nameInput.value = '';
  nameInput.oninput();
  setGroup('boy');
  nameInput.focus();
};
back.onclick = () => { renderPlayers(); addPlayer.focus(); };
nameInput.oninput = () => { byId('bb-create-preview-name').textContent = nameInput.value.trim() || 'Người chơi'; };
tabs.onclick = (event) => { const next = event.target.closest('[data-group]')?.dataset.group; if (next) setGroup(next); };
submit.form.onsubmit = (event) => {
  event.preventDefault();
  const name = nameInput.value.trim();
  const status = byId('bb-create-status');
  if (!name || name.length > 32 || /\p{C}/u.test(name)) { status.textContent = 'Nhập tên hợp lệ (tối đa 32 ký tự).'; nameInput.focus(); return; }
  try {
    // The first profile on a fresh device owns the original save slot.
    const player = { id: players.length ? `player-${crypto.randomUUID()}` : 'legacy', name, body: selected.key };
    localStorage.setItem(playerKey, JSON.stringify([...players, player]));
    enter(player, status);
  } catch {
    status.textContent = 'Không lưu được hồ sơ. Hãy kiểm tra dung lượng và quyền lưu dữ liệu của trình duyệt.';
  }
};

async function boot() {
  retry.hidden = true;
  byId('bb-loading-error').textContent = '';
  try {
    const cache = await installAssets();
    const catalog = await (await cache.match(app + 'm8_account_catalog.json')).json();
    for (const values of Object.values(groups)) values.length = 0;
    for (const [key, row] of Object.entries(catalog.assets || {})) {
      const match = /^zh_CN\/char\/(boy|girl|body)(\d+)/i.exec(key);
      if (!match || /_t\.png$/i.test(key) || !row.url) continue;
      const kind = match[1].toLowerCase();
      groups[kind].push({ key, url: row.url, label: `${kind} ${Number(match[2])}`, number: Number(match[2]) });
    }
    for (const values of Object.values(groups)) {
      if (!values.length) throw new Error('Danh sách ngoại hình chưa đầy đủ.');
      values.sort((a, b) => a.number - b.number);
    }
    players = JSON.parse(localStorage.getItem(playerKey) || '[]');
    if (!Array.isArray(players) || players.some((p) => !p || !/^(legacy|player-[0-9a-f-]{36})$/.test(p.id) || typeof p.name !== 'string' || !p.name.trim() || typeof p.body !== 'string')) {
      throw new Error('Không đọc được danh sách hồ sơ. Dữ liệu cũ chưa bị thay đổi.');
    }
    const hasLegacy = players.some((player) => player.id === 'legacy');
    const migration = !hasLegacy && await window.__bbOffline.migrateLegacySave();
    if (migration?.error) throw new Error(`Không chuyển được hồ sơ cũ: ${migration.error}`);
    const oldName = localStorage.getItem('bb-character-name');
    if (oldName && !hasLegacy) {
      players.unshift({ id: 'legacy', name: oldName, body: localStorage.getItem('bb-character-body') || '' });
      localStorage.setItem(playerKey, JSON.stringify(players));
    }
    // Keep this best-effort; some browsers only grant persistence with a gesture.
    navigator.storage?.persist?.().catch(() => {});
    loading.hidden = true;
    overlay.hidden = false;
    renderPlayers();
  } catch (error) {
    byId('bb-loading-error').textContent = error.name === 'QuotaExceededError'
      ? 'Trình duyệt không còn đủ dung lượng. Hãy giải phóng bộ nhớ rồi thử lại; game chưa mở vì còn thiếu tài nguyên.'
      : `Chưa thể mở game. ${error.message}`;
    retry.hidden = false;
    retry.focus();
  }
}

retry.onclick = boot;
boot();
