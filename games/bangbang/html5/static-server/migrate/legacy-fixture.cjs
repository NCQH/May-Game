// Synthetic legacy save for migration tests; no exported player data.
const initSqlJs = require('./vendor/sql-wasm.js');

module.exports = async function legacyFixture() {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  try {
    db.run(`
      CREATE TABLE worlds (profile_id INTEGER PRIMARY KEY, state TEXT NOT NULL, updated_ms INTEGER NOT NULL);
      CREATE TABLE characters (profile_id INTEGER PRIMARY KEY, username TEXT NOT NULL);
      CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO worlds VALUES (30000791, '{"name":"Legacy Player"}', 1), (30000794, '{"name":"Second Legacy Player"}', 2);
      INSERT INTO characters VALUES (30000791, 'legacy-test'), (30000794, 'second-test');
    `);
    const settings = {
      pve_progress: {
        clears: 1, best_grade: 7, last_run: 'legacy-test-run', second_pet_earned: true,
        maps: { 204: { clears: 1, best_grade: 7 }, 205: { clears: 2, best_grade: 7 }, 211: { clears: 3, best_grade: 7 } },
        hard_maps: { 211: { clears: 1, best_grade: 7 } },
      },
      pve_stamina: { version: 1, thew: 300, thew_buy: 2, thew_vip: 0 },
      inventory: {
        3: [{ uuid: 'test-crystal', template_id: 3800002, count: 9992, slot_no: 2 }],
        5: [{ uuid: 'test-pet', template_id: 4440004, count: 1, level: 12 }],
        6: [{ uuid: 'test-outfit', template_id: 2900112, count: 1 }],
      },
      'pve_run_receipt:30000791:legacy-test-run': 1,
    };
    for (const [name, value] of Object.entries(settings)) db.run('INSERT INTO settings VALUES (?, ?)', [name, JSON.stringify(value)]);
    return db.export();
  } finally { db.close(); }
};
