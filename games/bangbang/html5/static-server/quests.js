// Offline quest engine. Catalog comes from static-server/quest-catalog.json
// (QuestTemplate_table.xml). State is persisted by the worker; this module is pure.
const OFFLINE_TABS = ['main', 'side', 'activity'];
const target = (q) => Math.max(1, Number(q.checkCount) || 1);

export function emptyQuestState() {
  return { revision: 0, quests: {} };
}
export function normalizeQuestState(saved) {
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
export function questAvailable(catalog, state, character, q) {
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
export function questSnapshot(catalog, state, character) {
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
export function applyQuestEvent(catalog, state, character, event) {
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
export function initQuestProgress(catalog, state, character, primaryTankLevel) {
  // The starting Pegasus is already above the first tank-level objective.
  return applyQuestEvent(catalog, state, character, { kind: 'tank_level', level: Number(primaryTankLevel) || 1 });
}
export function claimQuest(catalog, state, character, id) {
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
