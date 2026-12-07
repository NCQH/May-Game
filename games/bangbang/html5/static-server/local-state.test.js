// Runnable self-check: captured login packets survive parse -> patch -> re-emit.
// Run: node games/bangbang/html5/static-server/local-state.test.js
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { decodePacket } from '../protocol.js';
import { decodeMetaPacket } from '../m8_meta_protocol.js';
import {
  parseCharacter, patchCharacter, parseContainers, containerFrame,
  parseGarage, garageFrame, settingFlagsFrame, playerOptionsFrame,
} from './local-state.js';

const raw = JSON.parse(await readFile(new URL('./frames.json', import.meta.url), 'utf8'));
const bytes = (key) => Uint8Array.from(Buffer.from(raw[key], 'base64'));
const payload = (frame) => frame.subarray(8);
const framePayload = (stream, id) => {
  for (let off = 0; off + 8 <= stream.length;) {
    const length = stream[off] | (stream[off + 1] << 8);
    if ((stream[off + 2] | (stream[off + 3] << 8)) === id) return stream.subarray(off + 8, off + length);
    if (!length) break;
    off += length;
  }
  return null;
};

const enter = bytes('gateEnter');
const character = parseCharacter(enter);
assert.ok(character, '1016 present');
assert.ok(character.name.length > 0 && character.uuid.length > 0, 'name/uuid parsed');
assert.equal(character.currency.length, 6);
assert.equal(character.currency[0], 36000, 'captured cash');
assert.equal(character.thew, 100, 'captured thew');
assert.equal(character.level, 36, 'captured level');
assert.equal(character.exp, 0, 'captured exp');

const patched = patchCharacter(enter, {
  name: 'Kiểm Tra', currency: [1, 2, 3, 4, 5, 6], thew: 700, thewBuy: 3,
  level: 1, exp: 7,
});
const reread = parseCharacter(patched);
assert.equal(reread.name, 'Kiểm Tra');
assert.deepEqual(reread.currency, [1, 2, 3, 4, 5, 6]);
assert.equal(reread.thew, 700);
assert.equal(reread.thewBuy, 3);
assert.equal(reread.level, 1);
assert.equal(reread.exp, 7);
const decodedCharacter = decodePacket({ msgId: 1016, payload: framePayload(patched, 1016) });
assert.equal(decodedCharacter.type, 'characterData');
assert.equal(decodedCharacter.level, 1);
assert.equal(decodedCharacter.exp, 7);
assert.equal(decodedCharacter.currency.cash, 1);
assert.equal(decodedCharacter.currency.presentPoint, 6);

const garageStream = bytes('gateGarage');
const containers = parseContainers(garageStream);
assert.ok(containers.size > 0, 'containers parsed');
for (const [type, row] of containers) {
  const frame = containerFrame(type, row.rows, 3);
  const decoded = decodePacket({ msgId: 1100, payload: payload(frame) });
  assert.equal(decoded.type, 'container');
  assert.equal(decoded.containerType, type);
  assert.equal(decoded.notifyType, 3);
  assert.equal(decoded.items.length, row.rows.length);
  for (let i = 0; i < row.rows.length; i += 1) {
    assert.equal(decoded.items[i].templateId, row.rows[i].templateId);
    assert.equal(decoded.items[i].slotNo, row.rows[i].slotNo);
    assert.equal(decoded.items[i].uuid, row.rows[i].uuid);
  }
}

const garage = parseGarage(garageStream);
assert.ok(garage && garage.rows.length > 0, 'garage parsed');
const garageAgain = decodePacket({ msgId: 1150, payload: payload(garageFrame(garage.rows, 1, 0)) });
assert.equal(garageAgain.type, 'garage');
assert.equal(garageAgain.notifyType, 1);
assert.equal(garageAgain.containerType, 0);
assert.equal(garageAgain.tanks.length, garage.rows.length);
for (let i = 0; i < garage.rows.length; i += 1) {
  assert.equal(garageAgain.tanks[i].uuid, garage.rows[i].uuid);
  assert.equal(garageAgain.tanks[i].tankId, garage.rows[i].tankId);
  assert.equal(garageAgain.tanks[i].level, garage.rows[i].level);
}

const flags = decodeMetaPacket({ msgId: 1036, payload: payload(settingFlagsFrame(0x1234)) });
assert.equal(flags.type, 'settingFlagsUpdated');
assert.equal(flags.settingFlag, 0x1234);
const options = decodeMetaPacket({ msgId: 1047, payload: payload(playerOptionsFrame({ skillSlot: [10, 1], keyBoardSet: [] })) });
assert.equal(options.type, 'playerOptionsUpdated');
assert.deepEqual(JSON.parse(options.optionsText), { skillSlot: [10, 1], keyBoardSet: [] });

console.log('local-state self-check OK');
console.log(JSON.stringify({ containers: containers.size, tanks: garage.rows.length }));
