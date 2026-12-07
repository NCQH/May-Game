import { createNativePanel } from './m81_native_panel.js';
import { element, actionButton, assetImage, nativeText, numberText } from './m8_ui_helpers.js';
import { QUEST_ASSETS } from './m813_quest_assets.js';
import { encodeQuestRequest, QUEST_SNAPSHOT, QUEST_CLAIM } from './m813_quests_protocol.js';

const TAB_LABELS = { main: 'Nhiệm vụ chính', side: 'Nhiệm vụ phụ', activity: 'Nhiệm vụ hoạt động' };
const STATE_LABELS = { active: 'Đang làm', complete: 'Hoàn thành', claimed: 'Đã nhận' };
const place = (node, x, y, width, height) => {
  Object.assign(node.style, { position: 'absolute', left: `${x}px`, top: `${y}px` });
  if (width != null) node.style.width = `${width}px`;
  if (height != null) node.style.height = `${height}px`;
  return node;
};

export class M813Quests {
  constructor({ host, client, assets, onClose }) {
    Object.assign(this, { host, client, assets, onClose });
    this.tab = 'main';
    this.selected = null;
    this.data = null;
    this.status = 'Đang tải nhiệm vụ…';
    this.busy = false;
    this.panel = null;
    this.load();
  }
  async request(msgId, questId = 0) {
    const request = crypto.randomUUID();
    return this.client.action('quests', ['lobby', 'room'], async (gate) => {
      const packet = await this.client.request(gate, encodeQuestRequest(msgId, request, questId),
        (candidate) => candidate.type === 'quest' && candidate.quest.request_id === request,
        'xác nhận nhiệm vụ', 15000);
      return packet.quest;
    });
  }
  async load() {
    try {
      const value = await this.request(QUEST_SNAPSHOT);
      console.log('quest snapshot', value);
      if (!value.ok) throw new Error(value.error || 'Không tải được nhiệm vụ.');
      this.data = value;
      const first = this.quests().find((quest) => quest.state !== 'claimed') || this.quests()[0];
      this.selected = first?.id ?? null;
      this.status = '';
    } catch (error) {
      console.error('quest load', error);
      this.status = error.message || 'Không tải được nhiệm vụ.';
    }
    this.render();
  }
  quests() {
    return (this.data?.quests || []).filter((quest) => quest.tab === this.tab);
  }
  current() {
    return this.quests().find((quest) => quest.id === this.selected) || null;
  }
  close() { this.dispose(); this.onClose?.(); }
  update() { /* The panel owns its snapshot; account packets do not rebuild it. */ }
  dispose() { this.panel?.root?.remove(); this.panel = null; }
  async claim() {
    const quest = this.current();
    if (!quest || this.busy || quest.state !== 'complete') return;
    this.busy = true;
    this.status = 'Đang nhận thưởng…';
    this.render();
    try {
      const value = await this.request(QUEST_CLAIM, quest.id);
      if (!value.ok) throw new Error(value.error || 'Không nhận được thưởng.');
      this.data = value;
      this.selected = quest.id;
      this.status = 'Đã nhận thưởng.';
    } catch (error) {
      this.status = error.message || 'Không nhận được thưởng.';
    }
    this.busy = false;
    this.render();
  }
  render() {
    this.dispose();
    const panel = createNativePanel({ assets: this.assets, width: 860, height: 560, kind: 'box1', state: 'CONFIRM',
      close: { asset: 'public.close', x: 806, y: 8, label: 'Đóng' }, onClose: () => this.close() });
    this.panel = panel;
    place(panel.root, 70, 20, 860, 560);
    panel.root.setAttribute('role', 'dialog');
    panel.root.setAttribute('aria-modal', 'true');
    panel.root.setAttribute('aria-label', 'Nhiệm vụ');
    const content = panel.content;
    const background = QUEST_ASSETS['quest.mainmission_bk'];
    if (background) content.append(place(assetImage(background, ''), 0, 0, 860, 560));
    const title = QUEST_ASSETS['quest.title_mission_t'];
    if (title) content.append(place(assetImage(title, 'Nhiệm vụ'), (860 - title.width) / 2, 4, title.width, title.height));
    else content.append(place(element('h2', 'NHIỆM VỤ', 'm813-quest-title'), 0, 4, 860, 34));
    const tabs = element('nav', null, 'm813-quest-tabs');
    const tabArt = { main: 'quest.word_mission_t', side: 'quest.word_eveydaymission_t', activity: 'quest.word_activity_t' };
    for (const [key, label] of Object.entries(TAB_LABELS)) {
      const count = (this.data?.quests || []).filter((quest) => quest.tab === key).length;
      if (!count) continue;
      const button = actionButton(label, () => { this.tab = key; this.selected = this.quests()[0]?.id ?? null; this.render(); },
        { className: `m813-quest-tab${this.tab === key ? ' is-active' : ''}`, testId: `quest-tab-${key}` });
      button.setAttribute('aria-pressed', String(this.tab === key));
      const art = QUEST_ASSETS[tabArt[key]];
      if (art) { button.textContent = ''; button.append(assetImage(art, label)); }
      tabs.append(button);
    }
    content.append(place(tabs, 18, 60, 824, 34));
    const list = element('div', null, 'm813-quest-list');
    for (const quest of this.quests()) {
      const button = actionButton('', () => { this.selected = quest.id; this.render(); },
        { className: `m813-quest-row${quest.id === this.selected ? ' is-selected' : ''}${quest.state === 'complete' ? ' is-complete' : ''}${quest.state === 'claimed' ? ' is-claimed' : ''}`,
          testId: `quest-row-${quest.id}` });
      button.append(element('strong', quest.name || `Nhiệm vụ ${quest.id}`),
        element('span', `${STATE_LABELS[quest.state] || quest.state} · ${quest.progress}/${quest.checkCount}`, 'm813-quest-row-state'));
      list.append(button);
    }
    if (!this.quests().length) list.append(element('p', 'Chưa có nhiệm vụ trong mục này.', 'm813-quest-empty'));
    content.append(place(list, 18, 100, 260, 420));
    const quest = this.current();
    const detail = element('section', null, 'm813-quest-detail');
    if (quest) {
      detail.append(element('h3', quest.name || `Nhiệm vụ ${quest.id}`),
        element('p', quest.desc || '', 'm813-quest-desc'),
        element('p', `Điều kiện: ${quest.checkDesc || '—'} (${quest.progress}/${quest.checkCount})`, 'm813-quest-check'));
      const rewards = element('div', null, 'm813-quest-rewards');
      if (quest.rewardExp) rewards.append(element('span', `EXP +${numberText(quest.rewardExp)}`));
      if (quest.rewardGolden) rewards.append(element('span', `Bạc +${numberText(quest.rewardGolden)}`));
      for (const item of quest.rewards || []) {
        if (Number(item.count) > 0) rewards.append(element('span', `Vật phẩm ${item.itemId} ×${numberText(item.count)}`));
      }
      detail.append(rewards, element('p', this.busy ? 'Đang xử lý…' : (this.status || STATE_LABELS[quest.state] || ''),
        `m813-quest-status${quest.state === 'complete' ? ' is-complete' : ''}`));
      if (quest.state === 'complete') {
        detail.append(place(actionButton('Nhận thưởng', () => this.claim(), { className: 'primary', testId: 'quest-claim' }), 0, 360, 150, 36));
      }
    } else {
      detail.append(element('p', this.status || 'Chọn một nhiệm vụ để xem chi tiết.', 'm813-quest-empty'));
    }
    content.append(place(detail, 294, 100, 548, 420));
    this.host.replaceChildren(panel.root);
    panel.root.querySelector('[data-testid="quest-claim"]')?.focus?.({ preventScroll: true });
  }
}
