const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { createInitialSeedData } = require('../data/seedData');
const { buildSampleProposalPdf } = require('./pdfGenerator');

const JSON_DB_PATH = path.join(__dirname, '..', 'data', 'db.json');
const UPLOAD_PROPOSAL_DIR = path.join(__dirname, '..', 'public', 'uploads', 'proposals');
const UPLOAD_NOTA_DIR = path.join(__dirname, '..', 'public', 'uploads', 'nota');

let pool = null;
let activeMode = 'uninitialized'; // 'mysql' | 'json'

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

  await ensureSampleProposalPdfs();
  return activeMode;
}

async function ensureColumn(mysqlPool, table, column, definition) {
  const [cols] = await mysqlPool.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column]
  );
  if (cols.length === 0) {
    await mysqlPool.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
  }
}

async function ensureMySqlSchemaAndSeed(mysqlPool) {
  const schemaPath = path.join(__dirname, '..', 'data', 'schema.sql');
  const rawSql = fs.readFileSync(schemaPath, 'utf8');
  const statements = rawSql
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !/^CREATE DATABASE/i.test(s) && !/^USE /i.test(s));

  for (const stmt of statements) {
    await mysqlPool.query(stmt);
  }

  // Ensure newer columns/enums exist on pre-existing tables
  await mysqlPool.query("ALTER TABLE users MODIFY COLUMN role ENUM('ormawa', 'staff_keuangan', 'wakil_dekan', 'sistem') NOT NULL");
  await ensureColumn(mysqlPool, 'users', 'is_active', 'TINYINT(1) NOT NULL DEFAULT 1');
  await ensureColumn(mysqlPool, 'proposals', 'deskripsi', 'TEXT NULL');
  await ensureColumn(mysqlPool, 'nota_belanja', 'komponen', 'VARCHAR(150) NULL');
  await ensureColumn(mysqlPool, 'nota_belanja', 'nama_file_asli', 'VARCHAR(255) NULL');
  await ensureColumn(mysqlPool, 'nota_belanja', 'verified_by', 'INT NULL');
  await ensureColumn(mysqlPool, 'audit_logs', 'catatan', 'TEXT NULL');
  await mysqlPool.query("ALTER TABLE notifications MODIFY COLUMN role_target ENUM('ormawa', 'staff_keuangan', 'wakil_dekan', 'sistem') NOT NULL");
  await ensureColumn(mysqlPool, 'notifications', 'tipe', "VARCHAR(40) NULL DEFAULT 'status'");

  const [rows] = await mysqlPool.query('SELECT COUNT(*) AS cnt FROM users');
  if (rows[0].cnt === 0) {
    const seed = await createInitialSeedData();
    for (const o of seed.ormawa) {
      await mysqlPool.query('INSERT INTO ormawa (id, singkatan, nama) VALUES (?, ?, ?)', [o.id, o.singkatan, o.nama]);
    }
    for (const u of seed.users) {
      await mysqlPool.query(
        'INSERT INTO users (id, nama, email, identifier, password_hash, role, ormawa_id, avatar_initials, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [u.id, u.nama, u.email, u.identifier, u.password_hash, u.role, u.ormawa_id, u.avatar_initials, u.is_active ?? 1]
      );
    }
    for (const p of seed.proposals) {
      await mysqlPool.query(
        `INSERT INTO proposals (id, kode, nama_kegiatan, deskripsi, ormawa_id, pengaju_id, tanggal_pelaksanaan, tanggal_pengajuan, periode, dokumen_pdf, dokumen_nama_asli, total_diajukan, total_disetujui, status, catatan_staff, verified_by, verified_at, validated_by, draft_saved_at, finalized_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          p.id, p.kode, p.nama_kegiatan, p.deskripsi || null, p.ormawa_id, p.pengaju_id,
          p.tanggal_pelaksanaan, p.tanggal_pengajuan, p.periode,
          p.dokumen_pdf, p.dokumen_nama_asli, p.total_diajukan, p.total_disetujui,
          p.status, p.catatan_staff, p.verified_by,
          p.verified_at ? new Date(p.verified_at) : null,
          p.validated_by,
          p.draft_saved_at ? new Date(p.draft_saved_at) : null,
          p.finalized_at ? new Date(p.finalized_at) : null,
        ]
      );
    }
    for (const r of seed.rabItems) {
      await mysqlPool.query(
        'INSERT INTO rab_items (id, proposal_id, komponen, keterangan, biaya_diajukan, keputusan, nominal_disetujui, catatan_wd, urutan) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [r.id, r.proposal_id, r.komponen, r.keterangan, r.biaya_diajukan, r.keputusan, r.nominal_disetujui, r.catatan_wd, r.urutan]
      );
    }
    for (const n of seed.notaBelanja) {
      await mysqlPool.query(
        'INSERT INTO nota_belanja (id, proposal_id, komponen, file_pdf, nama_file_asli, nominal_nota, status, catatan_staff, verified_by, uploaded_at, verified_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [n.id, n.proposal_id, n.komponen || null, n.file_pdf, n.nama_file_asli || null, n.nominal_nota, n.status, n.catatan_staff, n.verified_by || null, new Date(n.uploaded_at), n.verified_at ? new Date(n.verified_at) : null]
      );
    }
    for (const a of seed.auditLogs) {
      await mysqlPool.query(
        'INSERT INTO audit_logs (id, proposal_id, user_id, pengguna_label, role_pengguna, aktivitas, catatan, tahap, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [a.id, a.proposal_id, a.user_id, a.pengguna_label, a.role_pengguna, a.aktivitas, a.catatan || null, a.tahap, new Date(a.created_at)]
      );
    }
    for (const notif of seed.notifications) {
      await mysqlPool.query(
        'INSERT INTO notifications (id, user_id, role_target, proposal_id, tipe, pesan, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [notif.id, notif.user_id, notif.role_target, notif.proposal_id, notif.tipe || 'status', notif.pesan, notif.is_read, new Date(notif.created_at)]
      );
    }
    for (const [k, v] of Object.entries(seed.systemSettings || {})) {
      await mysqlPool.query('INSERT IGNORE INTO system_settings (setting_key, setting_value) VALUES (?, ?)', [k, String(v)]);
    }
    console.log('[DB] Data awal berhasil di-seed ke MySQL.');
  } else {
    // Ensure sistem user & settings exist on pre-existing MySQL database
    const [sysUsers] = await mysqlPool.query("SELECT id FROM users WHERE role = 'sistem' LIMIT 1");
    if (sysUsers.length === 0) {
      const seed = await createInitialSeedData();
      const sysUser = seed.users.find((u) => u.role === 'sistem');
      if (sysUser) {
        await mysqlPool.query(
          'INSERT IGNORE INTO users (nama, email, identifier, password_hash, role, ormawa_id, avatar_initials, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [sysUser.nama, sysUser.email, sysUser.identifier, sysUser.password_hash, sysUser.role, null, sysUser.avatar_initials, 1]
        );
      }
    }
    const seedDefaults = { nota_deadline_days: '14', auto_reminder_enabled: 'true', last_reminder_run_at: '' };
    for (const [k, v] of Object.entries(seedDefaults)) {
      await mysqlPool.query('INSERT IGNORE INTO system_settings (setting_key, setting_value) VALUES (?, ?)', [k, v]);
    }
  }
}

async function ensureJsonSeed() {
  if (!fs.existsSync(JSON_DB_PATH)) {
    const seed = await createInitialSeedData();
    fs.mkdirSync(path.dirname(JSON_DB_PATH), { recursive: true });
    fs.writeFileSync(JSON_DB_PATH, JSON.stringify(seed, null, 2), 'utf8');
    return;
  }

  // Upgrade existing db.json non-destructively if missing new properties/sistem user
  const db = readJsonDb();
  let changed = false;
  if (!db.systemSettings) {
    db.systemSettings = { nota_deadline_days: '14', auto_reminder_enabled: 'true', last_reminder_run_at: '' };
    changed = true;
  }
  if (!db.users.some((u) => u.role === 'sistem')) {
    const seed = await createInitialSeedData();
    const sysUser = seed.users.find((u) => u.role === 'sistem');
    if (sysUser) {
      const nextId = db.users.reduce((m, u) => Math.max(m, u.id), 0) + 1;
      db.users.push({ ...sysUser, id: nextId });
      changed = true;
    }
  }
  for (const u of db.users) {
    if (typeof u.is_active === 'undefined') {
      u.is_active = 1;
      changed = true;
    }
  }
  if (changed) {
    writeJsonDb(db);
  }
}

function readJsonDb() {
  return JSON.parse(fs.readFileSync(JSON_DB_PATH, 'utf8'));
}

function writeJsonDb(data) {
  fs.writeFileSync(JSON_DB_PATH, JSON.stringify(data, null, 2), 'utf8');
}

async function ensureSampleProposalPdfs() {
  fs.mkdirSync(UPLOAD_PROPOSAL_DIR, { recursive: true });
  fs.mkdirSync(UPLOAD_NOTA_DIR, { recursive: true });
  let seedData;
  if (activeMode === 'json' && fs.existsSync(JSON_DB_PATH)) {
    seedData = readJsonDb();
  } else {
    seedData = await createInitialSeedData();
  }

  for (const prop of seedData.proposals) {
    const filename = path.basename(prop.dokumen_pdf);
    const targetPath = path.join(UPLOAD_PROPOSAL_DIR, filename);
    if (!fs.existsSync(targetPath)) {
      const orm = seedData.ormawa.find((o) => o.id === prop.ormawa_id);
      const items = seedData.rabItems.filter((r) => r.proposal_id === prop.id);
      const pdfBuf = buildSampleProposalPdf(prop, orm ? orm.nama : 'Ormawa', items);
      fs.writeFileSync(targetPath, pdfBuf);
    }
  }
}

function getMode() {
  return activeMode;
}

function getPool() {
  return pool;
}

module.exports = {
  initDatabase,
  getMode,
  getPool,
  readJsonDb,
  writeJsonDb,
  UPLOAD_PROPOSAL_DIR,
  UPLOAD_NOTA_DIR,
};
