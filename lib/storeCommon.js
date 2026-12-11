// Helper bersama untuk modul store Ormawa, Staff Keuangan, dan Sistem.
// Semua fungsi di sini bekerja identik untuk mode MySQL maupun JSON lewat lib/db (all/insert/update/remove).
const db = require('./db');
const format = require('./format');

const ROLE_LABEL = {
  ormawa: 'Pengurus Ormawa',
  staff_keuangan: 'Staff Keuangan',
  wakil_dekan: 'Wakil Dekan',
  admin: 'Admin',
};

const APPROVED_STATUSES = ['disetujui', 'disetujui_sebagian'];

function httpError(message, statusCode = 400) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

/** Ambil hanya angka dari input nominal ("Rp. 1.500.000" -> 1500000). */
function parseNominal(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return 0;
  // Terima angka polos atau format ribuan Indonesia (contoh: 1500000 / 1.500.000).
  if (!/^\d+$/.test(raw) && !/^\d{1,3}(?:\.\d{3})+$/.test(raw)) {
    throw httpError('Nominal harus berupa bilangan bulat tanpa huruf atau karakter lain.');
  }
  const digits = raw.replace(/\./g, '');
  const number = Number(digits);
  if (!Number.isSafeInteger(number)) throw httpError('Nominal berada di luar batas angka yang didukung.');
  return number;
}

function toTime(value) {
  const d = format.parseDate(value);
  return d ? d.getTime() : 0;
}

function paginate(rows, page, pageSize) {
  const limit = Math.max(1, Number(pageSize) || 6);
  const currentPage = Math.max(1, Number(page) || 1);
  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(currentPage, totalPages);
  const start = (safePage - 1) * limit;
  return { rows: rows.slice(start, start + limit), total, page: safePage, pageSize: limit, totalPages };
}

async function insertAudit({ proposalId = null, user = null, role, label, aktivitas, tahap, catatan = null }) {
  const effectiveRole = role || (user && user.role) || 'admin';
  return db.insert('audit_logs', {
    proposal_id: proposalId,
    user_id: user ? user.id : null,
    pengguna_label: label || ROLE_LABEL[effectiveRole] || effectiveRole,
    role_pengguna: effectiveRole,
    aktivitas,
    tahap,
    catatan: catatan || null,
    created_at: new Date(),
  });
}

/**
 * Kirim notifikasi terarah.
 *  - userId     : khusus satu pengguna
 *  - ormawaId   : khusus pengurus satu ormawa (role_target 'ormawa')
 *  - tanpa keduanya: seluruh pengguna pada role_target
 */
async function insertNotification({ userId = null, roleTarget, ormawaId = null, proposalId = null, pesan }) {
  return db.insert('notifications', {
    user_id: userId,
    role_target: roleTarget,
    ormawa_id: ormawaId,
    proposal_id: proposalId,
    pesan: String(pesan).slice(0, 500),
    is_read: 0,
    created_at: new Date(),
  });
}

/** Ringkasan nota milik satu proposal dari daftar baris nota_belanja proposal tersebut. */
function summarizeNota(notas) {
  if (!notas || notas.length === 0) {
    return { status: 'belum', count: 0, total: 0, latestUpload: null, catatan: null };
  }
  let status;
  if (notas.some((n) => n.status === 'menunggu')) status = 'menunggu';
  else if (notas.every((n) => n.status === 'terverifikasi')) status = 'terverifikasi';
  else if (notas.some((n) => n.status === 'ditolak')) status = 'ditolak';
  else status = 'revisi';

  const latestUpload = notas.reduce((m, n) => (toTime(n.uploaded_at) > toTime(m) ? n.uploaded_at : m), notas[0].uploaded_at);
  const withNote = notas.find((n) => n.catatan_staff);
  return {
    status,
    count: notas.length,
    total: notas.reduce((s, n) => s + Number(n.nominal_nota || 0), 0),
    latestUpload,
    catatan: withNote ? withNote.catatan_staff : null,
  };
}

function groupBy(rows, key) {
  const map = new Map();
  for (const r of rows) {
    const k = Number(r[key]);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(r);
  }
  return map;
}

/** Proposal + info ormawa (singkatan & nama). */
async function loadProposalsWithOrmawa() {
  const [proposals, ormawa] = await Promise.all([db.all('proposals'), db.all('ormawa')]);
  const byId = new Map(ormawa.map((o) => [Number(o.id), o]));
  return proposals.map((p) => {
    const o = byId.get(Number(p.ormawa_id));
    return { ...p, ormawa_singkatan: o ? o.singkatan : '-', ormawa_nama: o ? o.nama : '-' };
  });
}

async function findProposalWithOrmawa(id) {
  const numId = Number(id);
  if (!numId) return null;
  const list = await loadProposalsWithOrmawa();
  return list.find((p) => Number(p.id) === numId) || null;
}

/** Komponen RAB yang disetujui Wakil Dekan (setuju / setuju sebagian, nominal > 0). */
function approvedRabItems(rabItems) {
  return rabItems
    .filter((r) => ['setuju', 'setuju_sebagian'].includes(r.keputusan) && Number(r.nominal_disetujui) > 0)
    .sort((a, b) => Number(a.urutan) - Number(b.urutan) || Number(a.id) - Number(b.id))
    .map((r) => ({ komponen: r.komponen, nominal: Number(r.nominal_disetujui) }));
}

function addDays(dateInput, days) {
  const d = format.parseDate(dateInput);
  if (!d) return null;
  const out = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  out.setDate(out.getDate() + Number(days || 0));
  return out;
}

module.exports = {
  ROLE_LABEL,
  APPROVED_STATUSES,
  httpError,
  parseNominal,
  toTime,
  paginate,
  insertAudit,
  insertNotification,
  summarizeNota,
  groupBy,
  loadProposalsWithOrmawa,
  findProposalWithOrmawa,
  approvedRabItems,
  addDays,
};
