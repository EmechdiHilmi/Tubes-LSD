// Modul store untuk role Admin Sistem + pengaturan batas waktu nota + pengingat otomatis.
const db = require('./db');
const format = require('./format');
const {
  APPROVED_STATUSES,
  ROLE_LABEL,
  httpError,
  toTime,
  insertAudit,
  insertNotification,
  summarizeNota,
  groupBy,
  loadProposalsWithOrmawa,
  addDays,
} = require('./storeCommon');

const VALID_ROLES = ['ormawa', 'staff_keuangan', 'wakil_dekan', 'sistem'];
const DAY_MS = 24 * 60 * 60 * 1000;
const NEAR_DEADLINE_DAYS = 3;

function initialsOf(nama) {
  const parts = String(nama || '').replace(/[^A-Za-z\s]/g, ' ').split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'US';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

function startOfToday() {
  const t = new Date();
  return new Date(t.getFullYear(), t.getMonth(), t.getDate());
}

/* ------------------------- Pengaturan batas waktu nota ------------------------- */

// Dikelola oleh Staff Keuangan (bukan Admin Sistem).
async function updateSystemSettings({ nota_deadline_days, auto_reminder_enabled }, user) {
  const days = Number(String(nota_deadline_days ?? '').trim());
  if (!Number.isInteger(days) || days < 1 || days > 90) {
    throw httpError('Batas waktu unggah nota harus berupa bilangan bulat antara 1 sampai 90 hari.');
  }
  const enabled = auto_reminder_enabled === 'true' || auto_reminder_enabled === true ? 'true' : 'false';

  const before = await db.getSettings();
  await db.setSetting('nota_deadline_days', days);
  await db.setSetting('auto_reminder_enabled', enabled);

  const role = user && user.role ? user.role : 'sistem';
  await insertAudit({
    user,
    role,
    aktivitas: `Mengubah konfigurasi batas waktu unggah nota: ${before.nota_deadline_days} → ${days} hari, pengingat otomatis ${enabled === 'true' ? 'aktif' : 'nonaktif'}`,
    tahap: role === 'staff_keuangan' ? 'Nota' : 'Sistem',
  });
  return { nota_deadline_days: String(days), auto_reminder_enabled: enabled };
}

/* ------------------------------ Pengingat nota ------------------------------ */

async function listProposalsNeedingNotaReminder() {
  const [proposals, notaRows, settings] = await Promise.all([
    loadProposalsWithOrmawa(),
    db.all('nota_belanja'),
    db.getSettings(),
  ]);
  const deadlineDays = Number(settings.nota_deadline_days) || 14;
  const notaBy = groupBy(notaRows, 'proposal_id');
  const today = startOfToday();

  const items = proposals
    .filter((p) => APPROVED_STATUSES.includes(p.status))
    .map((p) => {
      const nota = summarizeNota(notaBy.get(Number(p.id)) || []);
      const deadline = addDays(p.tanggal_pelaksanaan, deadlineDays);
      const daysLeft = deadline ? Math.round((deadline.getTime() - today.getTime()) / DAY_MS) : 0;
      return {
        id: p.id,
        kode: p.kode,
        nama_kegiatan: p.nama_kegiatan,
        ormawa_id: p.ormawa_id,
        ormawa_singkatan: p.ormawa_singkatan,
        tanggal_pelaksanaan: p.tanggal_pelaksanaan,
        deadline_date: deadline ? format.toDateInput(deadline) : null,
        nota_status: nota.status,
        days_left: daysLeft,
        is_overdue: daysLeft < 0,
        last_reminded_at: p.last_reminded_at || null,
      };
    })
    .filter((it) => it.nota_status !== 'terverifikasi')
    .sort((a, b) => a.days_left - b.days_left || Number(a.id) - Number(b.id));

  return { deadlineDays, items };
}

/**
 * Kirim pengingat unggah nota. Pengingat hanya dikirim ke ORMAWA PEMILIK PROPOSAL yang
 * notanya belum diunggah / perlu revisi (bukan ke semua ormawa).
 *  - force=true  : manual oleh Admin, kirim ke semua proposal yang masih perlu nota.
 *  - force=false : otomatis, hanya yang mendekati/melewati batas waktu dan belum diingatkan 24 jam terakhir.
 */
async function runNotaDeadlineReminders({ actorLabel = 'Sistem', actorId = null, force = false } = {}) {
  const settings = await db.getSettings();
  if (!force && settings.auto_reminder_enabled !== 'true') {
    return { sentCount: 0, skipped: true };
  }

  const { items } = await listProposalsNeedingNotaReminder();
  const now = new Date();
  let sentCount = 0;

  for (const it of items) {
    if (it.nota_status === 'menunggu') continue; // nota sudah diunggah, tinggal menunggu verifikasi Staff
    if (!force) {
      if (it.days_left > NEAR_DEADLINE_DAYS) continue;
      if (it.last_reminded_at && now.getTime() - toTime(it.last_reminded_at) < DAY_MS) continue;
    }

    const pesan = it.is_overdue
      ? `Pengingat: nota belanja ${it.kode} belum lengkap dan sudah melewati batas waktu unggah (${format.formatDateLong(it.deadline_date)}).`
      : `Pengingat: unggah nota belanja ${it.kode} sebelum ${format.formatDateLong(it.deadline_date)} (sisa ${it.days_left} hari).`;

    await insertNotification({ roleTarget: 'ormawa', ormawaId: it.ormawa_id, proposalId: it.id, pesan });
    await db.update('proposals', it.id, { last_reminded_at: now });
    await insertAudit({
      proposalId: it.id,
      user: actorId ? { id: actorId } : null,
      role: 'sistem',
      label: actorLabel,
      aktivitas: `Mengirim pengingat unggah nota ${it.kode} ke ${it.ormawa_singkatan}`,
      tahap: 'Sistem',
    });
    sentCount += 1;
  }

  await db.setSetting('last_reminder_run_at', now.toISOString());
  return { sentCount };
}

/** Pengumuman dari Admin Sistem ke seluruh pengurus ormawa. */
async function sendAnnouncementToAllOrmawa(pesan, actor) {
  const text = String(pesan || '').trim();
  if (!text) throw httpError('Isi pengumuman tidak boleh kosong.');
  if (text.length > 400) throw httpError('Isi pengumuman maksimal 400 karakter.');

  await insertNotification({ roleTarget: 'ormawa', pesan: `Pengumuman Admin: ${text}` });
  await insertAudit({
    user: actor,
    role: 'sistem',
    label: actor ? `${actor.nama} (Sistem)` : 'Sistem',
    aktivitas: `Mengirim pengumuman ke seluruh ormawa: "${text.slice(0, 80)}${text.length > 80 ? '…' : ''}"`,
    tahap: 'Sistem',
  });
  return { ok: true };
}

/* ------------------------------ Dashboard Sistem ------------------------------ */

async function getSistemDashboardData() {
  const [users, proposals, logs, settings, reminder] = await Promise.all([
    db.all('users'),
    db.all('proposals'),
    db.all('audit_logs'),
    db.getSettings(),
    listProposalsNeedingNotaReminder(),
  ]);

  const recentAudit = [...logs]
    .sort((a, b) => toTime(b.created_at) - toTime(a.created_at) || Number(b.id) - Number(a.id))
    .slice(0, 6);

  return {
    stats: {
      totalUsers: users.length,
      totalProposals: proposals.filter((p) => p.status !== 'draft_ormawa').length,
      pendingNotaReminders: reminder.items.length,
      overdueNotaCount: reminder.items.filter((i) => i.is_overdue).length,
      totalAuditLogs: logs.length,
    },
    settings,
    recentAudit,
  };
}

/* ------------------------------ Manajemen pengguna ------------------------------ */

async function listAllUsersWithOrmawa() {
  const [users, ormawa] = await Promise.all([db.all('users'), db.all('ormawa')]);
  const byId = new Map(ormawa.map((o) => [Number(o.id), o]));
  const roleOrder = { sistem: 0, wakil_dekan: 1, staff_keuangan: 2, ormawa: 3 };
  return users
    .map((u) => {
      const { password_hash, ...safe } = u; // eslint-disable-line no-unused-vars
      const o = u.ormawa_id ? byId.get(Number(u.ormawa_id)) : null;
      return { ...safe, is_active: Number(u.is_active) === 0 ? 0 : 1, ormawa_singkatan: o ? o.singkatan : null };
    })
    .sort((a, b) => (roleOrder[a.role] - roleOrder[b.role]) || Number(a.id) - Number(b.id));
}

async function createUserBySistem({ nama, email, identifier, role, ormawaId, passwordHash }, actor) {
  const cleanNama = String(nama || '').trim();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanId = String(identifier || '').trim();
  if (!cleanNama || !cleanEmail || !cleanId) throw httpError('Nama, NIP/NIM, dan email wajib diisi.');
  if (!VALID_ROLES.includes(role)) throw httpError('Role pengguna tidak valid.');

  const users = await db.all('users');
  if (users.some((u) => String(u.email).toLowerCase() === cleanEmail)) throw httpError('Email sudah terdaftar.');
  if (users.some((u) => String(u.identifier).toLowerCase() === cleanId.toLowerCase())) throw httpError('NIP/NIM sudah terdaftar.');

  let ormawaValue = null;
  if (role === 'ormawa') {
    const orm = (await db.all('ormawa')).find((o) => Number(o.id) === Number(ormawaId));
    if (!orm) throw httpError('Pilih organisasi mahasiswa untuk akun Pengurus Ormawa.');
    ormawaValue = orm.id;
  }

  const saved = await db.insert('users', {
    nama: cleanNama,
    email: cleanEmail,
    identifier: cleanId,
    password_hash: passwordHash,
    role,
    ormawa_id: ormawaValue,
    avatar_initials: initialsOf(cleanNama),
    is_active: 1,
  });
  await insertAudit({
    user: actor,
    role: 'sistem',
    label: actor ? `${actor.nama} (Sistem)` : 'Sistem',
    aktivitas: `Menambahkan akun ${ROLE_LABEL[role]}: ${cleanNama}`,
    tahap: 'Sistem',
  });
  return saved;
}

async function toggleUserActiveBySistem(userId, actor) {
  const target = (await db.all('users')).find((u) => Number(u.id) === Number(userId));
  if (!target) throw httpError('Pengguna tidak ditemukan.', 404);
  if (actor && Number(actor.id) === Number(target.id)) throw httpError('Anda tidak dapat menonaktifkan akun Anda sendiri.');

  const nextActive = Number(target.is_active) === 0 ? 1 : 0;
  await db.update('users', target.id, { is_active: nextActive });
  await insertAudit({
    user: actor,
    role: 'sistem',
    label: actor ? `${actor.nama} (Sistem)` : 'Sistem',
    aktivitas: `${nextActive ? 'Mengaktifkan' : 'Menonaktifkan'} akun ${target.nama}`,
    tahap: 'Sistem',
  });
  return { is_active: nextActive };
}

async function createOrmawaBySistem({ singkatan, nama }, actor) {
  const cleanSingkatan = String(singkatan || '').trim();
  const cleanNama = String(nama || '').trim();
  if (!cleanSingkatan || !cleanNama) throw httpError('Singkatan dan nama organisasi wajib diisi.');

  const list = await db.all('ormawa');
  if (list.some((o) => String(o.singkatan).toLowerCase() === cleanSingkatan.toLowerCase())) {
    throw httpError('Singkatan organisasi sudah digunakan.');
  }
  const saved = await db.insert('ormawa', { singkatan: cleanSingkatan.slice(0, 32), nama: cleanNama.slice(0, 150) });
  await insertAudit({
    user: actor,
    role: 'sistem',
    label: actor ? `${actor.nama} (Sistem)` : 'Sistem',
    aktivitas: `Menambahkan organisasi mahasiswa ${cleanSingkatan}`,
    tahap: 'Sistem',
  });
  return saved;
}

/* ------------------------- Registrasi & lupa kata sandi ------------------------- */

// Pendaftaran mandiri: HANYA role Pengurus Ormawa.
async function registerOrmawaAccount({ nama, email, identifier, ormawaId, passwordHash }) {
  const cleanNama = String(nama || '').trim();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanNim = String(identifier || '').trim();
  if (!cleanNama || !cleanEmail || !cleanNim) throw httpError('Nama, NIM, dan email wajib diisi.');
  if (cleanNama.length > 100) throw httpError('Nama terlalu panjang (maksimal 100 karakter).');
  if (!/^\d{5,20}$/.test(cleanNim)) throw httpError('NIM hanya boleh berisi angka (5-20 digit).');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) throw httpError('Format email tidak valid.');

  const orm = (await db.all('ormawa')).find((o) => Number(o.id) === Number(ormawaId));
  if (!orm) throw httpError('Pilih organisasi mahasiswa Anda.');

  const users = await db.all('users');
  if (users.some((u) => String(u.email).toLowerCase() === cleanEmail)) throw httpError('Email sudah terdaftar.');
  if (users.some((u) => String(u.identifier).toLowerCase() === cleanNim.toLowerCase())) throw httpError('NIM sudah terdaftar.');

  const saved = await db.insert('users', {
    nama: cleanNama,
    email: cleanEmail,
    identifier: cleanNim,
    password_hash: passwordHash,
    role: 'ormawa',
    ormawa_id: orm.id,
    avatar_initials: initialsOf(cleanNama),
    is_active: 1,
  });
  await insertAudit({
    user: saved,
    role: 'ormawa',
    aktivitas: `Mendaftarkan akun baru ${cleanNama} (${orm.singkatan})`,
    tahap: 'Sistem',
  });
  await insertNotification({
    roleTarget: 'sistem',
    pesan: `Akun baru terdaftar: ${cleanNama} (${orm.singkatan}). Periksa di menu Pengguna & Ormawa.`,
  });
  return saved;
}

// Lupa kata sandi: pengguna mengajukan permintaan, Admin Sistem yang menetapkan sandi baru.
// Selalu berhasil secara kasat mata agar tidak membocorkan akun mana yang terdaftar.
async function requestPasswordReset(identifier) {
  const clean = String(identifier || '').trim().toLowerCase();
  if (!clean) throw httpError('Masukkan email, NIP, atau NIM Anda.');

  const user = (await db.all('users')).find(
    (u) => String(u.email).toLowerCase() === clean || String(u.identifier).toLowerCase() === clean
  );
  if (!user || Number(user.is_active) === 0) return { found: false };

  const pesan = `Permintaan reset kata sandi dari ${user.nama} (${user.identifier}, ${ROLE_LABEL[user.role]}).`;
  const pending = (await db.all('notifications')).some(
    (n) => n.role_target === 'sistem' && !Number(n.is_read) && n.pesan === pesan
  );
  if (!pending) {
    await insertNotification({ roleTarget: 'sistem', pesan });
    await insertAudit({ user, role: user.role, aktivitas: 'Meminta reset kata sandi', tahap: 'Sistem' });
  }
  return { found: true };
}

async function resetUserPasswordBySistem(userId, passwordHash, actor) {
  const target = (await db.all('users')).find((u) => Number(u.id) === Number(userId));
  if (!target) throw httpError('Pengguna tidak ditemukan.', 404);
  await db.update('users', target.id, { password_hash: passwordHash });
  await insertAudit({
    user: actor,
    role: 'sistem',
    label: actor ? `${actor.nama} (Sistem)` : 'Sistem',
    aktivitas: `Mereset kata sandi akun ${target.nama}`,
    tahap: 'Sistem',
  });
  return { ok: true };
}

module.exports = {
  registerOrmawaAccount,
  requestPasswordReset,
  resetUserPasswordBySistem,
  updateSystemSettings,
  listProposalsNeedingNotaReminder,
  runNotaDeadlineReminders,
  sendAnnouncementToAllOrmawa,
  getSistemDashboardData,
  listAllUsersWithOrmawa,
  createUserBySistem,
  toggleUserActiveBySistem,
  createOrmawaBySistem,
};
