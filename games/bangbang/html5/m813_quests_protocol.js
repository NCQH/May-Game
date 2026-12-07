import { Reader, Writer } from './protocol.js';
import { encodeFrame } from './sixcube.js';

export const QUEST_SNAPSHOT = 60010;
export const QUEST_SNAPSHOT_REPLY = 60011;
export const QUEST_CLAIM = 60012;
export const QUEST_CLAIM_REPLY = 60013;

export function encodeQuestRequest(msgId, request, questId = 0) {
  if (![QUEST_SNAPSHOT, QUEST_CLAIM].includes(msgId)) throw new RangeError('Mã yêu cầu nhiệm vụ không hợp lệ.');
  if (typeof request !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(request)) throw new RangeError('Mã yêu cầu không hợp lệ.');
  const value = { v: 1, request_id: request };
  if (questId) value.quest_id = Number(questId);
  return encodeFrame(msgId, new Writer().string(JSON.stringify(value)).finish());
}

export function decodeQuestPacket({ msgId, payload }) {
  if (![QUEST_SNAPSHOT_REPLY, QUEST_CLAIM_REPLY].includes(msgId)) return null;
  const text = new Reader(payload, msgId).string();
  const value = JSON.parse(text);
  if (!value || value.v !== 1 || typeof value.request_id !== 'string') throw new RangeError('Phản hồi nhiệm vụ không hợp lệ.');
  return { type: 'quest', quest: value };
}
