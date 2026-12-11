// Modul store untuk role Staff Keuangan: verifikasi proposal & nota belanja.
const db = require('./db');
const {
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
} = require('./storeCommon');

// Staff Keuangan melihat semua proposal yang SUDAH diajukan (bukan draft Ormawa).
const isSubmitted = (p) => p.status !== 'draft_ormawa';

const STAFF_STATUS_GROUPS = {
  terverifikasi: ['menunggu_validasi', 'draft_keputusan'], // sudah lolos verifikasi, menunggu Wakil Dekan
  ditolak: ['ditolak_staff', 'ditolak'],
};

function matchesStaffStatus(status, filter) {
  if (!filter || filter === 'all') return true;
  if (STAFF_STATUS_GROUPS[filter]) return STAFF_STATUS_GROUPS[filter].includes(status);
  return status === filter;
}

async function notaSummaryByProposal() {
  const notaRows = await db.all('nota_belanja');
  const map = new Map();
  for (const [pid, rows] of groupBy(notaRows, 'proposal_id')) map.set(pid, { rows, ...summarizeNota(rows) });
  return map;
}

async function getStaffKeuanganStats() {
  const [proposals, notaMap] = await Promise.all([db.all('proposals'), notaSummaryByProposal()]);
  const submitted = proposals.filter(isSubmitted);
  return {
    menungguVerifikasi: submitted.filter((p) => p.status === 'menunggu_verifikasi').length,
    notaPerluVerifikasi: [...notaMap.values()].filter((n) => n.status === 'menunggu').length,
    terverifikasi: submitted.filter((p) => STAFF_STATUS_GROUPS.terverifikasi.includes(p.status)).length,
    ditolak: submitted.filter((p) => STAFF_STATUS_GROUPS.ditolak.includes(p.status)).length,
  };
}

async function listProposalsForStaffKeuangan({
  search = '', status = 'all', ormawaId = 'all', periode = 'all', sort = 'terbaru', page = 1, pageSize = 6,
} = {}) {
  const q = String(search || '').trim().toLowerCase();
  const rows = (await loadProposalsWithOrmawa())
    .filter(isSubmitted)
    .filter((p) => matchesStaffStatus(p.status, status))
    .filter((p) => ormawaId === 'all' || !ormawaId || Number(p.ormawa_id) === Number(ormawaId))
    .filter((p) => periode === 'all' || !periode || p.periode === periode)
    .filter((p) => !q || `${p.kode} ${p.nama_kegiatan} ${p.ormawa_singkatan} ${p.ormawa_nama}`.toLowerCase().includes(q));

  rows.sort((a, b) => {
    if (sort === 'rab_terbesar') return Number(b.total_diajukan) - Number(a.total_diajukan);
    if (sort === 'rab_terkecil') return Number(a.total_diajukan) - Number(b.total_diajukan);
    const diff = toTime(b.tanggal_pengajuan) - toTime(a.tanggal_pengajuan);
    const cmp = diff || Number(b.id) - Number(a.id);
    return sort === 'terlama' ? -cmp : cmp;
  });
  return paginate(rows, page, pageSize);
}

async function getStaffKeuanganDashboardQueues(limit = 6) {
  const [proposals, notaMap] = await Promise.all([loadProposalsWithOrmawa(), notaSummaryByProposal()]);
  const items = [];

  for (const p of proposals.filter((x) => x.status === 'menunggu_verifikasi')) {
    items.push({
      type: 'proposal', id: p.id, kode: p.kode, nama_kegiatan: p.nama_kegiatan,
      ormawa_singkatan: p.ormawa_singkatan, nominal: Number(p.total_diajukan), waktu: p.tanggal_pengajuan,
    });
  }
  for (const [pid, nota] of notaMap) {
    if (nota.status !== 'menunggu') continue;
    const p = proposals.find((x) => Number(x.id) === pid);
    if (!p) continue;
    items.push({
      type: 'nota', id: p.id, kode: p.kode, nama_kegiatan: p.nama_kegiatan,
      ormawa_singkatan: p.ormawa_singkatan, nominal: nota.total, waktu: nota.latestUpload,
    });
  }
  items.sort((a, b) => toTime(b.waktu) - toTime(a.waktu));
  return items.slice(0, limit);
}

async function getProposalDetailForStaffKeuangan(proposalId) {
  const proposal = await findProposalWithOrmawa(proposalId);
  if (!proposal || !isSubmitted(proposal)) return null;

  const [rab, logs] = await Promise.all([db.all('rab_items'), db.all('audit_logs')]);
  return {
    proposal,
    rabItems: rab
      .filter((r) => Number(r.proposal_id) === Number(proposal.id))
      .sort((a, b) => Number(a.urutan) - Number(b.urutan) || Number(a.id) - Number(b.id)),
    auditLogs: logs
      .filter((a) => Number(a.proposal_id) === Number(proposal.id))
      // Draft keputusan Wakil Dekan bersifat internal Wakil Dekan.
      .filter((a) => !/^Menyimpan draft keputusan/.test(a.aktivitas))
      .sort((a, b) => toTime(b.created_at) - toTime(a.created_at) || Number(b.id) - Number(a.id)),
    isEditable: proposal.status === 'menunggu_verifikasi',
  };
}

function normalizeDecision(keputusan, catatan) {
  const decision = String(keputusan || '');
  if (!['setuju', 'revisi', 'tolak'].includes(decision)) {
    throw httpError('Keputusan verifikasi tidak valid.');
  }
  const note = String(catatan || '').trim();
  if ((decision === 'revisi' || decision === 'tolak') && !note) {
    throw httpError('Catatan wajib diisi saat meminta revisi atau menolak.');
  }
  return { decision, note };
}

async function verifyProposalByStaff(proposalId, user, { keputusan, catatan, rekomendasiItems = [] } = {}) {
  const detail = await getProposalDetailForStaffKeuangan(proposalId);
  const proposal = detail && detail.proposal;
  if (!proposal || !isSubmitted(proposal)) throw httpError('Proposal tidak ditemukan.', 404);
  if (proposal.status !== 'menunggu_verifikasi') {
    throw httpError('Proposal ini sudah diverifikasi sebelumnya.');
  }
  const { decision, note } = normalizeDecision(keputusan, catatan);
  const currentRab = detail.rabItems;
  const submitted = Array.isArray(rekomendasiItems) ? rekomendasiItems : [];
  for (const item of currentRab) {
    const incoming = submitted.find((x) => Number(x.id) === Number(item.id));
    const recommendation = String(incoming?.keputusan || 'pending');
    const noteItem = String(incoming?.catatan || '').trim().slice(0, 1000);
    const rawNominal = String(incoming?.nominal ?? '').trim();
    // Nominal diketik di kolom teks (boleh berformat ribuan "1.500.000"); kosong = sesuai pengajuan (separuh jika "setuju sebagian").
    let nominal;
    if (rawNominal === '') nominal = recommendation === 'setuju_sebagian' ? Math.floor(Number(item.biaya_diajukan) / 2) : Number(item.biaya_diajukan);
    else {
      try { nominal = parseNominal(rawNominal); } catch (_e) { nominal = NaN; }
    }
    const submittedAmount = Number(item.biaya_diajukan);
    if (!['setuju', 'setuju_sebagian', 'tolak'].includes(recommendation)) {
      throw httpError(`Pilih rekomendasi Staff Keuangan untuk komponen "${item.komponen}".`);
    }
    if (recommendation === 'setuju') nominal = submittedAmount;
    if (recommendation === 'tolak') nominal = 0;
    if (!Number.isSafeInteger(nominal) || nominal < 0 || nominal > submittedAmount || (recommendation === 'setuju_sebagian' && (nominal <= 0 || nominal >= submittedAmount))) {
      throw httpError(`Nominal rekomendasi untuk komponen "${item.komponen}" tidak valid.`);
    }
    if (['setuju_sebagian', 'tolak'].includes(recommendation) && !noteItem) {
      throw httpError(`Catatan wajib diisi untuk rekomendasi ${recommendation === 'tolak' ? 'penolakan' : 'setuju sebagian'} pada komponen "${item.komponen}".`);
    }
    await db.update('rab_items', item.id, {
      rekomendasi_keputusan_staff: recommendation,
      rekomendasi_nominal_staff: nominal,
      catatan_staff_item: noteItem,
    });
  }
  const now = new Date();

  const nextStatus = { setuju: 'menunggu_validasi', revisi: 'revisi_staff', tolak: 'ditolak_staff' }[decision];
  await db.update('proposals', proposal.id, {
    status: nextStatus,
    catatan_staff: note || proposal.catatan_staff || null,
    verified_by: user.id,
    verified_at: now,
  });

  const aksi = { setuju: 'Memverifikasi', revisi: 'Meminta revisi', tolak: 'Menolak' }[decision];
  await insertAudit({
    proposalId: proposal.id,
    user,
    role: 'staff_keuangan',
    aktivitas: `${aksi} proposal ${proposal.kode}`,
    tahap: 'Verifikasi',
    catatan: note,
  });

  if (decision === 'setuju') {
    await insertNotification({
      roleTarget: 'wakil_dekan',
      proposalId: proposal.id,
      pesan: `Proposal ${proposal.kode} dari ${proposal.ormawa_singkatan} telah diverifikasi Staff Keuangan dan menunggu validasi Anda.`,
    });
    await insertNotification({
      roleTarget: 'ormawa',
      ormawaId: proposal.ormawa_id,
      proposalId: proposal.id,
      pesan: `Proposal ${proposal.kode} telah diverifikasi Staff Keuangan dan diteruskan ke Wakil Dekan.`,
    });
  } else {
    const teks = decision === 'revisi' ? 'perlu direvisi' : 'ditolak';
    await insertNotification({
      roleTarget: 'ormawa',
      ormawaId: proposal.ormawa_id,
      proposalId: proposal.id,
      pesan: `Proposal ${proposal.kode} ${teks} oleh Staff Keuangan: ${note}`,
    });
  }
  return { status: nextStatus };
}

/* ------------------------------ Nota belanja ------------------------------ */

async function getNotaStats() {
  const notaMap = await notaSummaryByProposal();
  const list = [...notaMap.values()];
  return {
    total: list.length,
    menunggu: list.filter((n) => n.status === 'menunggu').length,
    terverifikasi: list.filter((n) => n.status === 'terverifikasi').length,
    perluRevisi: list.filter((n) => n.status === 'revisi' || n.status === 'ditolak').length,
  };
}

async function listNotaForStaffKeuangan({
  search = '', status = 'all', ormawaId = 'all', periode = 'all', sort = 'terbaru', page = 1, pageSize = 6,
} = {}) {
  const [proposals, notaMap] = await Promise.all([loadProposalsWithOrmawa(), notaSummaryByProposal()]);
  const q = String(search || '').trim().toLowerCase();

  const rows = [];
  for (const [pid, nota] of notaMap) {
    const p = proposals.find((x) => Number(x.id) === pid);
    if (!p) continue;
    rows.push({
      proposal_id: p.id,
      kode: p.kode,
      nama_kegiatan: p.nama_kegiatan,
      ormawa_id: p.ormawa_id,
      ormawa_singkatan: p.ormawa_singkatan,
      ormawa_nama: p.ormawa_nama,
      periode: p.periode,
      tanggal_unggah: nota.latestUpload,
      total_nota: nota.total,
      jumlah_file: nota.count,
      status: nota.status,
    });
  }

  const filtered = rows
    .filter((r) => status === 'all' || !status || r.status === status)
    .filter((r) => ormawaId === 'all' || !ormawaId || Number(r.ormawa_id) === Number(ormawaId))
    .filter((r) => periode === 'all' || !periode || r.periode === periode)
    .filter((r) => !q || `${r.kode} ${r.nama_kegiatan} ${r.ormawa_singkatan} ${r.ormawa_nama}`.toLowerCase().includes(q));

  filtered.sort((a, b) => {
    const cmp = toTime(b.tanggal_unggah) - toTime(a.tanggal_unggah) || Number(b.proposal_id) - Number(a.proposal_id);
    return sort === 'terlama' ? -cmp : cmp;
  });
  return paginate(filtered, page, pageSize);
}

async function getNotaDetailForStaffKeuangan(proposalId) {
  const proposal = await findProposalWithOrmawa(proposalId);
  if (!proposal) return null;

  const [rab, notaRows] = await Promise.all([db.all('rab_items'), db.all('nota_belanja')]);
  const notas = notaRows
    .filter((n) => Number(n.proposal_id) === Number(proposal.id))
    .sort((a, b) => Number(a.id) - Number(b.id));
  if (notas.length === 0) return null;

  const nota = summarizeNota(notas);
  const totalRabDisetujui = Number(proposal.total_disetujui || 0);
  return {
    proposal,
    rabItems: rab
      .filter((r) => Number(r.proposal_id) === Number(proposal.id))
      .sort((a, b) => Number(a.urutan) - Number(b.urutan) || Number(a.id) - Number(b.id)),
    totalRabDisetujui,
    notas,
    totalNota: nota.total,
    latestUpload: nota.latestUpload,
    // Balance = total nota persis sama dengan total RAB yang disetujui (kurang maupun lebih = tidak sesuai).
    isSesuaiRab: nota.total === totalRabDisetujui,
    selisihNota: nota.total - totalRabDisetujui,
    status: nota.status,
    isEditable: nota.status === 'menunggu',
    catatanStaff: nota.catatan,
  };
}

async function verifyNotaByStaff(proposalId, user, { keputusan, catatan } = {}) {
  const detail = await getNotaDetailForStaffKeuangan(proposalId);
  if (!detail) throw httpError('Nota belanja tidak ditemukan untuk proposal ini.', 404);
  if (!detail.isEditable) throw httpError('Nota belanja proposal ini sudah diverifikasi sebelumnya.');

  const { decision, note } = normalizeDecision(keputusan, catatan);
  const nextStatus = { setuju: 'terverifikasi', revisi: 'revisi', tolak: 'ditolak' }[decision];
  const now = new Date();

  for (const n of detail.notas.filter((x) => x.status === 'menunggu')) {
    await db.update('nota_belanja', n.id, { status: nextStatus, catatan_staff: note || null, verified_at: now });
  }

  const p = detail.proposal;
  const aksi = { setuju: 'Memverifikasi', revisi: 'Meminta revisi', tolak: 'Menolak' }[decision];
  await insertAudit({
    proposalId: p.id,
    user,
    role: 'staff_keuangan',
    aktivitas: `${aksi} nota belanja ${p.kode}`,
    tahap: 'Nota',
    catatan: note,
  });

  const pesan = {
    setuju: `Nota belanja ${p.kode} telah diverifikasi Staff Keuangan.`,
    revisi: `Nota belanja ${p.kode} perlu direvisi: ${note}`,
    tolak: `Nota belanja ${p.kode} ditolak Staff Keuangan: ${note}`,
  }[decision];
  await insertNotification({ roleTarget: 'ormawa', ormawaId: p.ormawa_id, proposalId: p.id, pesan });
  return { status: nextStatus };
}

module.exports = {
  getStaffKeuanganStats,
  listProposalsForStaffKeuangan,
  getStaffKeuanganDashboardQueues,
  getProposalDetailForStaffKeuangan,
  verifyProposalByStaff,
  getNotaStats,
  listNotaForStaffKeuangan,
  getNotaDetailForStaffKeuangan,
  verifyNotaByStaff,
};
