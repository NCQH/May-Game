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
const cacheName = 'bangbang-web-v46';
const consentKey = 'bb-install-consent-v1';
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

function megabytes(bytes) {
  return (bytes / 1e6).toLocaleString('vi', {maximumFractionDigits: 1});
}

function installConsented() {
  try { return localStorage.getItem(consentKey) === '1'; } catch { return false; }
}

function askInstallConsent(plan) {
  if (installConsented()) return Promise.resolve();
  const panel = byId('bb-install-consent'), start = byId('bb-install-start'), cancel = byId('bb-install-cancel');
  byId('bb-install-bytes').textContent = `Cần tải ${megabytes(plan.totalBytes)} MB; còn thiếu ${megabytes(plan.missingBytes)} MB (${plan.missing.toLocaleString('vi')} file).`;
  panel.hidden = false;
  start.focus();
  return new Promise((resolve, reject) => {
    const finish = (ok) => {
      panel.hidden = true;
      start.onclick = cancel.onclick = null;
      if (ok) resolve();
      else reject(new Error('Đã để sau. Bấm Thử lại khi muốn tải tài nguyên.'));
    };
    start.onclick = () => {
      try { localStorage.setItem(consentKey, '1'); } catch {}
      finish(true);
    };
    cancel.onclick = () => finish(false);
  });
}

async function installAssets() {
  if (!navigator.serviceWorker || !window.caches || !crossOriginIsolated || !navigator.locks) {
    throw new Error('Cần HTTPS, Service Worker và Web Locks để lưu tài nguyên an toàn.');
  }
  await import('./asset-cache.js');
  const A = globalThis.BangBangAssets;
  const registration = await navigator.serviceWorker.register('/sw.js', {scope:'/',updateViaCache:'none'});
  try { await registration.update(); } catch(error) {
    if (!navigator.serviceWorker.controller) throw error;
  }
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Service Worker chưa sẵn sàng. Tải lại trang.')),15000);
    navigator.serviceWorker.addEventListener('controllerchange',()=>{clearTimeout(timer);resolve();},{once:true});
  });
  const result=await navigator.locks.request('bangbang-assets-install',async()=>{
    const meta=await caches.open(A.META);
    let manifest;
    try {
      const response=await fetch(manifestPath,{cache:'no-store',signal:AbortSignal.timeout(30000)});
      if(!response.ok)throw new Error('HTTP '+response.status);
      manifest=await response.json();
    } catch(error) {
      const cached=await meta.match(A.releaseKey(cacheName,location.origin));
      if(!cached)throw new Error('Không tải được danh sách tài nguyên. Kiểm tra mạng rồi thử lại.');
      manifest=await cached.json();
    }
    if(manifest.cache!==cacheName)throw new Error('Phiên bản tài nguyên chưa khớp. Hãy tải lại trang.');
    const plan=await A.plan(manifest,{origin:location.origin});
    if(plan.missing)await askInstallConsent(plan);
    const installed=await A.install(manifest,{origin:location.origin,nav:navigator,onProgress:stats=>{
      progress(stats.done,stats.total,`Đã lưu ${stats.done.toLocaleString('vi')}/${stats.total.toLocaleString('vi')} tài nguyên`);
      byId('bb-loading-note').textContent=`${(stats.bytesPerSecond/1e6).toLocaleString('vi',{minimumFractionDigits:1,maximumFractionDigits:1})} MB/s · đã nhận ${(stats.transferred/1e6).toLocaleString('vi',{maximumFractionDigits:1})} MB · ${stats.workers} luồng · dùng lại ${stats.reused.toLocaleString('vi')} file`;
    }});
    return {...installed,manifest};
  });
  await new Promise((resolve,reject)=>{
    const channel=new MessageChannel(),timer=setTimeout(()=>reject(new Error('Không đồng bộ được phiên bản cache. Tải lại trang.')),15000);
    channel.port1.onmessage=event=>{clearTimeout(timer);channel.port1.close();event.data.ok?resolve():reject(new Error('Cache chưa hoàn tất.'));};
    navigator.serviceWorker.controller.postMessage({type:'bb-pin-release',release:cacheName},[channel.port2]);
  });
  window.__bbAssetRelease = cacheName;
  progress(result.stats.total,result.stats.total,'Đã tải đủ tài nguyên.');
  return result.cache;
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
    await installAssets();
    const response = await fetch(app + 'm8_account_catalog.json');
    if (!response.ok) throw new Error('Không đọc được danh mục nhân vật đã lưu.');
    const catalog = await response.json();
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
