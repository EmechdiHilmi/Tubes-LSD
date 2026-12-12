// Modul store untuk role Pengurus Ormawa.
const db = require('./db');
const format = require('./format');
const {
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
} = require('./storeCommon');

const EDITABLE_STATUSES = ['draft_ormawa', 'revisi_staff'];
const PROSES_STATUSES = ['menunggu_verifikasi', 'menunggu_validasi', 'draft_keputusan'];
const DITOLAK_STATUSES = ['ditolak_staff', 'ditolak'];
// Pemisahan halaman "Proposal Saya": proposal yang sudah berakhir (disetujui / ditolak) masuk Halaman 2 (Riwayat).
const SELESAI_STATUSES = [...APPROVED_STATUSES, ...DITOLAK_STATUSES];

// Draft keputusan Wakil Dekan belum final, jadi bagi Ormawa dianggap masih "menunggu validasi".
function ormawaVisibleStatus(status) {
  return status === 'draft_keputusan' ? 'menunggu_validasi' : status;
}

function generateKode(nama) {
  const words = String(nama || '').replace(/[^A-Za-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'KEGIATAN';
  if (words.length === 1) return words[0].toUpperCase().slice(0, 20);
  if (/^[A-Z0-9]{2,}$/.test(words[0])) {
    return `${words[0]}-${words.slice(1).map((w) => w[0].toUpperCase()).join('')}`.slice(0, 30);
  }
  return words.map((w) => w[0].toUpperCase()).join('').slice(0, 12);
}

async function getOrmawaStats(ormawaId) {
  const proposals = (await db.all('proposals')).filter((p) => Number(p.ormawa_id) === Number(ormawaId));
  const visible = proposals.map((p) => ormawaVisibleStatus(p.status));
  return {
    draft: visible.filter((s) => s === 'draft_ormawa').length,
    menungguVerifikasi: visible.filter((s) => PROSES_STATUSES.includes(s)).length,
    disetujui: visible.filter((s) => APPROVED_STATUSES.includes(s)).length,
    ditolak: visible.filter((s) => DITOLAK_STATUSES.includes(s)).length,
  };
}

function matchesOrmawaStatusFilter(status, filter) {
  if (!filter || filter === 'all') return true;
  if (filter === 'proses') return PROSES_STATUSES.includes(status);
  if (filter === 'disetujui_all') return APPROVED_STATUSES.includes(status);
  if (filter === 'ditolak_all') return DITOLAK_STATUSES.includes(status);
  return status === filter;
}

// bagian: 'proses' (Halaman 1: masih berjalan), 'riwayat' (Halaman 2: sudah selesai), atau kosong (semua).
function matchesBagian(status, bagian) {
  if (bagian === 'proses') return !SELESAI_STATUSES.includes(status);
  if (bagian === 'riwayat') return SELESAI_STATUSES.includes(status);
  return true;
}

async function listProposalsForOrmawa(ormawaId, { search = '', status = 'all', sort = 'terbaru', page = 1, pageSize = 8, bagian = null } = {}) {
  const q = String(search || '').trim().toLowerCase();
  const mine = (await db.all('proposals'))
    .filter((p) => Number(p.ormawa_id) === Number(ormawaId))
    .map((p) => ({ ...p, status: ormawaVisibleStatus(p.status) }));
  const counts = {
    proses: mine.filter((p) => matchesBagian(p.status, 'proses')).length,
    riwayat: mine.filter((p) => matchesBagian(p.status, 'riwayat')).length,
  };
  let rows = mine
    .filter((p) => matchesBagian(p.status, bagian))
    .filter((p) => matchesOrmawaStatusFilter(p.status, status))
    .filter((p) => !q || `${p.kode} ${p.nama_kegiatan}`.toLowerCase().includes(q));

  rows.sort((a, b) => {
    // Proposal yang masih diproses ditampilkan lebih dahulu; hasil validasi final berada setelahnya.
    const rank = (p) => PROSES_STATUSES.includes(p.status) ? 0 : p.status === 'draft_ormawa' ? 1 : 2;
    const statusOrder = rank(a) - rank(b);
    if (statusOrder) return statusOrder;
    const diff = toTime(b.tanggal_pengajuan) - toTime(a.tanggal_pengajuan);
    const cmp = diff || Number(b.id) - Number(a.id);
    return sort === 'terlama' ? -cmp : cmp;
  });
  return { ...paginate(rows, page, pageSize), counts };
}

async function listOrmawaRecentActivities(ormawaId, limit = 6) {
  const [proposals, logs] = await Promise.all([db.all('proposals'), db.all('audit_logs')]);
  const mineList = proposals.filter((p) => Number(p.ormawa_id) === Number(ormawaId));
  const mine = new Map(mineList.map((p) => [Number(p.id), p]));
  return logs
    .filter((a) => a.proposal_id && mine.has(Number(a.proposal_id)))
    // Draft keputusan Wakil Dekan belum final dan tidak ditampilkan ke Ormawa.
    .filter((a) => !/^Menyimpan draft keputusan/.test(a.aktivitas))
    .sort((a, b) => toTime(b.created_at) - toTime(a.created_at) || Number(b.id) - Number(a.id))
    .slice(0, limit)
    // Rujukan proposal (kode & nama kegiatan) agar sama dengan yang tampil di halaman detail proposal.
    .map((a) => {
      const prop = mine.get(Number(a.proposal_id));
      return { ...a, proposal_kode: prop ? prop.kode : '', proposal_nama: prop ? prop.nama_kegiatan : '' };
    });
}

async function getProposalDetailForOrmawa(proposalId, ormawaId) {
  const prop = await findProposalWithOrmawa(proposalId);
  if (!prop || Number(prop.ormawa_id) !== Number(ormawaId)) return null;

  const [rab, logs, notaRows] = await Promise.all([db.all('rab_items'), db.all('audit_logs'), db.all('nota_belanja')]);
  const isDraftKeputusan = prop.status === 'draft_keputusan';

  let rabItems = rab
    .filter((r) => Number(r.proposal_id) === Number(prop.id))
    .sort((a, b) => Number(a.urutan) - Number(b.urutan) || Number(a.id) - Number(b.id));
  if (isDraftKeputusan) {
    rabItems = rabItems.map((r) => ({ ...r, keputusan: 'pending', nominal_disetujui: 0, catatan_wd: '' }));
  }

  const staffLogs = logs
    .filter((a) => Number(a.proposal_id) === Number(prop.id) && a.role_pengguna === 'staff_keuangan')
    .sort((a, b) => toTime(b.created_at) - toTime(a.created_at) || Number(b.id) - Number(a.id));

  // Riwayat pengajuan lengkap semua pihak (Ormawa, Staff Keuangan, Wakil Dekan) untuk proposal ini.
  // Draft keputusan Wakil Dekan belum final, jadi tidak ditampilkan ke Ormawa (sama seperti di Dashboard).
  const riwayatLogs = logs
    .filter((a) => Number(a.proposal_id) === Number(prop.id))
    .filter((a) => !/^Menyimpan draft keputusan/.test(a.aktivitas))
    .sort((a, b) => toTime(b.created_at) - toTime(a.created_at) || Number(b.id) - Number(a.id));

  const notas = notaRows
    .filter((n) => Number(n.proposal_id) === Number(prop.id))
    .sort((a, b) => toTime(a.uploaded_at) - toTime(b.uploaded_at) || Number(a.id) - Number(b.id));
  const nota = summarizeNota(notas);

  const status = ormawaVisibleStatus(prop.status);
  const proposal = {
    ...prop,
    status,
    total_disetujui: isDraftKeputusan ? 0 : prop.total_disetujui,
  };

  return {
    proposal,
    rabItems,
    staffLogs,
    riwayatLogs,
    notas,
    notaStatus: nota.status,
    canEdit: EDITABLE_STATUSES.includes(prop.status),
    canUploadNota: APPROVED_STATUSES.includes(prop.status) && nota.status !== 'terverifikasi',
  };
}

function validDateOrNull(value) {
  const iso = format.toDateInput(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : null;
}

function normalizeRabItems(rabItems) {
  const out = [];
  for (const raw of Array.isArray(rabItems) ? rabItems : []) {
    const komponen = String(raw.komponen || '').trim();
    const biaya = parseNominal(raw.biaya_diajukan);
    const keterangan = String(raw.keterangan || '').trim();
    if (!komponen && !biaya && !keterangan) continue; // baris kosong diabaikan
    if (!komponen) throw httpError('Nama komponen biaya wajib diisi pada setiap baris RAB.');
    if (biaya <= 0) throw httpError(`Biaya untuk komponen "${komponen}" harus lebih dari Rp. 0.`);
    out.push({
      komponen: komponen.slice(0, 150),
      biaya_diajukan: biaya,
      keterangan: (keterangan || '-').slice(0, 255),
    });
  }
  return out;
}

/**
 * Buat / perbarui proposal oleh Pengurus Ormawa.
 *  - Organisasi SELALU diambil dari akun yang login (input ormawa_id dari form diabaikan).
 *  - Dokumen proposal wajib ada saat diajukan (submit); draft boleh tanpa dokumen.
 *  - Kode singkat tidak memakai kurung siku.
 */
async function createOrUpdateProposalByOrmawa(user, data, { proposalId = null, submitAction = 'draft' } = {}) {
  if (!user || user.role !== 'ormawa' || !user.ormawa_id) {
    throw httpError('Akun Anda tidak terhubung dengan organisasi mahasiswa.', 403);
  }
  const isSubmit = submitAction === 'submit';
  const ormawaId = Number(user.ormawa_id);

  let existing = null;
  if (proposalId) {
    existing = (await db.all('proposals')).find((p) => Number(p.id) === Number(proposalId));
    if (!existing || Number(existing.ormawa_id) !== ormawaId) {
      throw httpError('Proposal tidak ditemukan atau bukan milik organisasi Anda.', 404);
    }
    if (!EDITABLE_STATUSES.includes(existing.status)) {
      throw httpError('Proposal ini sudah diajukan dan tidak dapat diubah lagi.');
    }
  }

  const nama = String(data.nama_kegiatan || '').trim();
  if (!nama) throw httpError('Nama kegiatan wajib diisi.');
  const tanggal = validDateOrNull(data.tanggal_pelaksanaan);
  if (!tanggal) throw httpError('Tanggal pelaksanaan wajib diisi dengan format yang benar.');

  const rabItems = normalizeRabItems(data.rabItems);
  if (isSubmit && rabItems.length === 0) {
    throw httpError('Tambahkan minimal satu komponen biaya pada Rencana Anggaran Biaya sebelum mengajukan.');
  }

  const dokumenPdf = data.dokumen_pdf || (data.hapus_dokumen_pdf ? '' : (existing ? existing.dokumen_pdf : '') || '');
  const dokumenNama = data.dokumen_pdf
    ? data.dokumen_nama_asli || ''
    : data.hapus_dokumen_pdf ? '' : (existing ? existing.dokumen_nama_asli : '') || '';
  if (isSubmit && !dokumenPdf) {
    throw httpError('Dokumen proposal anggaran (PDF) wajib diunggah sebelum proposal diajukan.');
  }

  const kode = (format.cleanKode(data.kode) || generateKode(nama)).slice(0, 64);
  const periode = String(data.periode || '').trim() || 'Semester Ganjil 2026';
  const total = rabItems.reduce((s, r) => s + r.biaya_diajukan, 0);
  const today = new Date();
  const todayStr = format.toDateInput(today);

  const fields = {
    kode,
    nama_kegiatan: nama.slice(0, 200),
    deskripsi: String(data.deskripsi || '').trim(),
    tanggal_pelaksanaan: tanggal,
    periode,
    dokumen_pdf: dokumenPdf,
    dokumen_nama_asli: dokumenNama,
    total_diajukan: total,
    status: isSubmit ? 'menunggu_verifikasi' : 'draft_ormawa',
  };

  let saved;
  const wasRevision = existing && existing.status === 'revisi_staff';
  if (existing) {
    const patch = { ...fields };
    if (isSubmit) {
      patch.tanggal_pengajuan = todayStr;
      patch.catatan_staff = null;
      patch.verified_at = null;
    }
    await db.update('proposals', existing.id, patch);
    await db.remove('rab_items', { proposal_id: existing.id });
    saved = { ...existing, ...patch };
  } else {
    saved = await db.insert('proposals', {
      ...fields,
      ormawa_id: ormawaId,
      pengaju_id: user.id,
      tanggal_pengajuan: todayStr,
      catatan_staff: null,
      verified_by: null,
      verified_at: null,
      validated_by: null,
      draft_saved_at: null,
      finalized_at: null,
      total_disetujui: 0,
    });
  }

  let urutan = 1;
  for (const item of rabItems) {
    await db.insert('rab_items', {
      proposal_id: saved.id,
      komponen: item.komponen,
      keterangan: item.keterangan,
      biaya_diajukan: item.biaya_diajukan,
      keputusan: 'pending',
      nominal_disetujui: item.biaya_diajukan,
      catatan_wd: '',
      rekomendasi_keputusan_staff: 'pending',
      rekomendasi_nominal_staff: item.biaya_diajukan,
      catatan_staff_item: '',
      urutan: urutan++,
    });
  }

  if (isSubmit) {
    const orm = (await db.all('ormawa')).find((o) => Number(o.id) === ormawaId);
    const singkatan = orm ? orm.singkatan : 'Ormawa';
    await insertAudit({
      proposalId: saved.id,
      user,
      role: 'ormawa',
      aktivitas: wasRevision ? `Mengajukan ulang proposal ${kode} setelah revisi` : `Mengajukan proposal ${kode}`,
      tahap: 'Pengajuan',
    });
    await insertNotification({
      roleTarget: 'staff_keuangan',
      proposalId: saved.id,
      pesan: `Proposal ${kode} dari ${singkatan} ${wasRevision ? 'diajukan ulang dan ' : ''}menunggu verifikasi Anda.`,
    });
  }

  return saved;
}

async function listApprovedProposalsForOrmawaLaporan(ormawaId) {
  const [proposals, rab, notaRows, settings] = await Promise.all([
    db.all('proposals'),
    db.all('rab_items'),
    db.all('nota_belanja'),
    db.getSettings(),
  ]);
  const deadlineDays = Number(settings.nota_deadline_days) || 14;
  const rabBy = groupBy(rab, 'proposal_id');
  const notaBy = groupBy(notaRows, 'proposal_id');

  return proposals
    .filter((p) => Number(p.ormawa_id) === Number(ormawaId) && APPROVED_STATUSES.includes(p.status))
    .sort((a, b) => toTime(b.tanggal_pelaksanaan) - toTime(a.tanggal_pelaksanaan) || Number(b.id) - Number(a.id))
    .map((p) => {
      const nota = summarizeNota(notaBy.get(Number(p.id)) || []);
      return {
        ...p,
        notaStatus: nota.status,
        notaCount: nota.count,
        totalNota: nota.total,
        catatanRevisi: nota.catatan,
        deadlineDate: format.toDateInput(addDays(p.tanggal_pelaksanaan, deadlineDays)),
        approvedItems: approvedRabItems(rabBy.get(Number(p.id)) || []),
      };
    });
}

async function uploadNotaByOrmawa(proposalId, user, notaItems) {
  const prop = (await db.all('proposals')).find((p) => Number(p.id) === Number(proposalId));
  if (!prop || Number(prop.ormawa_id) !== Number(user.ormawa_id)) {
    throw httpError('Proposal tidak ditemukan atau bukan milik organisasi Anda.', 404);
  }
  if (!APPROVED_STATUSES.includes(prop.status)) {
    throw httpError('Nota belanja hanya dapat diunggah untuk proposal yang telah disetujui Wakil Dekan.');
  }

  const [rab, notaRows] = await Promise.all([db.all('rab_items'), db.all('nota_belanja')]);
  const existing = notaRows.filter((n) => Number(n.proposal_id) === Number(prop.id));
  if (summarizeNota(existing).status === 'terverifikasi') {
    throw httpError('Nota belanja proposal ini sudah terverifikasi dan tidak dapat diunggah ulang.');
  }

  const items = Array.isArray(notaItems) ? notaItems : [];
  if (items.length === 0) throw httpError('Unggah minimal satu dokumen nota belanja.');

  // Komponen nota harus berasal dari komponen RAB yang DISETUJUI.
  const allowed = approvedRabItems(rab.filter((r) => Number(r.proposal_id) === Number(prop.id)));
  const allowedNames = new Set(allowed.map((a) => a.komponen));

  const cleaned = items.map((it) => {
    const komponen = String(it.komponen || '').trim();
    const nominal = parseNominal(it.nominal_nota);
    if (!allowedNames.has(komponen)) {
      throw httpError(`Komponen "${komponen || '-'}" bukan komponen biaya yang disetujui untuk proposal ini.`);
    }
    if (nominal <= 0) throw httpError(`Nominal nota untuk komponen "${komponen}" harus lebih dari Rp. 0.`);
    if (!it.file_pdf) throw httpError(`File nota untuk komponen "${komponen}" belum dipilih.`);
    return { komponen, nominal_nota: nominal, file_pdf: it.file_pdf, nama_file_asli: it.nama_file_asli || null };
  });

  // Setiap komponen yang disetujui wajib memiliki minimal satu nota; boleh menambah nota lain
  // (komponen yang sama dapat diunggah lebih dari satu kali).
  const uploadedNames = new Set(cleaned.map((c) => c.komponen));
  const missing = allowed.filter((a) => !uploadedNames.has(a.komponen)).map((a) => a.komponen);
  if (missing.length > 0) {
    throw httpError(`Nota belum lengkap. Unggah minimal satu nota untuk setiap komponen yang disetujui. Belum ada nota untuk: ${missing.join(', ')}.`);
  }

  // Unggah ulang setelah revisi/penolakan menggantikan nota lama.
  for (const old of existing.filter((n) => ['revisi', 'ditolak'].includes(n.status))) {
    await db.remove('nota_belanja', { id: old.id });
  }

  const now = new Date();
  for (const it of cleaned) {
    await db.insert('nota_belanja', {
      proposal_id: prop.id,
      komponen: it.komponen,
      file_pdf: it.file_pdf,
      nama_file_asli: it.nama_file_asli,
      nominal_nota: it.nominal_nota,
      status: 'menunggu',
      catatan_staff: null,
      uploaded_at: now,
      verified_at: null,
    });
  }

  const orm = (await db.all('ormawa')).find((o) => Number(o.id) === Number(prop.ormawa_id));
  await insertAudit({
    proposalId: prop.id,
    user,
    role: 'ormawa',
    aktivitas: `Mengunggah nota belanja ${prop.kode} (${cleaned.length} dokumen)`,
    tahap: 'Nota',
  });
  await insertNotification({
    roleTarget: 'staff_keuangan',
    proposalId: prop.id,
    pesan: `Nota belanja ${prop.kode} dari ${orm ? orm.singkatan : 'Ormawa'} menunggu verifikasi Anda.`,
  });

  return {
    proposalId: prop.id,
    count: cleaned.length,
    total: cleaned.reduce((s, i) => s + i.nominal_nota, 0),
  };
}

module.exports = {
  generateKode,
  getOrmawaStats,
  listProposalsForOrmawa,
  listOrmawaRecentActivities,
  getProposalDetailForOrmawa,
  createOrUpdateProposalByOrmawa,
  listApprovedProposalsForOrmawaLaporan,
  uploadNotaByOrmawa,
};
