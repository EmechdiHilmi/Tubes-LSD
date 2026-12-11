const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { createInitialSeedData } = require('../data/seedData');
const { buildSampleProposalPdf, buildSampleNotaPdf } = require('./pdfGenerator');

const JSON_DB_PATH = path.join(__dirname, '..', 'data', 'db.json');
const UPLOAD_PROPOSAL_DIR = path.join(__dirname, '..', 'public', 'uploads', 'proposals');
const UPLOAD_NOTA_DIR = path.join(__dirname, '..', 'public', 'uploads', 'nota');

const DEFAULT_SETTINGS = {
  nota_deadline_days: '14',
  auto_reminder_enabled: 'true',
  last_reminder_run_at: '',
};

// Nama tabel SQL -> kunci pada db.json
const JSON_KEY = {
  ormawa: 'ormawa',
  users: 'users',
  proposals: 'proposals',
  rab_items: 'rabItems',
  nota_belanja: 'notaBelanja',
  audit_logs: 'auditLogs',
  notifications: 'notifications',
};

let pool = null;
let activeMode = 'uninitialized'; // 'mysql' | 'json'

/* ------------------------------------------------------------------ */
/* Inisialisasi                                                        */
/* ------------------------------------------------------------------ */

async function initDatabase() {
  if (activeMode !== 'uninitialized') {
    return activeMode;
  }

  const dbMode = (process.env.DB_MODE || 'auto').toLowerCase();

  if (dbMode !== 'json') {
    try {
      const conn = await mysql.createConnection({
        host: process.env.DB_HOST || '127.0.0.1',
        port: Number(process.env.DB_PORT || 3306),
        user: process.env.DB_USER || 'root',
        password: process.env.DB_PASSWORD || '',
        connectTimeout: 2500,
      });

      const dbName = process.env.DB_NAME || 'danaormawa';
      await conn.query(`CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      await conn.end();

      pool = mysql.createPool({
        host: process.env.DB_HOST || '127.0.0.1',
        port: Number(process.env.DB_PORT || 3306),
        user: process.env.DB_USER || 'root',
        password: process.env.DB_PASSWORD || '',
        database: dbName,
        waitForConnections: true,
        connectionLimit: 10,
      });

      await ensureMySqlSchemaAndSeed(pool);
      activeMode = 'mysql';
      console.log('[DB] Terhubung ke MySQL database:', dbName);
    } catch (err) {
      if (dbMode === 'mysql') {
        throw err;
      }
      console.warn('[DB] MySQL tidak tersedia, menggunakan fallback JSON store (data/db.json):', err.message);
      await ensureJsonSeed();
      activeMode = 'json';
    }
  } else {
    await ensureJsonSeed();
    activeMode = 'json';
  }

  await ensureSampleFiles();
  return activeMode;
}

/* ------------------------------------------------------------------ */
/* MySQL: skema, migrasi, seed                                         */
/* ------------------------------------------------------------------ */

function splitSqlStatements(rawSql) {
  return rawSql
    .split('\n')
    .filter((line) => !/^\s*--/.test(line))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !/^CREATE DATABASE/i.test(s) && !/^USE /i.test(s));
}

async function mysqlHasColumn(mysqlPool, table, column) {
  const [rows] = await mysqlPool.query(
    `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column]
  );
  return Number(rows[0].cnt) > 0;
}

async function mysqlEnsureColumn(mysqlPool, table, column, ddl) {
  const exists = await mysqlHasColumn(mysqlPool, table, column);
  if (!exists) await mysqlPool.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${ddl}`);
  return !exists;
}

// Migrasi non-destruktif untuk database MySQL lama (CREATE TABLE IF NOT EXISTS tidak menambah kolom baru).
async function migrateMySql(mysqlPool) {
  // Role 'sistem' diganti nama menjadi 'admin': perluas enum, pindahkan data, lalu rapikan enum.
  const ROLE_ENUM_OLD_NEW = "ENUM('ormawa', 'staff_keuangan', 'wakil_dekan', 'sistem', 'admin') NOT NULL";
  const ROLE_ENUM_FINAL = "ENUM('ormawa', 'staff_keuangan', 'wakil_dekan', 'admin') NOT NULL";
  await mysqlPool.query(`ALTER TABLE users MODIFY role ${ROLE_ENUM_OLD_NEW}`);
  await mysqlPool.query(`ALTER TABLE notifications MODIFY role_target ${ROLE_ENUM_OLD_NEW}`);
  await mysqlPool.query("UPDATE users SET role = 'admin' WHERE role = 'sistem'");
  await mysqlPool.query("UPDATE notifications SET role_target = 'admin' WHERE role_target = 'sistem'");
  await mysqlPool.query("UPDATE audit_logs SET role_pengguna = 'admin' WHERE role_pengguna = 'sistem'");
  await mysqlPool.query(`ALTER TABLE users MODIFY role ${ROLE_ENUM_FINAL}`);
  await mysqlPool.query(`ALTER TABLE notifications MODIFY role_target ${ROLE_ENUM_FINAL}`);
  await mysqlPool.query('ALTER TABLE notifications MODIFY pesan VARCHAR(500) NOT NULL');
  await mysqlPool.query("ALTER TABLE proposals MODIFY dokumen_pdf VARCHAR(255) NOT NULL DEFAULT ''");
  await mysqlPool.query("ALTER TABLE proposals MODIFY dokumen_nama_asli VARCHAR(255) NOT NULL DEFAULT ''");

  await mysqlEnsureColumn(mysqlPool, 'users', 'is_active', 'TINYINT(1) NOT NULL DEFAULT 1');
  await mysqlEnsureColumn(mysqlPool, 'users', 'reset_requested_at', 'DATETIME NULL');
  await mysqlEnsureColumn(mysqlPool, 'proposals', 'deskripsi', 'TEXT NULL');
  await mysqlEnsureColumn(mysqlPool, 'proposals', 'last_reminded_at', 'DATETIME NULL');
  await mysqlEnsureColumn(mysqlPool, 'nota_belanja', 'komponen', "VARCHAR(150) NOT NULL DEFAULT ''");
  await mysqlEnsureColumn(mysqlPool, 'nota_belanja', 'nama_file_asli', 'VARCHAR(255) NULL');
  await mysqlEnsureColumn(mysqlPool, 'audit_logs', 'catatan', 'TEXT NULL');
  await mysqlEnsureColumn(mysqlPool, 'rab_items', 'rekomendasi_keputusan_staff', "VARCHAR(24) NOT NULL DEFAULT 'pending'");
  const addedStaffRecommendation = await mysqlEnsureColumn(mysqlPool, 'rab_items', 'rekomendasi_nominal_staff', 'BIGINT NOT NULL DEFAULT 0');
  await mysqlEnsureColumn(mysqlPool, 'rab_items', 'catatan_staff_item', 'TEXT NULL');
  if (addedStaffRecommendation) {
    await mysqlPool.query('UPDATE rab_items SET rekomendasi_nominal_staff = biaya_diajukan');
  }
  await mysqlEnsureColumn(mysqlPool, 'notifications', 'ormawa_id', 'INT NULL');

  // Kode singkat kegiatan tidak boleh memakai kurung siku.
  await mysqlPool.query("UPDATE proposals SET kode = REPLACE(REPLACE(kode, '[', ''), ']', '') WHERE kode LIKE '%[%' OR kode LIKE '%]%'");
  await mysqlPool.query("UPDATE audit_logs SET aktivitas = REPLACE(REPLACE(aktivitas, '[', ''), ']', '') WHERE aktivitas LIKE '%[%' OR aktivitas LIKE '%]%'");
  await mysqlPool.query("UPDATE notifications SET pesan = REPLACE(REPLACE(pesan, '[', ''), ']', '') WHERE pesan LIKE '%[%' OR pesan LIKE '%]%'");

  // Pengaturan bawaan
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    await mysqlPool.query('INSERT IGNORE INTO settings (setting_key, setting_value) VALUES (?, ?)', [key, value]);
  }

  // Pastikan ada akun Admin agar role ini bisa login.
  const [admins] = await mysqlPool.query("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin'");
  if (Number(admins[0].cnt) === 0) {
    const seed = await createInitialSeedData();
    const admin = seed.users.find((u) => u.role === 'admin');
    const [dupe] = await mysqlPool.query('SELECT COUNT(*) AS cnt FROM users WHERE email = ? OR identifier = ?', [admin.email, admin.identifier]);
    if (Number(dupe[0].cnt) === 0) {
      await mysqlPool.query(
        'INSERT INTO users (nama, email, identifier, password_hash, role, ormawa_id, avatar_initials, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
        [admin.nama, admin.email, admin.identifier, admin.password_hash, admin.role, null, admin.avatar_initials]
      );
    }
  }
}

async function insertSeedIntoMySql(mysqlPool, seed) {
  for (const o of seed.ormawa) {
    await mysqlPool.query('INSERT INTO ormawa (id, singkatan, nama) VALUES (?, ?, ?)', [o.id, o.singkatan, o.nama]);
  }
  for (const u of seed.users) {
    await mysqlPool.query(
      'INSERT INTO users (id, nama, email, identifier, password_hash, role, ormawa_id, avatar_initials, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [u.id, u.nama, u.email, u.identifier, u.password_hash, u.role, u.ormawa_id, u.avatar_initials, u.is_active]
    );
  }
  for (const p of seed.proposals) {
    await mysqlPool.query(
      `INSERT INTO proposals (id, kode, nama_kegiatan, ormawa_id, pengaju_id, tanggal_pelaksanaan, tanggal_pengajuan, periode, deskripsi, dokumen_pdf, dokumen_nama_asli, total_diajukan, total_disetujui, status, catatan_staff, verified_by, verified_at, validated_by, draft_saved_at, finalized_at, last_reminded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        p.id, p.kode, p.nama_kegiatan, p.ormawa_id, p.pengaju_id,
        p.tanggal_pelaksanaan, p.tanggal_pengajuan, p.periode, p.deskripsi,
        p.dokumen_pdf, p.dokumen_nama_asli, p.total_diajukan, p.total_disetujui,
        p.status, p.catatan_staff, p.verified_by,
        p.verified_at ? new Date(p.verified_at) : null,
        p.validated_by,
        p.draft_saved_at ? new Date(p.draft_saved_at) : null,
        p.finalized_at ? new Date(p.finalized_at) : null,
        p.last_reminded_at ? new Date(p.last_reminded_at) : null,
      ]
    );
  }
  for (const r of seed.rabItems) {
    await mysqlPool.query(
      'INSERT INTO rab_items (id, proposal_id, komponen, keterangan, biaya_diajukan, keputusan, nominal_disetujui, catatan_wd, rekomendasi_keputusan_staff, rekomendasi_nominal_staff, catatan_staff_item, urutan) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [r.id, r.proposal_id, r.komponen, r.keterangan, r.biaya_diajukan, r.keputusan, r.nominal_disetujui, r.catatan_wd, 'pending', Number(r.biaya_diajukan || 0), '', r.urutan]
    );
  }
  for (const n of seed.notaBelanja) {
    await mysqlPool.query(
      'INSERT INTO nota_belanja (id, proposal_id, komponen, file_pdf, nama_file_asli, nominal_nota, status, catatan_staff, uploaded_at, verified_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [n.id, n.proposal_id, n.komponen, n.file_pdf, n.nama_file_asli, n.nominal_nota, n.status, n.catatan_staff, new Date(n.uploaded_at), n.verified_at ? new Date(n.verified_at) : null]
    );
  }
  for (const a of seed.auditLogs) {
    await mysqlPool.query(
      'INSERT INTO audit_logs (id, proposal_id, user_id, pengguna_label, role_pengguna, aktivitas, tahap, catatan, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [a.id, a.proposal_id, a.user_id, a.pengguna_label, a.role_pengguna, a.aktivitas, a.tahap, a.catatan, new Date(a.created_at)]
    );
  }
  for (const notif of seed.notifications) {
    await mysqlPool.query(
      'INSERT INTO notifications (id, user_id, role_target, ormawa_id, proposal_id, pesan, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [notif.id, notif.user_id, notif.role_target, notif.ormawa_id, notif.proposal_id, notif.pesan, notif.is_read, new Date(notif.created_at)]
    );
  }
  for (const [key, value] of Object.entries(seed.settings)) {
    await mysqlPool.query(
      'INSERT INTO settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)',
      [key, String(value)]
    );
  }
}

async function ensureMySqlSchemaAndSeed(mysqlPool) {
  const schemaPath = path.join(__dirname, '..', 'data', 'schema.sql');
  const rawSql = fs.readFileSync(schemaPath, 'utf8');
  for (const stmt of splitSqlStatements(rawSql)) {
    await mysqlPool.query(stmt);
  }

  await migrateMySql(mysqlPool);

  const [rows] = await mysqlPool.query('SELECT COUNT(*) AS cnt FROM users');
  if (rows[0].cnt === 0) {
    const seed = await createInitialSeedData();
    await insertSeedIntoMySql(mysqlPool, seed);
    console.log('[DB] Data awal berhasil di-seed ke MySQL.');
  }
}

/** Hapus seluruh data lalu isi ulang dengan data awal (dipakai `npm run reseed`). */
async function resetMySql(mysqlPool) {
  await mysqlPool.query('SET FOREIGN_KEY_CHECKS = 0');
  for (const t of ['notifications', 'audit_logs', 'nota_belanja', 'rab_items', 'proposals', 'users', 'ormawa', 'settings']) {
    await mysqlPool.query(`TRUNCATE TABLE \`${t}\``);
  }
  await mysqlPool.query('SET FOREIGN_KEY_CHECKS = 1');
  const seed = await createInitialSeedData();
  await insertSeedIntoMySql(mysqlPool, seed);
}

/* ------------------------------------------------------------------ */
/* JSON fallback                                                       */
/* ------------------------------------------------------------------ */

function stripBrackets(text) {
  return typeof text === 'string' ? text.replace(/[[\]]/g, '') : text;
}

// Migrasi db.json lama: isi field baru dan bersihkan kurung siku. Mengembalikan true jika ada perubahan.
function migrateJsonDb(db) {
  let changed = false;
  const touch = () => { changed = true; };

  for (const u of db.users) if (u.role === 'sistem') { u.role = 'admin'; touch(); }
  for (const n of db.notifications) if (n.role_target === 'sistem') { n.role_target = 'admin'; touch(); }
  for (const a of db.auditLogs) if (a.role_pengguna === 'sistem') { a.role_pengguna = 'admin'; touch(); }

  db.settings = db.settings || {};
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    if (db.settings[k] === undefined) { db.settings[k] = v; touch(); }
  }
  for (const u of db.users) {
    if (u.is_active === undefined) { u.is_active = 1; touch(); }
    if (u.reset_requested_at === undefined) { u.reset_requested_at = null; touch(); }
  }
  for (const r of db.rabItems) {
    if (r.rekomendasi_keputusan_staff === undefined) { r.rekomendasi_keputusan_staff = 'pending'; touch(); }
    if (r.rekomendasi_nominal_staff === undefined) { r.rekomendasi_nominal_staff = Number(r.biaya_diajukan || 0); touch(); }
    if (r.catatan_staff_item === undefined) { r.catatan_staff_item = ''; touch(); }
  }
  for (const r of db.rabItems) {
    if (r.rekomendasi_keputusan_staff === undefined) { r.rekomendasi_keputusan_staff = 'pending'; touch(); }
    if (r.rekomendasi_nominal_staff === undefined) { r.rekomendasi_nominal_staff = Number(r.biaya_diajukan || 0); touch(); }
    if (r.catatan_staff_item === undefined) { r.catatan_staff_item = ''; touch(); }
  }
  for (const p of db.proposals) {
    if (p.deskripsi === undefined) { p.deskripsi = ''; touch(); }
    if (p.last_reminded_at === undefined) { p.last_reminded_at = null; touch(); }
    const clean = stripBrackets(p.kode);
    if (clean !== p.kode) { p.kode = clean; touch(); }
  }
  for (const n of db.notaBelanja) {
    if (n.komponen === undefined) { n.komponen = ''; touch(); }
    if (n.nama_file_asli === undefined) { n.nama_file_asli = path.basename(n.file_pdf || ''); touch(); }
  }
  for (const a of db.auditLogs) {
    if (a.catatan === undefined) { a.catatan = null; touch(); }
    const clean = stripBrackets(a.aktivitas);
    if (clean !== a.aktivitas) { a.aktivitas = clean; touch(); }
  }
  for (const n of db.notifications) {
    if (n.ormawa_id === undefined) { n.ormawa_id = null; touch(); }
    const clean = stripBrackets(n.pesan);
    if (clean !== n.pesan) { n.pesan = clean; touch(); }
  }
  return changed;
}

async function ensureJsonSeed() {
  if (!fs.existsSync(JSON_DB_PATH)) {
    const seed = await createInitialSeedData();
    fs.mkdirSync(path.dirname(JSON_DB_PATH), { recursive: true });
    fs.writeFileSync(JSON_DB_PATH, JSON.stringify(seed, null, 2), 'utf8');
    return;
  }

  const db = JSON.parse(fs.readFileSync(JSON_DB_PATH, 'utf8'));
  let changed = migrateJsonDb(db);

  // Pastikan ada akun Admin agar role ini bisa login.
  if (!db.users.some((u) => u.role === 'admin')) {
    const seed = await createInitialSeedData();
    const admin = seed.users.find((u) => u.role === 'admin');
    const clash = db.users.some((u) => u.email === admin.email || u.identifier === admin.identifier);
    if (!clash) {
      const nextId = db.users.reduce((m, u) => Math.max(m, u.id), 0) + 1;
      db.users.push({ ...admin, id: nextId });
      changed = true;
    }
  }
  if (changed) {
    fs.writeFileSync(JSON_DB_PATH, JSON.stringify(db, null, 2), 'utf8');
  }
}

function readJsonDb() {
  return JSON.parse(fs.readFileSync(JSON_DB_PATH, 'utf8'));
}

function writeJsonDb(data) {
  fs.writeFileSync(JSON_DB_PATH, JSON.stringify(data, null, 2), 'utf8');
}

/* ------------------------------------------------------------------ */
/* Berkas contoh (PDF proposal & nota hasil seed)                      */
/* ------------------------------------------------------------------ */

async function ensureSampleFiles() {
  fs.mkdirSync(UPLOAD_PROPOSAL_DIR, { recursive: true });
  fs.mkdirSync(UPLOAD_NOTA_DIR, { recursive: true });

  let data;
  if (activeMode === 'json' && fs.existsSync(JSON_DB_PATH)) {
    data = readJsonDb();
  } else {
    data = await createInitialSeedData();
  }

  for (const prop of data.proposals) {
    if (!prop.dokumen_pdf) continue;
    const filename = path.basename(prop.dokumen_pdf);
    const targetPath = path.join(UPLOAD_PROPOSAL_DIR, filename);
    if (!fs.existsSync(targetPath)) {
      const orm = data.ormawa.find((o) => o.id === prop.ormawa_id);
      const items = data.rabItems.filter((r) => r.proposal_id === prop.id);
      fs.writeFileSync(targetPath, buildSampleProposalPdf(prop, orm ? orm.nama : 'Ormawa', items));
    }
  }

  for (const nota of data.notaBelanja || []) {
    if (!nota.file_pdf || !nota.file_pdf.startsWith('/uploads/nota/')) continue;
    const targetPath = path.join(UPLOAD_NOTA_DIR, path.basename(nota.file_pdf));
    if (!fs.existsSync(targetPath)) {
      const prop = data.proposals.find((p) => p.id === nota.proposal_id);
      const orm = prop ? data.ormawa.find((o) => o.id === prop.ormawa_id) : null;
      fs.writeFileSync(targetPath, buildSampleNotaPdf(nota, prop, orm ? orm.nama : 'Ormawa'));
    }
  }
}

/* ------------------------------------------------------------------ */
/* Lapisan akses data bersama (MySQL & JSON)                           */
/* ------------------------------------------------------------------ */

function getMode() {
  return activeMode;
}

function getPool() {
  return pool;
}

function assertTable(table) {
  if (!JSON_KEY[table]) throw new Error(`Tabel tidak dikenal: ${table}`);
}

function assertColumnName(col) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(col)) throw new Error(`Nama kolom tidak valid: ${col}`);
}

/** Ambil seluruh baris sebuah tabel (salinan). */
async function all(table) {
  assertTable(table);
  if (activeMode === 'mysql') {
    const [rows] = await pool.query(`SELECT * FROM \`${table}\``);
    return rows;
  }
  return readJsonDb()[JSON_KEY[table]];
}

/** Sisipkan satu baris; mengembalikan baris dengan `id` terisi. */
async function insert(table, row) {
  assertTable(table);
  if (activeMode === 'mysql') {
    const cols = Object.keys(row);
    cols.forEach(assertColumnName);
    const [res] = await pool.query(
      `INSERT INTO \`${table}\` (${cols.map((c) => `\`${c}\``).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
      cols.map((c) => row[c])
    );
    return { ...row, id: res.insertId };
  }
  const db = readJsonDb();
  const list = db[JSON_KEY[table]];
  const id = list.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0) + 1;
  const saved = { ...row, id };
  list.push(JSON.parse(JSON.stringify(saved)));
  writeJsonDb(db);
  return saved;
}

/** Perbarui kolom pada baris dengan id tertentu. */
async function update(table, id, patch) {
  assertTable(table);
  const cols = Object.keys(patch);
  if (cols.length === 0) return;
  if (activeMode === 'mysql') {
    cols.forEach(assertColumnName);
    await pool.query(
      `UPDATE \`${table}\` SET ${cols.map((c) => `\`${c}\` = ?`).join(', ')} WHERE id = ?`,
      [...cols.map((c) => patch[c]), id]
    );
    return;
  }
  const db = readJsonDb();
  const target = db[JSON_KEY[table]].find((r) => Number(r.id) === Number(id));
  if (target) {
    Object.assign(target, JSON.parse(JSON.stringify(patch)));
    writeJsonDb(db);
  }
}

/** Hapus baris yang cocok dengan semua pasangan kolom=nilai pada `where`. */
async function remove(table, where) {
  assertTable(table);
  const cols = Object.keys(where);
  if (cols.length === 0) throw new Error('remove() membutuhkan kondisi where.');
  if (activeMode === 'mysql') {
    cols.forEach(assertColumnName);
    await pool.query(
      `DELETE FROM \`${table}\` WHERE ${cols.map((c) => `\`${c}\` = ?`).join(' AND ')}`,
      cols.map((c) => where[c])
    );
    return;
  }
  const db = readJsonDb();
  const key = JSON_KEY[table];
  db[key] = db[key].filter((r) => !cols.every((c) => String(r[c]) === String(where[c])));
  writeJsonDb(db);
}

/** Pengaturan sistem sebagai objek { key: 'nilai' } dengan nilai bawaan terisi. */
async function getSettings() {
  const result = { ...DEFAULT_SETTINGS };
  if (activeMode === 'mysql') {
    const [rows] = await pool.query('SELECT setting_key, setting_value FROM settings');
    for (const r of rows) result[r.setting_key] = r.setting_value;
    return result;
  }
  return { ...result, ...(readJsonDb().settings || {}) };
}

async function setSetting(key, value) {
  assertColumnName(key);
  const strValue = String(value);
  if (activeMode === 'mysql') {
    await pool.query(
      'INSERT INTO settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)',
      [key, strValue]
    );
    return;
  }
  const db = readJsonDb();
  db.settings = db.settings || {};
  db.settings[key] = strValue;
  writeJsonDb(db);
}

module.exports = {
  initDatabase,
  getMode,
  getPool,
  readJsonDb,
  writeJsonDb,
  resetMySql,
  all,
  insert,
  update,
  remove,
  getSettings,
  setSetting,
  JSON_DB_PATH,
  UPLOAD_PROPOSAL_DIR,
  UPLOAD_NOTA_DIR,
};
