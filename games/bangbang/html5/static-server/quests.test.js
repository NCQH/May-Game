// Runnable self-check for the pure quest engine.
// Run: node games/bangbang/html5/static-server/quests.test.js
import assert from 'node:assert/strict';
import { emptyQuestState, questSnapshot, applyQuestEvent, initQuestProgress, claimQuest } from './quests.js';

const catalog = { schema: 1, quests: [
  { id: 8001, offline: true, tab: 'main', type: 3, name: '新手', desc: '', checkDesc: '通关新手副本', checkType: 55, checkCount: 1, pre: '', levelMin: 0, levelMax: 99, startLevel: 0, rewards: [], rewardExp: 150, rewardGolden: 3400 },
  { id: 4502, offline: true, tab: 'main', type: 3, name: '升级', desc: '', checkDesc: '提升坦克等级到2级', checkType: 36, checkCount: 2, pre: '8001', levelMin: 0, levelMax: 99, startLevel: 0, rewards: [], rewardExp: 50, rewardGolden: 0 },
  { id: 8007, offline: true, tab: 'main', type: 3, name: '首胜', desc: '', checkDesc: '完成1场匹配竞技赛', checkType: 1, checkCount: 1, pre: '4502', levelMin: 0, levelMax: 99, startLevel: 0, rewards: [], rewardExp: 80, rewardGolden: 0 },
  { id: 9001, offline: false, tab: 'activity', type: 11, name: 'online', desc: '', checkDesc: '充值', checkType: 17, checkCount: 1, pre: '', levelMin: 0, levelMax: 99, startLevel: 0, rewards: [], rewardExp: 0, rewardGolden: 0 },
]};
const character = { level: 1 };
const state = emptyQuestState();
let snap = questSnapshot(catalog, state, character);
assert.deepEqual(snap.quests.map((q) => q.id), [8001]);
assert.equal(snap.quests[0].state, 'active');

assert.equal(initQuestProgress(catalog, state, character, 3).length, 0, 'pre-locked tank quest does not progress');
assert.equal(applyQuestEvent(catalog, state, character, { kind: 'pve_win' }).length, 1);
snap = questSnapshot(catalog, state, character);
assert.equal(snap.quests.find((q) => q.id === 8001).state, 'complete');

const first = claimQuest(catalog, state, character, 8001);
assert.equal(first.rewardExp, 150);
assert.ok(claimQuest(catalog, state, character, 8001).error, 'double claim rejected');

snap = questSnapshot(catalog, state, character);
assert.deepEqual(snap.quests.map((q) => q.id).sort(), [4502, 8001]);
assert.equal(snap.quests.find((q) => q.id === 4502).state, 'active');
initQuestProgress(catalog, state, character, 3);
snap = questSnapshot(catalog, state, character);
assert.equal(snap.quests.find((q) => q.id === 4502).state, 'complete', 'Pegasus Lv3 satisfies the Lv2 objective');
claimQuest(catalog, state, character, 4502);
snap = questSnapshot(catalog, state, character);
assert.equal(snap.quests.find((q) => q.id === 8007).state, 'active');
applyQuestEvent(catalog, state, character, { kind: 'pvp_match', won: true });
snap = questSnapshot(catalog, state, character);
assert.equal(snap.quests.find((q) => q.id === 8007).state, 'complete');
assert.equal(claimQuest(catalog, state, character, 8007).quest.id, 8007);
assert.ok(!snap.quests.some((q) => q.id === 9001), 'online quest excluded');
console.log('quests self-check OK');
