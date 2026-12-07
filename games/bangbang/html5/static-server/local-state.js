/* Pure capture/state helpers for the offline GATE server.
 *
 * The captured login frames are replayed verbatim, so mutations made after
 * login would be lost on reload unless we can read the native packets back,
 * patch them in place and re-emit them. This module only parses/serializes
 * those bytes; IndexedDB and dispatch stay in worker.js.
 */
import { Writer } from '../protocol.js';
import { encodeFrame } from '../sixcube.js';

const utf8 = new TextEncoder();
const text = new TextDecoder();

function frameAt(stream, off) {
  const length = stream[off] | (stream[off + 1] << 8);
  return { off, length, id: stream[off + 2] | (stream[off + 3] << 8) };
}

export function* walkFrames(stream) {
  for (let off = 0; off + 8 <= stream.length;) {
    const frame = frameAt(stream, off);
    if (!frame.length) return;
    yield frame;
    off += frame.length;
  }
}

function findFrame(stream, id) {
  for (const frame of walkFrames(stream)) if (frame.id === id) return frame;
  return null;
}

function payloadOf(stream, frame) { return stream.subarray(frame.off + 8, frame.off + frame.length); }

function replaceFrame(stream, frame, payload) {
  const out = new Uint8Array(stream.length - frame.length + 8 + payload.length);
  out.set(stream.subarray(0, frame.off), 0);
  const header = 8;
  out[frame.off] = (header + payload.length) & 255;
  out[frame.off + 1] = (header + payload.length) >> 8;
  out[frame.off + 2] = frame.id & 255;
  out[frame.off + 3] = frame.id >> 8;
  out.set(payload, frame.off + header);
  out.set(stream.subarray(frame.off + frame.length), frame.off + header + payload.length);
  return out;
}

function u16(bytes, at) { return bytes[at] | (bytes[at + 1] << 8); }
function i16(bytes, at) { const v = u16(bytes, at); return v >= 0x8000 ? v - 0x10000 : v; }
function u32(bytes, at) {
  return (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
}
function i32(bytes, at) { return u32(bytes, at) | 0; }
function writeI32(bytes, at, value) { new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setInt32(at, value | 0, true); }
function writeU16(bytes, at, value) { new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint16(at, value & 0xffff, true); }
function writeI16(bytes, at, value) { new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setInt16(at, value | 0, true); }

/* ---------------------------------------------------------------- S1016 */

/** CHAR_BASIC is 126 bytes; thew/thewBuy sit at payload 76/78. */
export function parseCharacter(stream) {
  const frame = findFrame(stream, 1016);
  if (!frame) return null;
  const p = payloadOf(stream, frame);
  const nameLength = u16(p, 126);
  const name = text.decode(p.subarray(128, 128 + nameLength));
  const uuidAt = 128 + nameLength;
  const uuidLength = u16(p, uuidAt);
  const uuid = text.decode(p.subarray(uuidAt + 2, uuidAt + 2 + uuidLength));
  const currencyAt = uuidAt + 2 + uuidLength;
  const currency = [0, 1, 2, 3, 4, 5].map((i) => i32(p, currencyAt + i * 4));
  return { name, uuid, currency, level: p[5], exp: i32(p, 10),
    thew: i16(p, 76), thewBuy: i16(p, 78),
    avatarId: u32(p, 52), decorateId: u32(p, 56) };
}

/** Rewrite name + six currencies + thew/thewBuy without changing their order. */
export function patchCharacter(stream, state) {
  const frame = findFrame(stream, 1016);
  if (!frame) return stream;
  const old = payloadOf(stream, frame);
  const name = utf8.encode(String(state.name ?? '').slice(0, 32));
  const oldNameLength = u16(old, 126);
  const uuidAt = 128 + oldNameLength;
  const uuidLength = u16(old, uuidAt);
  const oldCurrencyAt = uuidAt + 2 + uuidLength;
  const head = old.subarray(0, 128);
  const tail = old.subarray(oldCurrencyAt + 24);
  const payload = new Uint8Array(128 + name.length + 2 + uuidLength + 24 + tail.length);
  payload.set(head, 0);
  writeU16(payload, 126, name.length);
  payload.set(name, 128);
  writeU16(payload, 128 + name.length, uuidLength);
  payload.set(old.subarray(uuidAt + 2, uuidAt + 2 + uuidLength), 130 + name.length);
  const currencyAt = 130 + name.length + uuidLength;
  (state.currency || []).slice(0, 6).forEach((value, i) => writeI32(payload, currencyAt + i * 4, Number(value) || 0));
  payload.set(tail, currencyAt + 24);
  if (state.level != null) payload[5] = Number(state.level) & 255;
  if (state.exp != null) writeI32(payload, 10, Number(state.exp) || 0);
  if (state.thew != null) writeI16(payload, 76, Number(state.thew) || 0);
  if (state.thewBuy != null) writeI16(payload, 78, Number(state.thewBuy) || 0);
  if (state.avatarId != null) writeI32(payload, 52, Number(state.avatarId) || 0);
  if (state.decorateId != null) writeI32(payload, 56, Number(state.decorateId) || 0);
  return replaceFrame(stream, frame, payload);
}

/* ---------------------------------------------------------------- S1100 */

const ITEM_TAIL = 37;

function readItem(p, at) {
  const uuidLength = u16(p, at);
  const base = at + 2 + uuidLength;
  const end = base + ITEM_TAIL;
  return { uuid: text.decode(p.subarray(at + 2, base)),
    templateId: u32(p, base), extFlag: u32(p, base + 8),
    count: i32(p, base + 12), level: p[base + 16], upgradeLevel: p[base + 17],
    exp: i32(p, base + 18), rank: p[base + 22], slotNo: i16(p, end - 2), end };
}

/** Read every S1100 container, keeping the exact item bytes for re-emit. */
export function parseContainers(stream) {
  const containers = new Map();
  for (const frame of walkFrames(stream)) {
    if (frame.id !== 1100) continue;
    const p = payloadOf(stream, frame);
    const type = u32(p, 0), count = u16(p, 4);
    const rows = [];
    let at = 6;
    for (let i = 0; i < count; i += 1) {
      const item = readItem(p, at);
      rows.push({ ...item, wire: p.slice(at, item.end) });
      at = item.end;
    }
    containers.set(type, { notifyType: p[at], rows });
  }
  return containers;
}

export function containerFrame(type, rows, notifyType = 3) {
  const w = new Writer().u32(type).u16(rows.length);
  for (const row of rows) w.add(row.wire || row);
  return encodeFrame(1100, w.u8(notifyType).finish());
}

/* ---------------------------------------------------------------- S1150 */

function readTank(p, at) {
  const uuidLength = u16(p, at);
  const uuid = text.decode(p.subarray(at + 2, at + 2 + uuidLength));
  let o = at + 2 + uuidLength;
  const tankId = u32(p, o); o += 4;
  const level = p[o]; o += 1;
  o += 4; // exp
  const extFlag = u32(p, o); o += 4;
  const strengthenLevel = p[o]; o += 1;
  const externalId = u32(p, o); o += 4;
  o += 4 + 4; // warCount, weekWarCount
  o += 1 + 1 + 1; // containerType, cashHireCount, coinHireCount
  o += 4 + 4; // existTime, haloId
  o += 1 + 4 + 1 + 4 + 1; // skinFrameType..crystalSchemeId
  const talentLength = u16(p, o);
  o += 2 + talentLength;
  o += 4 + 4; // proficiency, battleGains
  return { uuid, tankId, level, extFlag, strengthenLevel, externalId, end: o };
}

export function parseGarage(stream) {
  const frame = findFrame(stream, 1150);
  if (!frame) return null;
  const p = payloadOf(stream, frame);
  const count = u16(p, 0);
  const rows = [];
  let at = 2;
  for (let i = 0; i < count; i += 1) {
    const tank = readTank(p, at);
    rows.push({ ...tank, wire: p.slice(at, tank.end) });
    at = tank.end;
  }
  return { rows, notifyType: p[at], containerType: p[at + 1] };
}

export function garageFrame(rows, notifyType = 1, containerType = 0) {
  const w = new Writer().u16(rows.length);
  for (const row of rows) w.add(row.wire || row);
  return encodeFrame(1150, w.u8(notifyType).u8(containerType).finish());
}

/* ---------------------------------------------------------- S1036/S1047 */

export function settingFlagsFrame(value) {
  return encodeFrame(1036, new Writer().u32(Number(value) || 0).finish());
}

export function playerOptionsFrame(options) {
  const raw = utf8.encode(JSON.stringify(options || {}));
  return encodeFrame(1047, new Writer().u16(raw.length).add(raw).finish());
}
