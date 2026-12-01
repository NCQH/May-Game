// Run: node games/bangbang/html5/static-server/migrate/migrate-save.test.js
import assert from 'node:assert/strict';
import legacyFixture from './legacy-fixture.cjs';
import { migrateSave, migrateSaveFromIndexedDb } from './migrate-save.js';

let checks = 0;
const eq = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks += 1; };
const ok = (value, label) => { assert.ok(value, label); checks += 1; };

// In-memory IndexedDB/localStorage doubles for the first-boot helper.
function fakeIndexedDb(initial = {}) {
  const stores = new Map(Object.entries(initial));
  const request = (result) => ({ result, onsuccess: null, onerror: null });
  const indexedDB = {
    open() {
      const opening = { onupgradeneeded: null, onsuccess: null, onerror: null, result: null };
      queueMicrotask(() => {
        opening.result = {
          objectStoreNames: { contains: (name) => name === 'files' },
          createObjectStore: () => {},
          transaction: () => ({
            objectStore: () => ({
              get(key) {
                const op = request(undefined);
                queueMicrotask(() => { op.result = stores.get(key); op.onsuccess?.(); });
                return op;
              },
              put(value, key) {
                const op = request(undefined);
                queueMicrotask(() => { stores.set(key, value); op.onsuccess?.(); });
                return op;
              },
            }),
          }),
        };
        opening.onupgradeneeded?.();
        opening.onsuccess?.();
      });
      return opening;
    },
  };
  return { indexedDB, stores };
}
function fakeStorage() {
  const data = new Map();
  return { data, setItem: (key, value) => data.set(key, value), getItem: (key) => data.get(key) ?? null };
}

// ---------------------------------------------------------------- fixture
const bytes = await legacyFixture();

// ---------------------------------------------------------- mapped save
const result = await migrateSave({ bytes, now: 123 });
eq(result.migrated, true, 'save migrated');
eq(result.reason, 'migrated', 'migrated reason');
eq(result.character, {
  name: 'Legacy Player', body: null, username: 'legacy-test', profileId: 30000791,
}, 'default profile character');
eq(result.localStorage, { 'bb-character-name': 'Legacy Player' }, 'only known localStorage values');

const profile = result.profile;
eq(profile.clears, 1, 'top-level clears');
eq(profile.best_grade, 7, 'top-level best grade');
eq(profile.last_run, 'legacy-test-run', 'last run');
eq([profile.pending, profile.pending_v3], [0, 0], 'no pending rewards');
eq([profile.second_pet_earned, profile.second_pet_pending], [true, false], 'second pet claim');
eq(Object.keys(profile.maps).length, 3, 'normal map rows');
eq(profile.maps['204'], { clears: 1, best_grade: 7 }, 'map 204');
eq(profile.maps['205'], { clears: 2, best_grade: 7 }, 'map 205');
eq(profile.maps['211'], { clears: 3, best_grade: 7 }, 'map 211');
eq(profile.hard_maps, { 211: { clears: 1, best_grade: 7 } }, 'hard map rows');
eq(Object.keys(profile.receipts).length, 1, 'run receipts');
eq(profile.stamina, { version: 1, thew: 300, thew_buy: 2, thew_vip: 0 }, 'stamina');
eq(profile.legacy_migration, {
  version: 1, source: 'bangbang.sqlite3', profileId: 30000791,
  username: 'legacy-test', at: 123,
}, 'idempotency marker');

// ------------------------------------------------------------------ bag
eq(result.bag.length, 3, 'all inventory items mapped');
eq(new Set(result.bag.map((item) => item.slotNo)).size, result.bag.length, 'global slot numbers unique');
const crystal = result.bag.find((item) => item.itemId === 3800002);
eq({ ...crystal, uuid: undefined }, {
  uuid: undefined, itemId: 3800002, count: 9992, level: 0,
  container: 3, legacySlot: 2, slotNo: crystal.slotNo,
}, 'container 3 material item');
const pet = result.bag.find((item) => item.itemId === 4440004);
eq([pet.container, pet.count, pet.level], [5, 1, 12], 'container 5 assistant level');
ok(result.bag.some((item) => item.itemId === 2900112 && item.container === 6), 'cosmetic container kept');
const limited = await migrateSave({ bytes, containers: [3, 5] });
eq(limited.bag.length, 2, 'containers option restricts to PvE bag');
ok(limited.bag.every((item) => item.container === 3 || item.container === 5), 'only 3/5 kept');

// --------------------------------------------------------- idempotency / no-op
const again = await migrateSave({ bytes, existingProfile: result.profile, existingBag: result.bag });
eq([again.migrated, again.reason], [false, 'already-migrated'], 'second run is a no-op');
eq(again.profile, result.profile, 'profile untouched on rerun');
eq(again.bag, result.bag, 'bag untouched on rerun');
eq((await migrateSave({ bytes: null })).reason, 'no-db', 'missing DB is a no-op');
eq((await migrateSave({ bytes: new Uint8Array(0) })).reason, 'no-db', 'empty DB is a no-op');
const garbage = await migrateSave({ bytes: Uint8Array.from([1, 2, 3, 4]) });
ok(['invalid-db', 'not-bangbang'].includes(garbage.reason), 'garbage DB is rejected');
const unknown = await migrateSave({ bytes, profileId: 99999999 });
eq(unknown.reason, 'no-profile', 'unknown profile id is a no-op');

// ---------------------------------------------------- username / other profile
const vua = await migrateSave({ bytes, username: 'second-test' });
eq(vua.character, { name: 'Second Legacy Player', body: null, username: 'second-test', profileId: 30000794 }, 'username resolves profile');

// ------------------------------------------------- first-boot IDB helper
const fake = fakeIndexedDb({ db: bytes });
const storage = fakeStorage();
const boot = await migrateSaveFromIndexedDb({
  indexedDB: fake.indexedDB, storage, now: 456,
});
eq(boot.migrated, true, 'IDB boot migrated');
eq(fake.stores.get('pve-profile').legacy_migration.at, 456, 'IDB profile written with marker');
eq(fake.stores.get('pve-bag').length, 3, 'IDB bag written');
eq(storage.getItem('bb-character-name'), 'Legacy Player', 'name written to localStorage');
eq(storage.getItem('bb-character-body'), null, 'missing body does not clobber localStorage');
const bootAgain = await migrateSaveFromIndexedDb({ indexedDB: fake.indexedDB, storage, now: 789 });
eq([bootAgain.migrated, bootAgain.reason], [false, 'already-migrated'], 'IDB boot is idempotent');

console.log(`migrate-save: ${checks} checks passed`);
