// Static BangBang lobby server: replays verified AUTH/GATE frames, no Python.
import { bagLoginFrames, cityLoginFrames, createPveBattle, preloadPveCatalogs, setBag, setProgressProfile, canEnterPve, s1586 } from './pve-battle.js';
import { CAPTURED_OFFLINE_ROOM, OFFLINE_PLAYER, PvpRoom, s1017, s1700, s1701, s1705, s1707, s1709 } from './pvp-room/pvp-room.js';
import { createPvpBattle } from './pvp-battle.js';
import { NAMES, resolveRequest } from './engine/pve-data.js';
import { Reader, Writer } from '../protocol.js';
import { OfflineEconomy } from './economy.js';
import { shopPlan, selectShop } from './shop.js';
import { companionAttributes } from '../m81314_companion_math.js';
import { encodeFrame } from '../sixcube.js';
import { encodeS1104 } from './engine/protocol.js';
import { crystalReservedCounts } from '../m8_crystal_state.js';
import {
  parseCharacter, patchCharacter, parseContainers, containerFrame, walkFrames,
  garageFrame as buildGarageFrame, settingFlagsFrame, playerOptionsFrame,
} from './local-state.js';

// Pure account level math shared by the static server and its tests.
// `levels` is the client m83_chrome_catalog.levels shape: {"1":{"needExp":350},...}
function addExperience(progress, gain, levels, maxLevel = 40) {
  let level = Math.max(1, Math.trunc(Number(progress?.level) || 1));
  let exp = Math.max(0, Math.trunc(Number(progress?.exp) || 0)) + Math.max(0, Math.trunc(Number(gain) || 0));
  while (level < maxLevel) {
    const need = Number(levels?.[String(level)]?.needExp);
    if (!(need > 0) || exp < need) break;
    exp -= need;
    level += 1;
  }
  return { level, exp };
}

// Offline quest engine. Catalog comes from static-server/quest-catalog.json
// (QuestTemplate_table.xml). State is persisted by the worker; this module is pure.
const OFFLINE_TABS = ['main', 'side', 'activity'];
const target = (q) => Math.max(1, Number(q.checkCount) || 1);

function emptyQuestState() {
  return { revision: 0, quests: {} };
}
function normalizeQuestState(saved) {
  const state = saved && typeof saved === 'object' && saved.quests && typeof saved.quests === 'object'
    ? saved : emptyQuestState();
  const quests = {};
  for (const [id, row] of Object.entries(state.quests || {})) {
    if (!row || typeof row !== 'object') continue;
    quests[id] = {
      progress: Math.max(0, Math.trunc(Number(row.progress) || 0)),
      claimed: row.claimed === true,
      updatedAt: Number(row.updatedAt) || 0,
    };
  }
  return { revision: Math.max(0, Math.trunc(Number(state.revision) || 0)), quests };
}
const entry = (state, id) => state.quests[String(id)] || { progress: 0, claimed: false, updatedAt: 0 };

function preClaimed(state, q) {
  if (!q.pre) return true;
  return state.quests[String(q.pre)]?.claimed === true;
}
function levelOk(character, q) {
  const level = Math.max(1, Math.trunc(Number(character?.level) || 1));
  const min = Math.max(0, Number(q.startLevel) || 0, Number(q.levelMin) || 0);
  const max = Number(q.levelMax) || 99;
  return level >= min && level <= max;
}
function questAvailable(catalog, state, character, q) {
  return !!q && q.offline === true && OFFLINE_TABS.includes(q.tab)
    && preClaimed(state, q) && levelOk(character, q);
}
function view(q, row) {
  const need = target(q);
  const claimed = row.claimed === true;
  const progress = Math.min(need, Math.max(0, row.progress));
  return {
    id: q.id, tab: q.tab, type: q.type, name: q.name, desc: q.desc, checkDesc: q.checkDesc,
    checkType: q.checkType, checkCount: need, progress: claimed ? need : progress,
    state: claimed ? 'claimed' : progress >= need ? 'complete' : 'active',
    pre: q.pre, rewards: q.rewards, rewardExp: q.rewardExp, rewardGolden: q.rewardGolden,
  };
}
function questSnapshot(catalog, state, character) {
  const quests = [];
  for (const q of catalog.quests || []) {
    if (!questAvailable(catalog, state, character, q)) continue;
    const row = entry(state, q.id);
    if (row.claimed && q.showAfterOver === '0') continue;
    quests.push(view(q, row));
  }
  return { revision: state.revision, quests };
}

function matches(q, event) {
  switch (event.kind) {
    case 'pve_win': return [55, 63, 46, 85, 126].includes(q.checkType);
    case 'pvp_match': return q.checkType === 5 || (q.checkType === 1 && event.won === true);
    case 'pvp_kill': return [7, 2, 3, 10, 15, 16, 31, 33].includes(q.checkType);
    case 'tank_level': return q.checkType === 36;
    case 'ui_open': return q.checkType === 27;
    case 'shop_buy': return q.checkType === 49;
    case 'revive': return q.checkType === 34;
    case 'buy_stamina': return q.checkType === 75;
    case 'online_minutes': return q.checkType === 44;
    case 'craft': return q.checkType === 98;
    case 'equip_chip': return q.checkType === 113;
    case 'companion_level': return q.checkType === 64;
    case 'companion_star': return q.checkType === 66;
    default: return false;
  }
}
function applyQuestEvent(catalog, state, character, event) {
  const changed = [];
  for (const q of catalog.quests || []) {
    if (!questAvailable(catalog, state, character, q)) continue;
    const row = entry(state, q.id);
    if (row.claimed || !matches(q, event)) continue;
    const need = target(q);
    const previous = row.progress;
    if (event.kind === 'tank_level') row.progress = Math.max(row.progress, Math.trunc(Number(event.level) || 0));
    else row.progress = Math.min(need, row.progress + Math.max(1, Math.trunc(Number(event.count) || 1)));
    if (row.progress === previous) continue;
    row.updatedAt = Date.now();
    state.quests[String(q.id)] = row;
    changed.push({ id: q.id, progress: row.progress, complete: row.progress >= need });
  }
  if (changed.length) state.revision += 1;
  return changed;
}
function initQuestProgress(catalog, state, character, primaryTankLevel) {
  // The starting Pegasus is already above the first tank-level objective.
  return applyQuestEvent(catalog, state, character, { kind: 'tank_level', level: Number(primaryTankLevel) || 1 });
}
function claimQuest(catalog, state, character, id) {
  const q = (catalog.quests || []).find((row) => Number(row.id) === Number(id));
  if (!q || !questAvailable(catalog, state, character, q)) return { error: 'Nhiệm vụ chưa mở.' };
  const row = entry(state, q.id);
  if (row.claimed) return { error: 'Nhiệm vụ đã nhận thưởng.' };
  if (row.progress < target(q)) return { error: 'Nhiệm vụ chưa hoàn thành.' };
  row.claimed = true;
  row.progress = target(q);
  row.updatedAt = Date.now();
  state.quests[String(q.id)] = row;
  state.revision += 1;
  return { quest: view(q, row), rewardExp: Number(q.rewardExp) || 0,
    rewardGolden: Number(q.rewardGolden) || 0, items: q.rewards || [] };
}

const ROLES = ['AUTH', 'GATE'];
const buffers = {
  AUTH: makeBuffer(),
  GATE: makeBuffer(),
};
function makeBuffer() {
  const sab = new SharedArrayBuffer(2 * 1024 * 1024);
  return { sab, header: new Int32Array(sab, 0, 4), data: new Uint8Array(sab, 16) };
}
// Keep the original slot and its SQLite migration keys untouched.
const IDB_NAME = /^player-[0-9a-f-]{36}$/.test(self.name) ? `bangbang-offline:${self.name}` : 'bangbang-offline';
const IDB_STORE = 'files';
// Known M8 requests that are not ported yet. Replying S1501 stops the client's
// 12/15 s wait; extension callers accept systemError with the matching id.
const META_REQUESTS = new Set([156, 322, 60002]);
function idbOpen() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(IDB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(IDB_STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function idbGet(key) {
  const db = await idbOpen();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
}
async function idbSetMany(entries) {
  const db = await idbOpen();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error || new Error('Không lưu được giao dịch.'));
      tx.onerror = () => {}; // onabort owns rejection; never acknowledge request success.
      try {
        for (const [key, value] of entries) tx.objectStore(IDB_STORE).put(value, key);
      } catch (error) {
        tx.abort();
        reject(error);
      }
    });
  } finally { db.close(); }
}
async function idbSet(key, value) {
  if (operation) {
    operation.writes.set(key, structuredClone(value));
    return;
  }
  return idbSetMany([[key, value]]);
}
function msgIdOf(bytes) { return bytes.length >= 4 ? bytes[2] | (bytes[3] << 8) : 0; }
const b64 = (value) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));

class R {
  constructor(b) { this.b = b; this.o = 0; }
  u8() { const v = this.b[this.o]; this.o += 1; return v; }
  u16() { const v = this.b[this.o] | (this.b[this.o + 1] << 8); this.o += 2; return v; }
  str() { const n = this.u16(); const v = new TextDecoder().decode(this.b.subarray(this.o, this.o + n)); this.o += n; return v; }
  i16() { const v = this.u16(); return v >= 0x8000 ? v - 0x10000 : v; }
  u32() { const v = (this.b[this.o] | (this.b[this.o + 1] << 8) | (this.b[this.o + 2] << 16) | (this.b[this.o + 3] << 24)) >>> 0; this.o += 4; return v; }
  i32() { return this.u32() | 0; }
}
let tankVisuals = {};
let primaryTank;
let characterProgress = null;
let levelCatalog = null;
let gateGarageFrame = null;
let clearSkinsOnLogin = false;
let questCatalog = null;
let questState = null;
let questCatalogReady = Promise.resolve();
let levelCatalogReady = Promise.resolve();
let expRules = { pvp: { win: 60, loss: 25 }, pve: { winBase: 40, winPerDifficulty: 10, loss: 10 } };
let pveRoom = null;
let nextPveScene = 1001;
let pve = null;
let pveTimer = 0;
const pvp = new PvpRoom({ player: { accountId: 30000797, name: 'Player', tankId: 10000044, tankLevel: 1, externalId: 0 } });
const accountId = OFFLINE_PLAYER.accountId;
function tickFrame(now = Date.now()) {
  return encodeFrame(1003, new Writer().u32(now >>> 0).u32(Math.floor(now / 4294967296)).u32(Math.floor(now / 1000)).finish());
}
function rejectRequest(role, id, message) {
  if (operation) operation.rejected = true;
  send(role, encodeFrame(1501, new Writer().u32(id).i32(1).u16(1).string(message).finish()));
}
function characterFrame() {
  const stream = syncEnter();
  if (!stream) return null;
  for (const frame of walkFrames(stream)) {
    if (frame.id === 1016) return stream.slice(frame.off, frame.off + frame.length);
  }
  return null;
}
function currencyFrame(flow = 1, reason = 0) {
  const w = new Writer().u16(flow).u16(reason);
  for (const value of walletState?.currency || []) w.i32(Number(value) || 0);
  return encodeFrame(1039, w.finish());
}
function thewFrame() {
  return encodeFrame(1027, new Writer().i32(walletState?.thew || 0)
    .i32(walletState?.thewBuy || 0).i32(walletState?.thewVip || 0).finish());
}
function tankFrame(tank, op) {
  return encodeFrame(1151, new Writer().add(tank.wire).u8(op).finish());
}
function tankFailFrame(uuid, op) {
  return encodeFrame(1153, new Writer().string(uuid).u32(op).finish());
}
function haloFrame(success, uuid, haloId) {
  return encodeFrame(1160, new Writer().u8(success).string(uuid).u32(haloId || 0).finish());
}
function patchItem(row, values) {
  const uuidLength = row.wire[0] | (row.wire[1] << 8);
  const base = 2 + uuidLength;
  const view = new DataView(row.wire.buffer, row.wire.byteOffset, row.wire.byteLength);
  if (values.extFlag !== undefined) { view.setUint32(base + 8, values.extFlag >>> 0, true); row.extFlag = values.extFlag; }
  if (values.count !== undefined) { view.setInt32(base + 12, values.count | 0, true); row.count = values.count; }
  if (values.level !== undefined) { view.setUint8(base + 16, values.level & 255); row.level = values.level; }
  if (values.upgradeLevel !== undefined) { view.setUint8(base + 17, values.upgradeLevel & 255); row.upgradeLevel = values.upgradeLevel; }
  if (values.exp !== undefined) { view.setInt32(base + 18, values.exp | 0, true); row.exp = values.exp; }
  if (values.rank !== undefined) { view.setUint8(base + 22, values.rank & 255); row.rank = values.rank; }
  if (values.slotNo !== undefined) { view.setInt16(base + 35, values.slotNo | 0, true); row.slotNo = values.slotNo; }
}
function avatarFrame(avatarId) { return encodeFrame(1023, new Writer().u32(avatarId || 0).finish()); }
function characterFieldFrame(fieldType, value) {
  return encodeFrame(85, new Writer().u8(fieldType).u32(value || 0).string('').finish());
}
// Local account progression. New characters start at level 1; the client and
// server share m83_chrome_catalog.levels for the native 0..40 EXP curve.
async function grantAccountExp(amount) {
  const gain = Math.max(0, Math.trunc(Number(amount) || 0));
  if (!gain || !characterProgress) return 0;
  await levelCatalogReady;
  const before = Math.max(1, Math.trunc(Number(characterProgress.level) || 1));
  Object.assign(characterProgress, addExperience(characterProgress, gain, levelCatalog));
  await idbSet('character-progress', characterProgress);
  if (pvp?.player) pvp.player.level = characterProgress.level;
  const frames = [characterFieldFrame(28, characterProgress.level), characterFieldFrame(29, characterProgress.exp)];
  for (const role of ROLES) send(role, joinFrames(frames));
  return characterProgress.level - before;
}
function companionActiveFrame(uuid) { return encodeFrame(1056, new Writer().string(uuid || '').finish()); }
function companionFrame(action, success, code, uuid, previous, current) {
  return encodeFrame(1106, new Writer().u32(action).u8(success).u32(code)
    .string(uuid || '').i32(previous || 0).i32(current || 0).finish());
}
function crystalNamesFrame() {
  const boards = Object.values(crystalState.boards);
  const w = new Writer().u16(boards.length);
  for (const board of boards) w.u32(board.boardId).string(board.name || `Bảng ${board.boardId}`);
  return encodeFrame(1455, w.finish());
}
function crystalBoardsFrame() {
  const boards = Object.values(crystalState.boards);
  const w = new Writer().u16(boards.length);
  for (const board of boards) {
    w.u32(board.boardId);
    for (let i = 0; i < 30; i += 1) w.u32(Number(board.items?.[i]) || 0);
  }
  return encodeFrame(1454, w.finish());
}
function crystalResultFrame(id, result = 0) { return encodeFrame(id, new Writer().u32(result).finish()); }
function crystalSellFrame() { return encodeFrame(1459, new Writer().u32(0).finish()); }
function awardFrame(kind, groups = []) {
  return encodeFrame(1104, encodeS1104({ kind, award: { groups } }));
}
function inventorySlot(container, slot) {
  return (container?.rows || []).find((row) => Number(row.slotNo) === Number(slot));
}
function addInventoryItem(type, templateId, count) {
  if (!Number.isSafeInteger(count) || count <= 0 || count > 0x7fffffff) throw new Error('Số lượng vật phẩm không hợp lệ.');
  let container = inventoryState.get(type);
  if (!container) { container = { notifyType: 3, rows: [] }; inventoryState.set(type, container); }
  const maximum = Number(crystalCatalog?.items?.[templateId]?.stackMax
    ?? garageCatalog?.items?.[templateId]?.stackMax ?? 0x7fffffff);
  if (!Number.isInteger(maximum) || maximum < 1) throw new Error('Giới hạn vật phẩm không hợp lệ.');
  for (const row of container.rows) {
    if (Number(row.templateId) !== templateId || (row.level ?? 0) !== 0
        || (row.upgradeLevel ?? 0) !== 0 || (row.lifeTime ?? 0) !== 0) continue;
    const taken = Math.min(count, Math.max(0, maximum - row.count));
    if (taken) patchItem(row, {count: row.count + taken});
    count -= taken;
    if (!count) return container;
  }
  const occupied = new Set(container.rows.map(row => row.slotNo));
  const capacity = type === 4 ? 100 : type === 7 ? 80 : 135;
  while (count > 0) {
    let slotNo = 0;
    while (occupied.has(slotNo)) slotNo += 1;
    if (slotNo >= capacity) throw new Error('Túi vật phẩm đã đầy.');
    const take = Math.min(count, maximum);
    container.rows.push(itemRow(templateId, {
      uuid: `local-${crypto.randomUUID().replace(/-/g, '')}`, count: take, slotNo,
    }));
    occupied.add(slotNo); count -= take;
  }
  return container;
}
function countItem(type, templateId) {
  return (inventoryState.get(type)?.rows || [])
    .filter((row) => Number(row.templateId) === templateId)
    .reduce((sum, row) => sum + Number(row.count || 0), 0);
}
function takeItem(type, templateId, count) {
  const container = inventoryState.get(type);
  if (!container || countItem(type, templateId) < count) return false;
  let remaining = count;
  for (const row of [...container.rows]) {
    if (remaining <= 0) break;
    if (Number(row.templateId) !== templateId) continue;
    const taken = Math.min(remaining, Number(row.count || 0));
    remaining -= taken;
    if (Number(row.count) <= taken) container.rows = container.rows.filter((item) => item !== row);
    else patchItem(row, { count: Number(row.count) - taken });
  }
  return true;
}
function inventoryCounts() {
  const counts = new Map();
  for (const container of inventoryState.values()) {
    for (const row of container.rows) {
      counts.set(Number(row.templateId), (counts.get(Number(row.templateId)) || 0) + Number(row.count || 0));
    }
  }
  return counts;
}
function consumeItems(costs) {
  const required = new Map();
  for (const {itemId, count} of costs) {
    if (!Number.isInteger(Number(count)) || Number(count) <= 0) return 'Chi phí không hợp lệ.';
    required.set(Number(itemId), (required.get(Number(itemId)) || 0) + Number(count));
  }
  costs = [...required].map(([itemId, count]) => ({itemId, count}));
  const counts = inventoryCounts();
  for (const cost of costs) {
    if ((counts.get(Number(cost.itemId)) || 0) < Number(cost.count)) {
      return `Chưa đủ nguyên liệu ${cost.itemId}.`;
    }
  }
  const changed = new Set();
  for (const cost of costs) {
    let remaining = Number(cost.count);
    for (const [type, container] of inventoryState) {
      for (const row of [...container.rows]) {
        if (remaining <= 0) break;
        if (Number(row.templateId) !== Number(cost.itemId)) continue;
        const taken = Math.min(remaining, Number(row.count || 0));
        row.count -= taken; remaining -= taken; changed.add(type);
        if (row.count <= 0) {
          container.rows = container.rows.filter((item) => item !== row);
        } else {
          const view = new DataView(row.wire.buffer, row.wire.byteOffset, row.wire.byteLength);
          const uuidLength = row.wire[0] | (row.wire[1] << 8);
          view.setInt32(2 + uuidLength + 12, row.count, true);
        }
      }
    }
  }
  return { changed: [...changed] };
}
async function persistGarageProgress(tank) {
  garageProgress[tank.uuid] = { level: tank.level, exp: tank.exp, strength: tank.strength,
    strengthCount: tank.strengthCount, haloId: tank.haloId,
    crystalSchemeId: tank.crystalSchemeId || 0 };
  await idbSet('garage-progress', garageProgress);
  garageState = { rows: garageTanks.map((row) => ({ uuid: row.uuid, tankId: row.tankId,
    level: row.level, externalId: row.externalId, wire: new Uint8Array(row.wire) })) };
  await idbSet('garage-state', garageState);
  if (primaryTank) setPrimary(primaryTank); // Refresh all per-tank lookup maps after edits.
}

function mailBrief(mail) {
  return { id: mail.id, subject: mail.subject, sender: mail.sender,
    created_at: mail.created_at, read: Boolean(mail.read), claimed: Boolean(mail.claimed),
    claimed_at: mail.claimed_at ?? null, expires_at: mail.expires_at ?? null,
    reward_count: mail.rewards.length };
}
function mailDetail(mail) {
  return { ...mailBrief(mail), body: mail.body, recipient: mail.recipient,
    rewards: mail.rewards, claim_policy: mail.claim_policy || 'all_or_nothing' };
}
function mailboxReply(role, value) {
  send(role, encodeFrame(60001, new Writer().string(JSON.stringify(value)).finish()));
}
function mailboxCounts() {
  const unread = mailboxState.mails.filter((mail) => !mail.read).length;
  return { unread, pending: unread };
}
function mailboxChanged(role) {
  send(role, encodeFrame(1230, new Writer().i32(mailboxCounts().unread).finish()));
}
async function grantMailRewards(rewards) {
  const frames = [];
  let walletChanged = false;
  const changedContainers = new Set();
  // Validate the complete reward vector before touching any live state.
  const totals = [...walletState.currency];
  if (!Array.isArray(rewards) || !rewards.length || rewards.length > 16) return { error: 'Phần thưởng không hợp lệ.' };
  for (const reward of rewards) {
    if (!Number.isSafeInteger(reward.quantity) || reward.quantity <= 0 || reward.quantity > 0x7fffffff) {
      return { error: 'Số lượng phần thưởng không hợp lệ.' };
    }
    if (reward.kind === 'currency') {
      const index = { cash: 0, golden: 1, gift: 2 }[reward.id];
      if (index === undefined) return { error: 'Loại tiền chưa hỗ trợ.' };
      totals[index] += reward.quantity;
      if (!Number.isSafeInteger(totals[index]) || totals[index] > 0x7fffffff) return { error: 'Ví vượt giới hạn native.' };
    } else if (reward.kind === 'item') {
      const item = garageCatalog?.items?.[String(reward.id)];
      // Container 6 has a separate PvE owner; never write a competing grant.
      if (!item || ![0, 2, 3, 4, 5, 7, 9, 10].includes(Number(item.containerType))) {
        return { error: 'Vật phẩm trong thư chưa hỗ trợ.' };
      }
    } else return { error: 'Phần thưởng tank trong thư chưa hỗ trợ.' };
  }
  for (const reward of rewards) {
    if (reward.kind === 'currency') {
      const index = { cash: 0, golden: 1, gift: 2 }[reward.id];
      if (index === undefined) return { error: `Loại tiền ${reward.id} chưa hỗ trợ.` };
      walletState.currency[index] = (Number(walletState.currency[index]) || 0) + Number(reward.quantity);
      walletChanged = true;
    } else if (reward.kind === 'item') {
      const type = Number(garageCatalog?.items?.[String(reward.id)]?.containerType);
      addInventoryItem(type, Number(reward.id), Number(reward.quantity));
      changedContainers.add(type);
    } else {
      return { error: 'Phần thưởng tank trong thư chưa hỗ trợ.' };
    }
  }
  if (walletChanged) { await idbSet('wallet-stamina', walletState); frames.push(currencyFrame(2, 0)); }
  if (changedContainers.size) {
    await idbSet('inventory', inventoryState);
    for (const type of changedContainers) frames.push(containerFrame(type, inventoryState.get(type).rows, 3));
  }
  return { frames };
}
async function questHandle(role, id, payload) {
  await questCatalogReady;
  let value = null;
  try {
    const length = payload[0] | (payload[1] << 8);
    value = JSON.parse(new TextDecoder().decode(payload.subarray(2, 2 + length)));
  } catch {}
  const requestId = typeof value?.request_id === 'string' ? value.request_id : '';
  const reply = (data) => send(role, encodeFrame(id === 60010 ? 60011 : 60013,
    new Writer().string(JSON.stringify(data)).finish()));
  if (!questCatalog || !questState) {
    reply({ v: 1, ok: false, request_id: requestId, error: 'Nhiệm vụ chưa sẵn sàng.' }); return;
  }
  if (id === 60010) {
    reply({ v: 1, ok: true, request_id: requestId, action: 'snapshot',
      ...questSnapshot(questCatalog, questState, characterProgress) });
    return;
  }
  const result = claimQuest(questCatalog, questState, characterProgress, Number(value?.quest_id));
  if (result.error) { reply({ v: 1, ok: false, request_id: requestId, error: result.error }); return; }
  if (result.rewardExp) await grantAccountExp(result.rewardExp).catch((error) => console.error('Quest EXP:', error));
  const rewards = [];
  if (result.rewardGolden) rewards.push({ kind: 'currency', id: 'golden', quantity: result.rewardGolden });
  for (const item of result.items) {
    const definition = garageCatalog?.items?.[String(item.itemId)];
    if (definition && [0, 2, 3, 4, 5, 7, 9, 10].includes(Number(definition.containerType))) {
      rewards.push({ kind: 'item', id: Number(item.itemId), quantity: Math.max(1, Number(item.count) || 1) });
    }
  }
  const granted = rewards.length ? await grantMailRewards(rewards) : { frames: [] };
  if (granted.error) console.error('Quest reward:', granted.error);
  initQuestProgress(questCatalog, questState, characterProgress, primaryTank?.level || 1);
  await idbSet('quest-profile', questState);
  for (const frame of granted.frames || []) send(role, frame);
  reply({ v: 1, ok: true, request_id: requestId, action: 'claim', quest: result.quest,
    rewards: { exp: result.rewardExp, golden: result.rewardGolden, items: result.items },
    ...questSnapshot(questCatalog, questState, characterProgress) });
}
async function mailboxHandle(role, payload) {
  let value;
  try {
    const length = payload[0] | (payload[1] << 8);
    value = JSON.parse(new TextDecoder().decode(payload.subarray(2, 2 + length)));
  } catch { value = null; }
  if (!value || value.v !== 1 || typeof value.request_id !== 'string'
      || typeof value.action !== 'string') {
    rejectRequest(role, 60000, 'Yêu cầu hòm thư không hợp lệ.');
    return;
  }
  const base = { v: 1, action: value.action, request_id: value.request_id,
    ...mailboxCounts(), capacity: 30, total_inbox: mailboxState.mails.length,
    server_time: Math.floor(Date.now() / 1000) };
  const fail = (code, message) => {
    if (operation) operation.rejected = true;
    mailboxReply(role, { ...base, ok: false, error: { code, message } });
  };
  const reply = (extra) => mailboxReply(role, { ...base, ...mailboxCounts(), ...extra });
  const mail = mailboxState.mails.find((row) => row.id === value.mail_id);
  if (value.action === 'list') {
    const offset = Number(value.offset) || 0, limit = Math.max(1, Math.min(50, Number(value.limit) || 5));
    const rows = value.filter === 'unread'
      ? mailboxState.mails.filter((row) => !row.read) : mailboxState.mails;
    reply({ ok: true, rows: rows.slice(offset, offset + limit).map(mailBrief),
      total: rows.length, offset, limit, ...(value.filter === 'unread' ? { filter: 'unread' } : {}) });
    return;
  }
  if (value.action === 'delete_read') {
    const keep = [], deleted = [];
    for (const row of mailboxState.mails) {
      if (row.read && row.claimed) deleted.push(row.id); else keep.push(row);
    }
    mailboxState.mails = keep;
    await idbSet('mailbox', mailboxState);
    reply({ ok: true, deleted });
    mailboxChanged(role);
    return;
  }
  if (!mail) { fail('not_found', 'Không tìm thấy thư.'); return; }
  if (value.action === 'read') {
    if (!mail.read) { mail.read = true; await idbSet('mailbox', mailboxState); }
    reply({ ok: true, mail: mailDetail(mail) });
    mailboxChanged(role);
    return;
  }
  if (value.action === 'claim') {
    if (mail.claimed) {
      reply({ ok: true, already_claimed: true, mail: mailDetail(mail) });
      return;
    }
    const granted = await grantMailRewards(mail.rewards);
    if (granted.error) { fail('reward', granted.error); return; }
    mail.claimed = true; mail.claimed_at = Math.floor(Date.now() / 1000); mail.read = true;
    await idbSet('mailbox', mailboxState);
    for (const frame of granted.frames) send(role, frame);
    reply({ ok: true, already_claimed: false, mail: mailDetail(mail) });
    mailboxChanged(role);
    return;
  }
  if (value.action === 'delete') {
    if (!mail.claimed && mail.rewards.length) { fail('kept_unclaimed', 'Không thể xoá thư chưa nhận thưởng.'); return; }
    mailboxState.mails = mailboxState.mails.filter((row) => row !== mail);
    await idbSet('mailbox', mailboxState);
    reply({ ok: true, removed: true, mail_id: value.mail_id, deleted: [value.mail_id] });
    mailboxChanged(role);
    return;
  }
  fail('unsupported', 'Thao tác hòm thư chưa hỗ trợ.');
}
let pvpBattle = null;
let pvpTimer = 0;
const PVP_IDS = new Set([607, 600, 601, 602, 610, 215, 614, 605, 552, 509, 611, 613, 60006]);
function pvpHandle(role, data) {
  if (role !== 'GATE') return false;
  const id = msgIdOf(data);
  // Do not preload PvP catalogs on a hall refresh: the client refreshes the
  // hall at login, which would race the PvE preload and refetch the m6 catalog.
  // createPvpBattle loads them when a PvP match actually starts.
  if (id === 60006) {
    for (const frame of pvp.handle(data)) send(role, frame);
    return true;
  }
  if (!PVP_IDS.has(id)) return false;
  if (id === 600 && data[8] === 4) return false;
  if (pveRoom && [600, 601].includes(id)) {
    rejectRequest(role, id, 'Hãy rời phòng PvE trước.');
    return true;
  }
  if (![600, 601, 607].includes(id) && !pvp.room) return false;
  if (id === 552) {
    const entry = pvp.handle(data);
    if (!entry.length) { rejectRequest(role, id, 'Trận PvP không còn ở bước tải.'); return true; }
    const room = pvp.room;
    const player = pvp.characters()[0];
    // Bot tanks always share the player's primary-tank level, including a
    // garage upgrade made after the room was created.
    for (const bot of pvp.bots) bot.tankLevel = primaryTank.level;
    createPvpBattle({
      mapId: room.config.mapId, sceneId: pvp.sceneId,
      player, bots: pvp.bots, charId: accountId, name: player.name,
    }).then((battle) => {
      if (pvp.room !== room) return;
      pvpBattle = battle;
      sendBattle(role, tickFrame());
      sendBattle(role, joinFrames([entry[0], ...battle.start]));
      clearInterval(pvpTimer);
      let expSettled = false;
      pvpTimer = setInterval(() => {
        const out = battle.tick(50);
        if (out.length) sendBattle(role, joinFrames(out));
        if (battle.finished) {
          if (!expSettled) {
            expSettled = true;
            grantAccountExp(battle.won ? expRules.pvp.win : expRules.pvp.loss)
              .catch((error) => console.error('PvP EXP:', error));
            if (questCatalog && questState && applyQuestEvent(questCatalog, questState, characterProgress,
              { kind: 'pvp_match', won: battle.won }).length) {
              idbSet('quest-profile', questState).catch((error) => console.error('Quest save:', error));
            }
          }
          clearInterval(pvpTimer);
        }
      }, 50);
    }).catch((error) => {
      if (pvp.room !== room) return;
      console.error('PvP engine:', error);
      rejectRequest(role, id, 'Không mở được trận PvP. Đã đưa bạn về sảnh.');
      send(role, joinFrames(pvp.handleMessage(613)));
    });
    return true;
  }
  const frames = pvp.handle(data);
  if (!frames.length) { rejectRequest(role, id, 'Thao tác không hợp lệ với phòng bot hiện tại.'); return true; }
  for (const frame of frames) send(role, frame);
  if ([509, 611, 613].includes(id)) {
    if (pvpTimer) { clearInterval(pvpTimer); pvpTimer = 0; }
    pvpBattle = null;
  }
  return true;
}
function joinFrames(frames) {
  const total = frames.reduce((n, f) => n + f.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const f of frames) { out.set(f, at); at += f.length; }
  return out;
}
const garageTanks = [];
// The M6 battle renderer only knows the visuals listed for each tank. Garage
// rows with a zero/stale skin fall back to that tank's base appearance instead
// of failing the whole scene as unsupported.
function visualFor(tankId, external) {
  const row = tankVisuals[String(tankId)];
  const ext = Number(external) || 0;
  if (!row) return ext;
  if (row.base === ext || (row.skins || []).includes(ext)) return ext;
  return row.base || ext;
}
function readTankInstance(r) {
  const start = r.o;
  const uuid = r.str();
  const tankId = r.u32();
  const levelAt = r.o; const level = r.u8();
  const expAt = r.o; const exp = r.u32();
  const flagAt = r.o; const extFlag = r.u32();
  const strengthAt = r.o; const strength = r.u8();
  const externalAt = r.o; const externalId = r.u32();
  r.u32(); r.u32(); r.u8(); r.u8(); r.u8(); r.u32();
  const haloAt = r.o; const haloId = r.u32();
  r.u8(); r.u32();
  const strengthCountAt = r.o; const strengthCount = r.u8();
  r.u32();
  const crystalAt = r.o; const crystalSchemeId = r.u8();
  r.str(); r.u32(); r.i32();
  return { uuid, tankId, level, exp, strength, strengthCount, haloId, crystalSchemeId,
    externalId: visualFor(tankId, externalId),
    selected: (extFlag & 2) !== 0, wire: r.b.subarray(start, r.o),
    levelAt: levelAt - start, expAt: expAt - start, flagAt: flagAt - start,
    strengthAt: strengthAt - start, externalAt: externalAt - start,
    haloAt: haloAt - start, strengthCountAt: strengthCountAt - start, crystalAt: crystalAt - start };
}
// UUIDs already sent by the captured S1100 seed; migrated/legacy bag rows with
// the same UUID must not be appended again on login.
function parseBagUuids(stream) {
  const uuids = new Set();
  let off = 0;
  while (off + 8 <= stream.length) {
    const len = stream[off] | (stream[off + 1] << 8);
    const id = stream[off + 2] | (stream[off + 3] << 8);
    if (!len) break;
    if (id === 1100) {
      const r = new R(stream.subarray(off + 8, off + len));
      r.u32();
      const count = r.u16();
      for (let i = 0; i < count; i++) {
        uuids.add(r.str());
        r.u32(); r.u32(); r.u32(); r.i32(); r.u8(); r.u8(); r.i32(); r.u8(); r.i32(); r.i32(); r.u32(); r.i16();
      }
    }
    off += len;
  }
  return uuids;
}
const bagItems = new Map();
function parseBagItems(stream) {
  let off = 0;
  while (off + 8 <= stream.length) {
    const len = stream[off] | (stream[off + 1] << 8);
    const id = stream[off + 2] | (stream[off + 3] << 8);
    if (!len) break;
    if (id === 1100) {
      const r = new R(stream.subarray(off + 8, off + len));
      const container = r.u32();
      const count = r.u16();
      for (let i = 0; i < count; i++) {
        const uuid = r.str();
        const itemId = r.u32();
        if (container === 6) bagItems.set(uuid, itemId);
        r.u32(); r.u32(); r.i32(); r.u8(); r.u8(); r.i32(); r.u8(); r.i32(); r.i32(); r.u32(); r.i16();
      }
    }
    off += len;
  }
}
function setExternal(tank, externalId) {
  const view = new DataView(tank.wire.buffer, tank.wire.byteOffset, tank.wire.byteLength);
  view.setUint32(tank.externalAt, externalId >>> 0, true);
  tank.externalId = externalId;
  if (pvp.player.externals) pvp.player.externals[tank.tankId] = externalId;
  if (tank === primaryTank) pvp.player.externalId = externalId;
}
function readGarageRows(stream) {
  const rows = [];
  let off = 0;
  while (off + 8 <= stream.length) {
    const len = stream[off] | (stream[off + 1] << 8);
    const id = stream[off + 2] | (stream[off + 3] << 8);
    if (id === 1150) {
      const r = new R(stream.subarray(off + 8, off + len));
      const count = r.u16();
      for (let i = 0; i < count; i++) rows.push(readTankInstance(r));
    }
    if (!len) break;
    off += len;
  }
  return rows;
}
function parseGarage(stream, savedUuid, savedSkins) {
  garageTanks.push(...readGarageRows(stream));
  for (const [uuid, externalId] of Object.entries(savedSkins || {})) {
    const tank = garageTanks.find((row) => row.uuid === uuid);
    if (tank && Number.isInteger(Number(externalId))) setExternal(tank, Number(externalId));
  }
  setPrimary(garageTanks.find((t) => t.uuid === savedUuid) || garageTanks.find((t) => t.selected) || garageTanks[0]);
  pvp.player.externals = Object.fromEntries(garageTanks.map((t) => [t.tankId, t.externalId]));
  pvp.player.levels = Object.fromEntries(garageTanks.map((t) => [t.tankId, t.level]));
  for (const bot of pvp.bots) bot.externalId = visualFor(bot.tankId, bot.externalId);
}
function patchTank(tank, values) {
  const view = new DataView(tank.wire.buffer, tank.wire.byteOffset, tank.wire.byteLength);
  for (const [key, at, write] of [
    ['level', tank.levelAt, 'u8'], ['exp', tank.expAt, 'u32'], ['strength', tank.strengthAt, 'u8'],
    ['strengthCount', tank.strengthCountAt, 'u8'], ['haloId', tank.haloAt, 'u32'],
    ['crystalSchemeId', tank.crystalAt, 'u8'],
  ]) {
    if (values[key] === undefined) continue;
    const value = Number(values[key]) || 0;
    if (write === 'u8') view.setUint8(at, value & 255);
    else view.setUint32(at, value >>> 0, true);
    tank[key] = value;
  }
}

function itemRow(templateId, { uuid, count = 1, slotNo = 0 } = {}) {
  const wire = new Writer().string(uuid).u32(templateId).u32(0).u32(0).i32(count)
    .u8(0).u8(0).i32(0).u8(0).i32(0).i32(0).u32(Math.floor(Date.now() / 1000)).i16(slotNo).finish();
  return { uuid, templateId, count, slotNo, wire, lifeTime: 0, extFlag: 0,
    level: 0, upgradeLevel: 0, exp: 0, rank: 0 };
}

/** Local-only grants so rename/halo flows are reachable with the captured bags. */
async function seedInventory(seeded = {}) {
  let changed = false;
  const ensure = (type, templateId, uuid) => {
    const key = `${type}:${templateId}`;
    if (seeded[key]) return;
    seeded[key] = true;
    let container = inventoryState.get(type);
    if (!container) { container = { notifyType: 3, rows: [] }; inventoryState.set(type, container); }
    if (container.rows.some((row) => Number(row.templateId) === templateId)) return;
    const slotNo = container.rows.reduce((max, row) => Math.max(max, Number(row.slotNo) || 0), -1) + 1;
    container.rows.push(itemRow(templateId, { uuid, slotNo }));
    changed = true;
  };
  ensure(2, 2600002, 'seed-rename-card');
  ensure(9, 5500002, 'seed-halo-5500002');
  const ensureCount = (type, templateId, uuid, count) => {
    const key = `${type}:${templateId}`;
    if (seeded[key]) return;
    seeded[key] = true;
    let container = inventoryState.get(type);
    if (!container) { container = { notifyType: 3, rows: [] }; inventoryState.set(type, container); }
    if (container.rows.some((row) => Number(row.templateId) === templateId)) return;
    const slotNo = container.rows.reduce((max, row) => Math.max(max, Number(row.slotNo) || 0), -1) + 1;
    container.rows.push(itemRow(templateId, { uuid, count, slotNo }));
    changed = true;
  };
  const crystals = Object.values(crystalCatalog?.items || {}).filter((row) => row.level === 1);
  for (const type of [2, 3, 4]) {
    const row = crystals.find((item) => item.type === type);
    if (row) ensureCount(10, row.itemId, `seed-crystal-${row.itemId}`, 20);
  }
  ensureCount(3, 8000024, 'seed-crystal-pieces', 5000);
  ensureCount(3, 3800001, 'seed-strength-material', 50);
  ensureCount(3, 4400001, 'seed-rank-material', 20);
  if (changed) await idbSet('inventory', inventoryState);
}

function seedMailbox() {
  const mail = {
    id: `mail-${crypto.randomUUID().replace(/-/g, '')}`,
    subject: 'Quà tân thủ', body: 'Món quà nhỏ từ quản trị offline. Nhấn Nhận để cộng Xu.',
    sender: 'Quản trị offline', created_at: Math.floor(Date.now() / 1000),
    read: false, claimed: false, claimed_at: null, expires_at: null,
    recipient: { id: accountId, name: profile.name || 'Người chơi' },
    rewards: [{ kind: 'currency', id: 'cash', quantity: 1000, name: 'Xu', category: 'Tiền' }],
    claim_policy: 'all_or_nothing',
  };
  return { mails: [mail] };
}
function setPrimary(tank) {
  const updates = [];
  for (const row of new Set([primaryTank || garageTanks.find((t) => t.selected), tank])) {
    if (!row) continue;
    const flags = new DataView(row.wire.buffer, row.wire.byteOffset, row.wire.byteLength);
    flags.setUint32(row.flagAt, (flags.getUint32(row.flagAt, true) & ~2) | (row === tank ? 2 : 0), true);
    row.selected = row === tank;
    updates.push(encodeFrame(1151, new Writer().add(row.wire).u8(8).finish()));
  }
  primaryTank = tank;
  Object.assign(pvp.player, { tankId: tank.tankId, tankLevel: tank.level,
    tankStrength: tank.strength, externalId: tank.externalId, haloId: tank.haloId });
  pvp.tankId = tank.tankId; pvp.tankLevel = tank.level;
  pvp.player.levels = Object.fromEntries(garageTanks.map((row) => [row.tankId, row.level]));
  pvp.player.strengths = Object.fromEntries(garageTanks.map((row) => [row.tankId, row.strength]));
  pvp.player.halos = Object.fromEntries(garageTanks.map((row) => [row.tankId, row.haloId]));
  return updates;
}

function drain(role) {
  const b = buffers[role];
  const len = Atomics.load(b.header, 0);
  if (len <= 0) return null;
  const bytes = b.data.slice(0, len);
  Atomics.store(b.header, 0, 0);
  return bytes;
}
function post(message) {
  if (operation) operation.messages.push(message);
  else self.postMessage(message);
}
function send(role, bytes) { post({ role, out: Array.from(bytes) }); }
// Battle engines own their state independently of lobby transactions.
function sendBattle(role, bytes) { self.postMessage({ role, out: Array.from(bytes) }); }

let dispatchTail = Promise.resolve();
let operation = null;
const MUTATIONS = new Set([75, 78, 79, 88, 153, 155, 157, 158, 159, 166, 200,
  203, 204, 207, 210, 250, 424, 425, 426, 427, 430, 60000, 60004, 60008]);

function savedMemory() {
  return structuredClone({ walletState, inventoryState, garageState, garageProgress,
    mailboxState, settingsState, cosmeticState, companionState, crystalState,
    profile, enter, frames, tanks: garageTanks, primaryUuid: primaryTank?.uuid,
    player: pvp.player, roomTankId: pvp.tankId, roomTankLevel: pvp.tankLevel });
}
function restoreMemory(saved) {
  ({ walletState, inventoryState, garageState, garageProgress, mailboxState,
    settingsState, cosmeticState, companionState, crystalState, profile, enter, frames } = saved);
  garageTanks.splice(0, garageTanks.length, ...saved.tanks);
  primaryTank = garageTanks.find((tank) => tank.uuid === saved.primaryUuid);
  pvp.player = saved.player;
  pvp.tankId = saved.roomTankId; pvp.tankLevel = saved.roomTankLevel;
}
async function dispatch(role, data) {
  const id = msgIdOf(data);
  if (role !== 'GATE' || !MUTATIONS.has(id)) return handle(role, data);
  // Each native operation owns validation, mutation, writes and acknowledgement.
  // Buffer writes/packets so a failed commit restores memory as well as disk.
  const saved = savedMemory();
  operation = { writes: new Map(), messages: [], rejected: false };
  try {
    await handle(role, data);
    const pending = operation;
    if (pending.rejected) restoreMemory(saved);
    else if (pending.writes.size) await idbSetMany([...pending.writes]);
    operation = null; // Nothing after commit may roll back a durable result.
    for (const message of pending.messages) self.postMessage(message);
  } catch (error) {
    if (operation) {
      restoreMemory(saved);
      operation = null;
      if(id===60004||id===60008){
        send(role,await offlineEconomy.failure(id,data.subarray(8),error));return;
      }
    }
    throw error;
  }
}
function enqueue(role, data) {
  dispatchTail = dispatchTail.then(() => dispatch(role, data))
    .catch((error) => rejectRequest(role, msgIdOf(data), error.message || 'Không xử lý được thao tác.'));
  return dispatchTail;
}

let frames;
let profile = { name: '', body: '' };
let token = 'js-offline-token';
let enter = null;
let walletState = null;
let inventoryState = null;
let garageState = null;
let garageProgress = null;
let garageCatalog = null;
let accountCatalog = null;
let crystalCatalog = null;
let mailboxState = null;
let settingsState = null;
let cosmeticState = null;
let companionState = null;
let crystalState = null;
let economyCatalogPromise;
const offlineEconomy = new OfflineEconomy({
  guard() { if (pve || pvpBattle || pveRoom || pvp.phase !== 'lobby') throw new Error('Chỉ giao dịch kho ở sảnh.'); },
  snapshot() { return { inventory: inventoryState, wallet: walletState, companions: companionState, garage: garageState, tanks: garageTanks }; },
  shopPlan(state,intent,catalog) { return shopPlan(state,intent,catalog,(draft,reward,descriptor)=>{
    if(reward.kind==='currency') {
      const index=({cash:0,golden:1,gift:2})[reward.id];
      if(index===undefined||reward.quantity>0x7fffffff-draft.wallet.currency[index])throw Error('Ví vượt giới hạn.');
      draft.wallet.currency[index]+=reward.quantity;return;
    }
    if(reward.kind==='tank') {
      if(reward.quantity!==1||draft.tanks.some(t=>t.tankId===reward.id))throw Error('Tank đã sở hữu hoặc số lượng không hợp lệ.');
      const external=garageCatalog.levels?.[reward.id+':1']?.externalId;
      if(!external)throw Error('Tank chưa có dữ liệu cấp 1.');
      const uuid='shop-tank-'+crypto.randomUUID().replace(/-/g,'');
      const wire=new Writer().string(uuid).u32(reward.id).u8(1).u32(0).u32(0).u8(0).u32(external)
        .u32(0).u32(0).u8(0).u8(0).u8(0).u32(0).u32(0).u8(0).u32(Math.floor(Date.now()/1000))
        .u8(0).u32(0).u8(0).string('').u32(0).i32(0).finish();
      draft.tanks.push(readTankInstance(new R(wire)));return;
    }
    const type=descriptor.container,container=draft.inventory.get(type)||{notifyType:3,rows:[]};
    draft.inventory.set(type,container);
    let remaining=reward.quantity;const max=Number(descriptor.stack_max)||1;
    if(!descriptor.unique)for(const row of container.rows) {
      if(row.templateId!==reward.id||row.level||row.upgradeLevel||row.lifeTime)continue;
      const take=Math.min(remaining,Math.max(0,max-row.count));row.count+=take;remaining-=take;
    }
    const occupied=new Set(container.rows.map(r=>r.slotNo));
    while(remaining){let slot=0;while(occupied.has(slot))slot++;
      if(slot>=(type===4?100:type===7?80:135))throw Error('Túi vật phẩm đã đầy.');
      const take=Math.min(remaining,max),row=itemRow(reward.id,{uuid:'shop-'+crypto.randomUUID().replace(/-/g,''),count:take,slotNo:slot});
      if(descriptor.level)patchItem(row,{level:descriptor.level});
      container.rows.push(row);occupied.add(slot);remaining-=take;
    }
  }); },
  selectShop,
  catalog() { return economyCatalogPromise ||= fetch(new URL('./economy-catalog.json',import.meta.url)).then(r=>{if(!r.ok)throw Error('Không tải được danh mục kinh tế.');return r.json();}); },
  receipt(id,operationId) { return idbGet(`extension-receipt:${id}:${operationId}`); },
  replay(id) {
    for(const type of [2,3,5,6])send('GATE',containerFrame(type,inventoryState.get(type)?.rows||[],3));
    send('GATE',currencyFrame());send('GATE',companionActiveFrame(companionState.active));
    if(id===60008)send('GATE',buildGarageFrame(garageTanks,1,0));
  },
  async commit(id,plan,receipt) {
    inventoryState=plan.state.inventory;walletState=plan.state.wallet;companionState=plan.state.companions;
    if(id===60008) {
      garageTanks.splice(0,garageTanks.length,...plan.state.tanks);
      primaryTank=garageTanks.find(t=>t.uuid===primaryTank?.uuid)||garageTanks[0];
      for(const tank of garageTanks)await persistGarageProgress(tank);
      setPrimary(primaryTank);
    }
    for(const container of inventoryState.values()) for(const row of container.rows)
      patchItem(row,{count:row.count,level:row.level,exp:row.exp});
    if(id===60004 && receipt.quote.kind==='feed') {
      const catalog=await this.catalog();
      const pet=inventoryState.get(5)?.rows.find(row=>row.uuid===companionState.active);
      if(pet) {
        const item=catalog.items[pet.templateId],booster=catalog.helpers[item?.iReuseA];
        if(!booster)throw Error('Trợ thủ chủ chiến thiếu cấu hình score.');
        const tables={costs:new Map(catalog.costs.map(row=>[`${row.nType}:${row.nLevel}`,row]))};
        companionState.score=companionAttributes(tables,pet,booster).score;
      } else companionState.score=0;
    }
    await idbSet('inventory',inventoryState);await idbSet('wallet-stamina',walletState);
    await idbSet('companions',companionState);await idbSet(`extension-receipt:${id}:${receipt.operation_id}`,receipt);
    for(const type of [2,3,5,6])send('GATE',containerFrame(type,inventoryState.get(type)?.rows||[],3));
    send('GATE',currencyFrame());send('GATE',companionActiveFrame(companionState.active));
    if(id===60004 && receipt.quote.kind==='feed') {
      const q=receipt.quote;
      send('GATE',companionFrame(31,1,0,q.helper_uuid,q.previous_level,q.current_level));
    }
    if(id===60008)send('GATE',buildGarageFrame(garageTanks,1,0));
  },
});
let started = false;
let handshook = { AUTH: false, GATE: false };
let initDone;
const initPromise = new Promise((resolve) => { initDone = resolve; });

/** Rebuild S1016 from the capture with the saved name/currency/thew. */
function syncEnter() {
  if (!frames || !walletState) return enter;
  enter = patchCharacter(frames.gateEnter, {
    name: profile.name, ...walletState,
    ...(characterProgress ? { level: characterProgress.level, exp: characterProgress.exp } : {}),
    avatarId: cosmeticState?.avatarId, decorateId: cosmeticState?.decorateId,
  });
  return enter;
}

/** Packets appended after the captured login batch so saved state wins. */
function restoreFrames() {
  const out = [];
  if (garageState?.rows?.length) out.push(buildGarageFrame(garageState.rows, 1, 0));
  if (inventoryState) {
    for (const [type, value] of inventoryState) {
      if (Number(type) === 6) continue; // pve-bag owns container 6; empty reset frames still matter.
      out.push(containerFrame(Number(type), value.rows, 3));
    }
  }
  if (settingsState) {
    if (Number.isInteger(settingsState.flags)) out.push(settingFlagsFrame(settingsState.flags));
    if (settingsState.options && typeof settingsState.options === 'object') {
      out.push(playerOptionsFrame(settingsState.options));
    }
  }
  if (companionState?.active) out.push(companionActiveFrame(companionState.active));
  return out;
}

async function load() {
  frames = {};
  const raw = await (await fetch(new URL('./frames.json', import.meta.url), { cache: 'no-store' })).json();
  for (const [key, value] of Object.entries(raw)) frames[key] = b64(value);
  try { tankVisuals = await (await fetch(new URL('./engine/tank-visuals.json', import.meta.url))).json() || {}; } catch {}
  try { garageCatalog = await (await fetch(new URL('../m8_garage_catalog.json', import.meta.url))).json(); } catch { garageCatalog = null; }
  try { accountCatalog = await (await fetch(new URL('../m8_account_catalog.json', import.meta.url))).json(); } catch { accountCatalog = null; }
  try { crystalCatalog = await (await fetch(new URL('../m8_crystal_catalog.json', import.meta.url))).json(); } catch { crystalCatalog = null; }
  const optionalJson = (url, fallback) => fetch(url, {signal:AbortSignal.timeout(15000)}).then(r=>r.json()).catch(()=>fallback);
  levelCatalogReady = optionalJson(new URL('../m83_chrome_catalog.json', import.meta.url), null).then(v=>{ levelCatalog = v?.levels || null; });
  optionalJson(new URL('./exp-rules.json', import.meta.url), null).then(v=>{ if(v) expRules = v; });
  questCatalogReady = optionalJson(new URL('./quest-catalog.json', import.meta.url), null).then(v=>{ questCatalog = v || null; });
  await Promise.race([initPromise, new Promise((resolve) => setTimeout(resolve, 100))]);
  setProgressProfile(await idbGet('pve-profile'), (profile) => idbSetMany([['pve-profile', structuredClone(profile)]]));
  const savedGarage = await idbGet('garage-state');
  const seedMarker = await idbGet('seed-v1');
  const fresh = !self.__reviewLegacy && !seedMarker && !savedGarage?.rows?.length;
  clearSkinsOnLogin = fresh && !(await idbGet('skins-cleared-v1'));
  const seed = parseBagUuids(frames.gateExtra1100 || new Uint8Array());
  const saved = await idbGet('pve-bag');
  const starter = fresh ? [
    { uuid: 'starter-3000004', itemId: 3000004, count: 10, slotNo: 0 },
    { uuid: 'starter-3000147', itemId: 3000147, count: 10, slotNo: 1 },
  ] : null;
  setBag(fresh ? starter : (Array.isArray(saved) ? saved.filter((item) => !seed.has(item.uuid)) : saved),
    (items) => idbSetMany([['pve-bag', structuredClone(items)]]));
  const character = parseCharacter(frames.gateEnter);
  characterProgress = await idbGet('character-progress');
  if (!characterProgress) {
    characterProgress = fresh ? { level: 1, exp: 0 }
      : { level: character?.level || 36, exp: character?.exp || 0 };
    await idbSet('character-progress', characterProgress);
  }
  questState = normalizeQuestState(await idbGet('quest-profile'));
  walletState = await idbGet('wallet-stamina');
  if (fresh) {
    walletState = walletState || { currency: character?.currency || [0, 0, 0, 0, 0, 0],
      thew: character?.thew ?? 200, thewBuy: character?.thewBuy ?? 0, thewVip: 0 };
    walletState.currency = [100, 0, 1000, 0, 0, 0];
    await idbSet('wallet-stamina', walletState);
  } else if (!walletState && character) {
    walletState = { currency: character.currency, thew: character.thew, thewBuy: character.thewBuy, thewVip: 0 };
    await idbSet('wallet-stamina', walletState);
  }
  inventoryState = await idbGet('inventory') || parseContainers(frames.gateGarage);
  const seeded = await idbGet('seeded-items') || {};
  await seedInventory(seeded);
  await idbSet('seeded-items', seeded);
  await idbSet('inventory', inventoryState);
  settingsState = await idbGet('player-settings') || null;
  garageProgress = await idbGet('garage-progress') || {};
  mailboxState = await idbGet('mailbox') || seedMailbox();
  await idbSet('mailbox', mailboxState);
  cosmeticState = await idbGet('cosmetic') || {
    avatarId: character?.avatarId || 0, decorateId: character?.decorateId || 0,
  };
  companionState = await idbGet('companions') || { active: '' };
  crystalState = await idbGet('crystals') || {
    boards: {
      1: { boardId: 1, name: 'Bảng 1', items: Array(30).fill(0) },
      2: { boardId: 2, name: 'Bảng 2', items: Array(30).fill(0) },
    },
  };
  await idbSet('crystals', crystalState);
  syncEnter();
  parseBagItems(frames.gateGarage);
  garageTanks.length = 0;
  let garageSource;
  if (savedGarage?.rows?.length) garageSource = buildGarageFrame(savedGarage.rows, 1, 0);
  else if (fresh) {
    const captured = readGarageRows(frames.gateGarage).find((tank) => tank.tankId === 10000035);
    if (!captured) throw new Error('Không tìm thấy Pegasus trong capture.');
    const row = { ...captured, wire: new Uint8Array(captured.wire) };
    patchTank(row, { level: 3, exp: 0, strength: 0, strengthCount: 0, haloId: 0, crystalSchemeId: 0 });
    garageSource = buildGarageFrame([row], 1, 0);
  } else garageSource = frames.gateGarage;
  parseGarage(garageSource, await idbGet('primary-tank'), await idbGet('garage-skins'));
  if (fresh) {
    const pegasus = garageTanks.find((tank) => tank.tankId === 10000035);
    patchTank(pegasus, { level: 3 });
    setPrimary(pegasus);
  }
  for (const tank of garageTanks) if (garageProgress[tank.uuid]) patchTank(tank, garageProgress[tank.uuid]);
  setPrimary(primaryTank); // Derive battle state only after saved progression is applied.
  if (characterProgress) pvp.player.level = characterProgress.level;
  questCatalogReady.then(()=>{ if (questCatalog && questState) {
    initQuestProgress(questCatalog, questState, characterProgress, primaryTank?.level || 1);
    idbSet('quest-profile', questState).catch(()=>{});
  }});
  // parseGarage patches skin ids into the captured frame views; persist copies.
  garageState = { rows: garageTanks.map((tank) => ({
    uuid: tank.uuid, tankId: tank.tankId, level: tank.level,
    externalId: tank.externalId, wire: new Uint8Array(tank.wire),
  })) };
  await idbSet('garage-state', garageState);
  gateGarageFrame = fresh ? buildGarageFrame(garageState.rows, 1, 0) : frames.gateGarage;
  await idbSet('seed-v1', { version: 1, at: Date.now() });
  self.postMessage({ buffers: { AUTH: buffers.AUTH.sab, GATE: buffers.GATE.sab } });
  self.postMessage({ ready: true, profile });
  for (const role of ROLES) { send(role, frames.handshake); handshook[role] = true; }
  started = true;
  preloadPveCatalogs().catch(() => {});
  setInterval(() => {
    for (const role of ROLES) {
      const data = drain(role);
      if (data) enqueue(role, data);
    }
  }, 8);
}

function startPveRoom(role) {
  pveRoom.sceneId = nextPveScene++;
  send(role, s1705({ sceneId: pveRoom.sceneId, mapId: pveRoom.mapId, roomType: 4, characters: [pvePlayer()] }));
}
function pvePlayer() {
  const { tankId, level, externalId } = primaryTank;
  return { ...OFFLINE_PLAYER, name: profile.name, tankId, tankLevel: level, externalId, ready: 1,
    level: characterProgress?.level ?? OFFLINE_PLAYER.level };
}
function leavePve(role) {
  const sceneId = pveRoom?.sceneId;
  clearInterval(pveTimer);
  pve = pveRoom = null;
  if (sceneId) send(role, joinFrames([s1707(0, sceneId, accountId), s1017()]));
  else send(role, s1701(1, accountId, accountId));
}
async function enterPveScene(role, room) {
  try {
    const { tankId, tankLevel } = pvePlayer();
    const session = await createPveBattle({ mapId: room.requestedMapId, tankId, level: tankLevel, name: profile.name, sceneId: room.sceneId });
    if (pveRoom !== room) return;
    pve = session;
    sendBattle(role, tickFrame());
    sendBattle(role, joinFrames([s1586(0, 0), ...session.start]));
    let expSettled = false;
    pveTimer = setInterval(() => {
      const out = session.tick(50);
      if (out.length) sendBattle(role, joinFrames(out));
      if (session.finished) {
        if (!expSettled) {
          expSettled = true;
          const gain = session.won
            ? expRules.pve.winBase + expRules.pve.winPerDifficulty * Number(session.difficulty || 0)
            : expRules.pve.loss;
          grantAccountExp(gain).catch((error) => console.error('PvE EXP:', error));
          if (session.won && questCatalog && questState && applyQuestEvent(questCatalog, questState, characterProgress,
            { kind: 'pve_win' }).length) {
            idbSet('quest-profile', questState).catch((error) => console.error('Quest save:', error));
          }
        }
        clearInterval(pveTimer);
        pve = null;
      }
    }, 50);
  } catch (error) {
    if (pveRoom !== room) return;
    console.error('PvE engine:', error);
    rejectRequest(role, 552, 'Không mở được trận PvE. Đã đưa bạn về sảnh.');
    leavePve(role);
  }
}

let skinCatalog = null;
async function skinRows() {
  if (!skinCatalog) skinCatalog = await (await fetch(new URL('../m8_garage_catalog.json', import.meta.url))).json();
  return skinCatalog.skins || [];
}
async function changeSkin(role, data) {
  const r = new R(data.subarray(8));
  const uuid = r.str();
  const skinUuid = r.str();
  r.u8();
  const tank = garageTanks.find((row) => row.uuid === uuid);
  if (!tank) throw new Error('Không tìm thấy tank trong Garage.');
  let externalId;
  if (!skinUuid) externalId = Number(tankVisuals[String(tank.tankId)]?.base) || 0;
  else if (skinUuid.startsWith('level-look:')) externalId = Number(skinUuid.slice('level-look:'.length));
  else {
    const itemId = bagItems.get(skinUuid);
    const skin = (await skinRows()).find((row) => String(row.tankId) === String(tank.tankId) && String(row.itemId) === String(itemId));
    if (!skin) throw new Error('Trang phục này chưa có trong kho hoặc chưa được hỗ trợ.');
    externalId = Number(skin.externalId);
  }
  if (!Number.isInteger(externalId) || externalId < 0) throw new Error('Ngoại hình tank không hợp lệ.');
  setExternal(tank, externalId);
  const saved = await idbGet('garage-skins') || {};
  saved[uuid] = externalId;
  await idbSet('garage-skins', saved);
  send(role, encodeFrame(1151, new Writer().add(tank.wire).u8(10).finish()));
}

async function handle(role, data) {
  if (!frames || data.length < 4) return;
  if (pvpBattle && role === 'GATE' && [501, 503, 510, 514].includes(msgIdOf(data))) {
    const out = pvpBattle.handle(msgIdOf(data), data.subarray(8));
    if (out.length) send(role, joinFrames(out));
    return;
  }
  const id = msgIdOf(data);
  if (pvpHandle(role, data)) return;
  if (role === 'AUTH') {
    if (id === 52) send(role, frames.auth903);
    else if (id === 51) send(role, frames.authLogin);
    return;
  }
  if (id === 60004 || id === 60008) { send(role,await offlineEconomy.handle(id,data.subarray(8))); return; }
  if (id === 60010 || id === 60012) { await questHandle(role, id, data.subarray(8)); return; }
  if (id === 52) send(role, frames.gate903);
  else if (id === 54) send(role, frames.gate1008);
  else if (id === 56) send(role, enter);
  else if (id === 72) send(role, frames.gateGarage);
  else if (id === 165) {
    const clearSkins = clearSkinsOnLogin;
    clearSkinsOnLogin = false;
    if (clearSkins) idbSet('skins-cleared-v1', { at: Date.now() }).catch(() => {});
    send(role, joinFrames([frames.gateExtra1100, frames.gateFinal, ...cityLoginFrames(), ...bagLoginFrames(), ...restoreFrames(),
      ...(clearSkins ? [containerFrame(6, [], 3)] : [])]));
  }
  else if (id === 600 || id === 304) {
    const reader = new Reader(data.subarray(8));
    if (id === 600) {
      if (reader.u8() !== 4) throw new Error('Loại phòng chưa được hỗ trợ.');
      reader.u8();
    }
    const room = resolveRequest(reader.u32());
    if (pvp.room) throw new Error('Hãy rời phòng PvP trước.');
    if (pveRoom?.sceneId) throw new Error('Hãy rời trận PvE hiện tại trước.');
    if (!canEnterPve(room.requestedMapId)) throw new Error('Màn PvE này chưa được mở khóa.');
    pveRoom = room;
    if (id === 304) return startPveRoom(role);
    send(role, s1700({ ...CAPTURED_OFFLINE_ROOM, config: { mapId: room.mapId },
      name: `PvE — ${NAMES[room.mapId]}${room.difficulty ? ' (Khó offline)' : ''}`,
    }, [pvePlayer()]));
  }
  else if (id === 602 && pveRoom && !pveRoom.sceneId) {
    if (data[8] === 1) leavePve(role);
    else if (data[8] === 24) startPveRoom(role);
    else rejectRequest(role, id, 'Thao tác này không dùng được trong phòng PvE.');
  }
  else if (id === 605 && pveRoom?.sceneId) {
    const r = new Reader(data.subarray(8));
    if (r.u32() !== pveRoom.sceneId || r.u32() !== accountId) throw new Error('Trận PvE không còn hiệu lực.');
    send(role, s1709(accountId, r.u32(), r.u32()));
  }
  else if (id === 552 && pveRoom?.sceneId) {
    if (new Reader(data.subarray(8)).u32() !== pveRoom.sceneId) throw new Error('Trận PvE không còn hiệu lực.');
    if (!pveRoom.entering) { pveRoom.entering = true; void enterPveScene(role, pveRoom); }
  }
  else if ((id === 509 || id === 613) && pveRoom?.sceneId) {
    if (id === 613 && pve) throw new Error('Trận PvE chưa kết thúc.');
    if (id === 509 && new Reader(data.subarray(8)).u32() !== pveRoom.sceneId) throw new Error('Trận PvE không còn hiệu lực.');
    leavePve(role);
  }
  else if (id === 207) await changeSkin(role, data);
  else if (id === 200) {
    const uuid = new Reader(data.subarray(8)).string();
    const tank = garageTanks.find((t) => t.uuid === uuid);
    if (!tank) throw new Error('Không tìm thấy tank trong Garage.');
    await idbSet('primary-tank', uuid);
    send(role, joinFrames(setPrimary(tank)));
  }
  else if (pve && [501, 503, 510].includes(id)) {
    const out = pve.handle(id, data.subarray(8));
    if (out.length) send(role, joinFrames(out));
  }
  else if (id === 79) {
    const flags = new R(data.subarray(8)).u32();
    settingsState = { ...(settingsState || {}), flags };
    await idbSet('player-settings', settingsState);
    send(role, settingFlagsFrame(flags));
  }
  else if (id === 88) {
    const payload = data.subarray(8);
    const length = payload[0] | (payload[1] << 8);
    const options = JSON.parse(new TextDecoder().decode(payload.subarray(2, 2 + length)));
    if (!options || typeof options !== 'object' || Array.isArray(options)) throw new Error('Tuỳ chọn nhân vật không hợp lệ.');
    for (const key of ['skillSlot', 'keyBoardSet']) {
      if (key in options && !Array.isArray(options[key])) throw new Error('Tuỳ chọn nhân vật không hợp lệ.');
    }
    settingsState = { ...(settingsState || {}), options };
    await idbSet('player-settings', settingsState);
    send(role, playerOptionsFrame(options));
  }
  else if (id === 153) {
    const r = new R(data.subarray(8));
    const container = r.u32(), slot = r.i16();
    try { r.str(); r.i32(); r.u8(); } catch { /* legacy padding */ }
    const type = Number(container);
    if (![4, 7].includes(type) || slot < (type === 7 ? -1 : 0)) {
      rejectRequest(role, 153, 'Chỉ hỗ trợ chọn avatar/nền đã sở hữu.'); return;
    }
    const rows = inventoryState.get(type)?.rows || [];
    const item = slot === -1 ? null : inventorySlot(inventoryState.get(type), slot);
    const cosmetic = item && Object.values(accountCatalog?.cosmetics || {})
      .find((row) => Number(row.itemId) === Number(item.templateId) && Number(row.containerType) === type);
    if (slot !== -1 && (!item || !cosmetic)) {
      rejectRequest(role, 153, 'Không tìm thấy avatar/nền vĩnh viễn trong túi.'); return;
    }
    for (const row of rows) {
      patchItem(row, { extFlag: (Number(row.extFlag || 0) & ~32) | (row === item ? 32 : 0) });
    }
    if (type === 4) cosmeticState.avatarId = item ? Number(item.templateId) : 0;
    else cosmeticState.decorateId = item ? Number(item.templateId) : 0;
    await idbSet('inventory', inventoryState);
    await idbSet('cosmetic', cosmeticState);
    syncEnter();
    send(role, containerFrame(type, rows, 3));
    send(role, type === 4 ? avatarFrame(cosmeticState.avatarId)
      : characterFieldFrame(1, cosmeticState.decorateId));
  }
  else if (id === 250) {
    const r = new R(data.subarray(8));
    const kind = r.i32(), goods = r.u32(), coin = r.u32(), price = r.i32(), count = r.i32();
    const entries = r.u16();
    const payments = [];
    for (let i = 0; i < entries; i += 1) payments.push([r.u32(), r.i32()]);
    const row = Object.values(accountCatalog?.cosmetics || {})
      .find((entry) => Number(entry.goodsId) === goods);
    const walletIndex = { 1: 0, 2: 1, 3: 2 }[Number(coin)];
    if (!row || kind !== 1 || count !== 1 || Number(row.coinType) !== Number(coin)
        || Number(row.price) !== price || walletIndex === undefined
        || payments.length !== 1 || Number(payments[0][0]) !== Number(coin)
        || Number(payments[0][1]) !== price) {
      rejectRequest(role, 250, 'Yêu cầu mua avatar/nền không hợp lệ.'); return;
    }
    const type = Number(row.containerType);
    const owned = (inventoryState.get(type)?.rows || [])
      .some((item) => Number(item.templateId) === Number(row.itemId));
    if (owned) { rejectRequest(role, 250, 'Bạn đã sở hữu món này vĩnh viễn.'); return; }
    if ((walletState.currency[walletIndex] || 0) < price) {
      rejectRequest(role, 250, 'Bạn không đủ tiền để mua món này.'); return;
    }
    const capacity = type === 4 ? 100 : 80;
    if ((inventoryState.get(type)?.rows.length || 0) >= capacity) {
      rejectRequest(role, 250, 'Túi avatar/nền đã đầy.'); return;
    }
    walletState.currency[walletIndex] -= price;
    addInventoryItem(type, Number(row.itemId), 1);
    await idbSet('wallet-stamina', walletState);
    await idbSet('inventory', inventoryState);
    syncEnter();
    send(role, joinFrames([currencyFrame(2, 0),
      containerFrame(type, inventoryState.get(type).rows, 2)]));
  }
  else if (id === 157) {
    const r = new R(data.subarray(8));
    const slot = r.i16();
    const item = inventorySlot(inventoryState.get(5), slot);
    if (!item) { rejectRequest(role, 157, 'Không tìm thấy trợ thủ.'); return; }
    const previous = Number(item.upgradeLevel || 0);
    if (previous >= 10) { rejectRequest(role, 157, 'Trợ thủ đã đạt giới hạn nâng.'); return; }
    if (!takeItem(3, 3800001, 1)) {
      rejectRequest(role, 157, 'Không đủ nguyên liệu trợ thủ.'); return;
    }
    patchItem(item, { upgradeLevel: previous + 1 });
    await idbSet('inventory', inventoryState);
    send(role, joinFrames([companionFrame(32, 1, 0, item.uuid, previous, previous + 1),
      containerFrame(3, inventoryState.get(3).rows, 3), containerFrame(5, inventoryState.get(5).rows, 3)]));
  }
  else if (id === 158) {
    const r = new R(data.subarray(8));
    const slot = r.i16(), materialCount = r.u16();
    const slots = [];
    for (let i = 0; i < materialCount; i += 1) slots.push(r.i16());
    const item = inventorySlot(inventoryState.get(5), slot);
    if (!item) { rejectRequest(role, 158, 'Không tìm thấy trợ thủ.'); return; }
    const previous = Number(item.rank || 0);
    if (previous >= 5) { rejectRequest(role, 158, 'Trợ thủ đã đạt giới hạn sao.'); return; }
    const materials = new Set(slots);
    for (const material of materials) {
      if (!inventorySlot(inventoryState.get(3), material)) {
        rejectRequest(role, 158, 'Vật liệu tăng tỷ lệ không hợp lệ.'); return;
      }
    }
    if (materials.size) {
      for (const material of materials) {
        const row = inventorySlot(inventoryState.get(3), material);
        if (Number(row.count) <= 1) inventoryState.get(3).rows = inventoryState.get(3).rows.filter((entry) => entry !== row);
        else patchItem(row, { count: Number(row.count) - 1 });
      }
    } else if (!takeItem(3, 4400001, 1)) {
      rejectRequest(role, 158, 'Không đủ nguyên liệu trợ thủ.'); return;
    }
    patchItem(item, { rank: previous + 1 });
    await idbSet('inventory', inventoryState);
    send(role, joinFrames([companionFrame(33, 1, 0, item.uuid, previous, previous + 1),
      containerFrame(3, inventoryState.get(3)?.rows || [], 3), containerFrame(5, inventoryState.get(5).rows, 3)]));
  }
  else if (id === 159) {
    const r = new R(data.subarray(8));
    const left = inventorySlot(inventoryState.get(5), r.i16());
    const right = inventorySlot(inventoryState.get(5), r.i16());
    if (!left || !right || left === right) { rejectRequest(role, 159, 'Hãy chọn hai trợ thủ khác nhau.'); return; }
    const a = { level: left.level || 0, exp: left.exp || 0, upgradeLevel: left.upgradeLevel || 0,
      rank: left.rank || 0 };
    const b = { level: right.level || 0, exp: right.exp || 0, upgradeLevel: right.upgradeLevel || 0,
      rank: right.rank || 0 };
    patchItem(left, b); patchItem(right, a);
    await idbSet('inventory', inventoryState);
    send(role, joinFrames([companionFrame(34, 1, 0, left.uuid, 0, 0),
      containerFrame(5, inventoryState.get(5).rows, 3)]));
  }
  else if (id === 166) {
    const r = new R(data.subarray(8));
    const uuid = r.str();
    const item = (inventoryState.get(5)?.rows || []).find((row) => row.uuid === uuid);
    if (!item) { rejectRequest(role, 166, 'Không tìm thấy trợ thủ.'); return; }
    companionState.active = companionState.active === uuid ? '' : uuid;
    await idbSet('companions', companionState);
    send(role, companionActiveFrame(companionState.active));
  }
  else if (id === 423) {
    send(role, joinFrames([crystalNamesFrame(), crystalBoardsFrame()]));
  }
  else if (id === 424) {
    const r = new R(data.subarray(8));
    const boardId = r.u32();
    const board = crystalState.boards[boardId];
    const items = Array.from({ length: 30 }, () => r.u32());
    if (!board) { rejectRequest(role, 424, 'Bảng tinh thể không hợp lệ.'); return; }
    const used = new Map();
    for (const itemId of items) if (itemId) used.set(itemId, (used.get(itemId) || 0) + 1);
    for (const [itemId, count] of used) {
      if (countItem(10, itemId) < count) {
        send(role, crystalResultFrame(1456, 1));
        rejectRequest(role, 424, 'Chưa đủ tinh thể sở hữu để lưu bảng.'); return;
      }
    }
    board.items = items;
    await idbSet('crystals', crystalState);
    send(role, joinFrames([crystalNamesFrame(), crystalBoardsFrame(), crystalResultFrame(1456, 0)]));
  }
  else if (id === 425) {
    const r = new R(data.subarray(8));
    const boardId = r.u32();
    const name = r.str();
    if (boardId < 1 || boardId > 6 || name.length > 32) {
      send(role, crystalResultFrame(1457, 1)); return;
    }
    crystalState.boards[boardId] ||= { boardId, name: '', items: Array(30).fill(0) };
    crystalState.boards[boardId].name = name;
    await idbSet('crystals', crystalState);
    send(role, joinFrames([crystalNamesFrame(), crystalResultFrame(1457, 0)]));
  }
  else if (id === 426) {
    const r = new Reader(data.subarray(8), id);
    const kind = r.u32(), count = r.u16();
    if (kind !== 1 || count < 1 || count > 1000) throw new Error('Yêu cầu bán tinh thể không hợp lệ.');
    const requested = new Map();
    for (let i = 0; i < count; i += 1) {
      const itemId = r.u32();
      requested.set(itemId, (requested.get(itemId) || 0) + 1);
    }
    const tail = r.rest();
    if (tail.length !== 0 && (tail.length !== (-(6 + 6 + count * 4) & 7) || tail.some(Boolean))) {
      throw new Error('Yêu cầu bán tinh thể bị dư dữ liệu.');
    }
    const reserved = crystalReservedCounts(crystalState);
    let pieces = 0;
    for (const [itemId, amount] of requested) {
      const row = crystalCatalog?.items?.[String(itemId)];
      if (!row || countItem(10, itemId) - (reserved[itemId] || 0) < amount) {
        rejectRequest(role, id, 'Chỉ bán tinh thể sở hữu chưa dùng trong bảng.'); return;
      }
      pieces += Number(row.sellPieces) * amount;
    }
    if (!Number.isSafeInteger(pieces) || pieces < 0 || pieces + countItem(3, 8000024) > 0x7fffffff) {
      throw new Error('Số mảnh tinh thể vượt giới hạn native.');
    }
    for (const [itemId, amount] of requested) takeItem(10, itemId, amount);
    addInventoryItem(3, 8000024, pieces);
    await idbSet('inventory', inventoryState);
    send(role, joinFrames([containerFrame(10, inventoryState.get(10)?.rows || [], 3),
      containerFrame(3, inventoryState.get(3).rows, 3), crystalSellFrame()]));
  }
  else if (id === 427) {
    const r = new R(data.subarray(8));
    const boardId = r.u32(), uuid = r.str();
    const tank = garageTanks.find((row) => row.uuid === uuid);
    if (!tank || !crystalState.boards[boardId]) {
      rejectRequest(role, 427, 'Bảng tinh thể hoặc tank không hợp lệ.'); return;
    }
    patchTank(tank, { crystalSchemeId: boardId });
    await persistGarageProgress(tank);
    send(role, tankFrame(tank, 19));
  }
  else if (id === 430) {
    const r = new R(data.subarray(8));
    const kind = r.u32();
    const pack = (crystalCatalog?.packages || []).find((row) => Number(row.kind) === kind);
    if (!pack) { rejectRequest(role, 430, 'Gói chế tạo không hợp lệ.'); return; }
    const index = { cash: 0, golden: 1, silver: 2, honor: 3, crystal: 4, presentPoint: 5 }[pack.currency];
    if (index === undefined || (walletState.currency[index] || 0) < pack.price) {
      rejectRequest(role, 430, 'Không đủ tiền để chế tạo.'); return;
    }
    const crystal = Object.values(crystalCatalog.items).find((row) => row.level === 1 && row.type === 2);
    if (!crystal) { rejectRequest(role, 430, 'Thiếu dữ liệu tinh thể.'); return; }
    walletState.currency[index] -= Number(pack.price);
    addInventoryItem(10, crystal.itemId, Number(pack.count) || 1);
    await idbSet('wallet-stamina', walletState);
    await idbSet('inventory', inventoryState);
    syncEnter();
    send(role, joinFrames([currencyFrame(2, 0), containerFrame(10, inventoryState.get(10).rows, 3),
      awardFrame(19, [{ type: 0, items: [{ itemId: crystal.itemId, count: Number(pack.count) || 1 }] }])]));
  }
  else if (id === 155) {
    const r = new R(data.subarray(8));
    const count = r.u16();
    const recipes = [];
    for (let i = 0; i < count; i += 1) recipes.push([r.u32(), r.u32()]);
    let cost = 0;
    for (const [recipeId, amount] of recipes) {
      const recipe = (crystalCatalog?.recipes || []).find((row) => Number(row.recipeId) === recipeId);
      if (!recipe || amount < 1 || amount > 999) { rejectRequest(role, 155, 'Công thức đổi không hợp lệ.'); return; }
      cost += Number(recipe.pieceCost) * amount;
    }
    if (!takeItem(3, 8000024, cost)) { rejectRequest(role, 155, 'Không đủ mảnh tinh thể.'); return; }
    const items = [];
    for (const [recipeId, amount] of recipes) {
      const recipe = (crystalCatalog?.recipes || []).find((row) => Number(row.recipeId) === recipeId);
      addInventoryItem(10, Number(recipe.itemId), Number(recipe.outputCount) * amount);
      items.push({ itemId: Number(recipe.itemId), count: Number(recipe.outputCount) * amount });
    }
    await idbSet('inventory', inventoryState);
    send(role, joinFrames([containerFrame(3, inventoryState.get(3)?.rows || [], 3),
      containerFrame(10, inventoryState.get(10)?.rows || [], 3),
      awardFrame(8, [{ type: 0, items }])]));
  }
  else if (id === 75) {
    const payload = data.subarray(8);
    const size = payload[0] | (payload[1] << 8);
    const name = size >= 1 && size <= 96
      ? new TextDecoder().decode(payload.subarray(2, 2 + size)).normalize('NFC').trim() : '';
    if (!name || [...name].length > 12 || /\p{C}|[<>&]/u.test(name)) {
      rejectRequest(role, 75, 'Tên cần từ 1–12 ký tự, không chứa ký tự điều khiển hoặc < > &.');
    } else if (profile.name === name) {
      send(role, characterFrame());
    } else {
      const container = inventoryState.get(2);
      const card = container?.rows.find((row) => Number(row.templateId) === 2600002 && Number(row.count) > 0);
      if (!card) { rejectRequest(role, 75, 'Cần 1 Thẻ Đổi Tên để đổi tên nhân vật.'); return; }
      card.count -= 1;
      if (card.count <= 0) container.rows = container.rows.filter((row) => row !== card);
      else {
        const view = new DataView(card.wire.buffer, card.wire.byteOffset, card.wire.byteLength);
        view.setInt32(2 + (card.wire[0] | (card.wire[1] << 8)) + 12, card.count, true);
      }
      await idbSet('inventory', inventoryState);
      profile.name = name;
      syncEnter();
      pvp.player.name = name;
      post({ profileName: name });
      send(role, joinFrames([containerFrame(2, container.rows, 3), characterFrame()]));
    }
  }
  else if (id === 203 || id === 204) {
    const payload = data.subarray(8);
    const size = payload[0] | (payload[1] << 8);
    const uuid = size > 0 && size <= 200 ? new TextDecoder().decode(payload.subarray(2, 2 + size)) : '';
    const op = id === 203 ? 3 : 5;
    const fail = (message) => { send(role, tankFailFrame(uuid, op)); if (message) rejectRequest(role, id, message); };
    const tank = garageTanks.find((row) => row.uuid === uuid);
    if (!tank || !garageCatalog) { fail('Không tìm thấy tank trong Garage.'); return; }
    let row, costs;
    if (id === 203) {
      if (tank.level >= 6) { fail('Tank đã đạt cấp 6.'); return; }
      if (garageCatalog.strengthening?.[`${tank.tankId}:${tank.level}:${tank.strength + 1}`]) {
        fail('Cần cường hóa cấp hiện tại trước.'); return;
      }
      row = garageCatalog.levels?.[`${tank.tankId}:${tank.level}`];
      costs = row?.advanceCosts;
    } else {
      row = garageCatalog.strengthening?.[`${tank.tankId}:${tank.level}:${tank.strength + 1}`];
      costs = row?.costs;
    }
    if (!row || !costs?.length) { fail('Không có dữ liệu nâng cấp cho tank này.'); return; }
    if (Number(row.advanceWinRate ?? row.winRate ?? 100) !== 100) {
      fail('Tỷ lệ nâng cấp chưa được kiểm chứng.'); return;
    }
    const spent = consumeItems(costs);
    if (typeof spent === 'string') { fail(spent); return; }
    if (id === 203) patchTank(tank, { level: tank.level + 1, exp: 0, strength: 0, strengthCount: 0 });
    else patchTank(tank, { strength: tank.strength + 1, strengthCount: 0 });
    if (tank === primaryTank) {
      pvp.player.tankLevel = tank.level;
      pvp.player.tankStrength = tank.strength;
      if (pvp.player.levels) pvp.player.levels[tank.tankId] = tank.level;
    }
    await idbSet('inventory', inventoryState);
    await persistGarageProgress(tank);
    if (id === 203 && questCatalog && questState && applyQuestEvent(questCatalog, questState, characterProgress,
      { kind: 'tank_level', level: tank.level }).length) {
      await idbSet('quest-profile', questState);
    }
    for (const type of spent.changed) {
      send(role, containerFrame(type, inventoryState.get(type).rows, 3));
    }
    send(role, tankFrame(tank, id === 203 ? 2 : 4));
  }
  else if (id === 210) {
    const payload = data.subarray(8);
    const size = payload[0] | (payload[1] << 8);
    const uuid = size > 0 && size <= 200 ? new TextDecoder().decode(payload.subarray(2, 2 + size)) : '';
    const haloId = new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint32(2 + size, true);
    const supported = new Set([0, 5500002, 5500004, 5500005, 5500006, 5500007]);
    const tank = garageTanks.find((row) => row.uuid === uuid);
    const owned = haloId === 0 || (inventoryState.get(9)?.rows || [])
      .some((row) => Number(row.templateId) === haloId && Number(row.count) > 0);
    if (!tank || !supported.has(haloId) || !owned) {
      send(role, haloFrame(0, uuid, haloId));
      rejectRequest(role, 210, !tank ? 'Bạn chưa sở hữu tank này.'
        : !supported.has(haloId) ? 'Vòng sáng này chưa đủ tài nguyên gốc để sử dụng.'
          : 'Bạn chưa sở hữu vòng sáng này.');
      return;
    }
    patchTank(tank, { haloId });
    await persistGarageProgress(tank);
    if (tank === primaryTank) pvp.player.haloId = haloId;
    send(role, haloFrame(1, uuid, haloId));
  }
  else if (id === 78) {
    if (pvpBattle || pve) { rejectRequest(role, 78, 'Chỉ mua thể lực ở sảnh hoặc phòng chờ.'); return; }
    const payload = data.subarray(8);
    const count = payload[0] | (payload[1] << 8);
    const coin = new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint32(2, true);
    const amount = new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getInt32(6, true);
    if (count !== 1 || coin !== 1 || amount !== 1) {
      rejectRequest(role, 78, 'Mỗi lần mua 100 thể lực giá 1 xu vàng.'); return;
    }
    if ((walletState.currency[0] || 0) < 1) { rejectRequest(role, 78, 'Bạn không đủ 1 xu vàng để mua 100 thể lực.'); return; }
    if ((walletState.thew || 0) > 32667 || (walletState.thewBuy || 0) >= 32767) {
      rejectRequest(role, 78, 'Thể lực đã gần giới hạn native (32767); chưa trừ xu.'); return;
    }
    walletState.currency[0] -= 1;
    walletState.thew = (walletState.thew || 0) + 100;
    walletState.thewBuy = (walletState.thewBuy || 0) + 1;
    await idbSet('wallet-stamina', walletState);
    syncEnter();
    send(role, joinFrames([currencyFrame(2, 0), thewFrame()]));
  }
  else if (id === 558) {
    const payload = data.subarray(8);
    const mapId = new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint32(0, true);
    send(role, encodeFrame(1516, new Writer().u32(mapId).u32(0).u32(0).u16(0).u8(1).finish()));
  }
  else if (id === 60000) await mailboxHandle(role, data.subarray(8));
  else if (META_REQUESTS.has(id)) rejectRequest(role, id, 'Chức năng chưa hỗ trợ trong bản offline.');
  else if (id === 61) send(role, tickFrame());
}

self.onmessage = (event) => {
  const data = event.data || {};
  if (data.type === 'init') {
    profile = { name: String(data.profile?.name || ''), body: String(data.profile?.body || '') };
    if (initDone) { initDone(); initDone = null; }
    if (started) syncEnter();
  } else if (data.type === 'botSetup') {
    try {
      if (pveRoom || pve || pvpBattle && !pvpBattle.finished) throw new Error('Hãy về sảnh trước khi đổi thiết lập bot.');
      if (!garageCatalog) throw new Error('Danh mục tank chưa sẵn sàng.');
      pvp.tanks = Object.values(garageCatalog.tanks || {}).filter(tank => tankVisuals[tank.tankId]?.base)
        .map(tank => ({...tank, externalId: visualFor(tank.tankId, 0)}));
      const setup = pvp.configure(data.setup);
      event.ports[0]?.postMessage({ success: true, setup, tanks: [] });
    } catch (error) { event.ports[0]?.postMessage({ success: false, message: error.message }); }
  } else if (data.type === 'create') {
    profile = { name: String(data.name || '').slice(0, 32), body: String(data.body || '').slice(0, 80) };
    syncEnter();
    pvp.player.name = profile.name;
    self.postMessage({ token });
    preloadPveCatalogs().catch(() => {});
  } else if (pve && ['debugWin', 'debugLose'].includes(data.type)) {
    const won = data.type === 'debugWin';
    const gain = won
      ? expRules.pve.winBase + expRules.pve.winPerDifficulty * Number(pve.difficulty || 0)
      : expRules.pve.loss;
    const out = pve.finish(won);
    if (out.length) sendBattle('GATE', joinFrames(out));
    clearInterval(pveTimer);
    pve = null;
    grantAccountExp(gain).catch((error) => console.error('PvE EXP:', error));
    if (won && questCatalog && questState && applyQuestEvent(questCatalog, questState, characterProgress,
      { kind: 'pve_win' }).length) {
      idbSet('quest-profile', questState).catch((error) => console.error('Quest save:', error));
    }
  }
};

// A worker-local queue cannot protect the same save opened in another tab.
// Hold exclusive ownership before reading or seeding this profile's database.
async function startOwned() {
  if (!navigator.locks) throw new Error('Trình duyệt cần hỗ trợ Web Locks để bảo vệ dữ liệu lưu.');
  await navigator.locks.request(`bangbang-save:${IDB_NAME}`, { ifAvailable: true }, async (lock) => {
    if (!lock) throw new Error('Hồ sơ đang mở ở tab khác. Đóng tab đó trước khi chơi tiếp.');
    await load();
    await new Promise(() => {}); // Released automatically when the worker exits.
  });
}
startOwned().catch((error) => self.postMessage({ fatal: String(error && error.stack || error) }));
