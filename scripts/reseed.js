// Isi ulang data awal: `npm run reseed`
//   (bawaan) 4 akun saja + 1 ormawa, tanpa proposal/nota/audit/notifikasi
//   --demo   data dummy lengkap (`npm run reseed:demo`)
// - Mode JSON  : menimpa data/db.json
// - Mode MySQL : mengosongkan SEMUA tabel lalu seed ulang (DESTRUKTIF)
require('dotenv').config();
const fs = require('fs');
if (process.argv.includes('--demo')) process.env.SEED_PROFILE = 'demo';
const db = require('../lib/db');
const { createInitialSeedData } = require('../data/seedData');

(async () => {
  try {
    const mode = await db.initDatabase();
    if (mode === 'mysql') {
      await db.resetMySql(db.getPool());
      await db.getPool().end();
    } else {
      fs.writeFileSync(db.JSON_DB_PATH, JSON.stringify(await createInitialSeedData(), null, 2), 'utf8');
    }
    console.log(`[Reseed] Data awal berhasil dimuat ulang (mode: ${mode}, profil: ${process.env.SEED_PROFILE || 'minimal'}).`);
    process.exit(0);
  } catch (err) {
    console.error('[Reseed] Gagal:', err);
    process.exit(1);
  }
})();
