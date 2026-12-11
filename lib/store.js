const { getMode, getPool, readJsonDb, writeJsonDb } = require('./db');

const WD_VISIBLE_STATUSES = [
  'menunggu_validasi',
  'draft_keputusan',
  'disetujui',
  'disetujui_sebagian',
  'ditolak',
];

const WD_EDITABLE_STATUSES = ['menunggu_validasi', 'draft_keputusan'];

async function getUserByIdentifier(identifier) {
  const clean = String(identifier || '').trim().toLowerCase();
  if (!clean) return null;

  if (getMode() === 'mysql') {
    const [rows] = await getPool().query(
      'SELECT * FROM users WHERE LOWER(email) = ? OR LOWER(identifier) = ? LIMIT 1',
      [clean, clean]
    );
    return rows[0] || null;
  }

  const db = readJsonDb();
  return (
    db.users.find(
      (u) => u.email.toLowerCase() === clean || u.identifier.toLowerCase() === clean
    ) || null
  );
}

async function getUserById(id) {
  const numId = Number(id);
  if (!numId) return null;

  if (getMode() === 'mysql') {
    const [rows] = await getPool().query('SELECT * FROM users WHERE id = ? LIMIT 1', [numId]);
    return rows[0] || null;
  }

  const db = readJsonDb();
  return db.users.find((u) => u.id === numId) || null;
}

async function getOrmawaList() {
  if (getMode() === 'mysql') {
    const [rows] = await getPool().query('SELECT * FROM ormawa ORDER BY singkatan ASC');
    return rows;
  }
  const db = readJsonDb();
  return [...db.ormawa].sort((a, b) => a.singkatan.localeCompare(b.singkatan));
}

async function getWakilDekanStats() {
  if (getMode() === 'mysql') {
    const [rows] = await getPool().query(
      `SELECT
         SUM(CASE WHEN status = 'menunggu_validasi' THEN 1 ELSE 0 END) AS menungguValidasi,
         SUM(CASE WHEN status = 'draft_keputusan' THEN 1 ELSE 0 END) AS draftKeputusan,
         SUM(CASE WHEN status IN ('disetujui', 'disetujui_sebagian') THEN 1 ELSE 0 END) AS disetujui,
         SUM(CASE WHEN status = 'ditolak' THEN 1 ELSE 0 END) AS ditolak
       FROM proposals
       WHERE status IN (${WD_VISIBLE_STATUSES.map(() => '?').join(',')})`,
      WD_VISIBLE_STATUSES
    );
    const r = rows[0] || {};
    return {
      menungguValidasi: Number(r.menungguValidasi || 0),
      draftKeputusan: Number(r.draftKeputusan || 0),
      disetujui: Number(r.disetujui || 0),
      ditolak: Number(r.ditolak || 0),
    };
  }

  const db = readJsonDb();
  const visible = db.proposals.filter((p) => WD_VISIBLE_STATUSES.includes(p.status));
  return {
    menungguValidasi: visible.filter((p) => p.status === 'menunggu_validasi').length,
    draftKeputusan: visible.filter((p) => p.status === 'draft_keputusan').length,
    disetujui: visible.filter((p) => p.status === 'disetujui' || p.status === 'disetujui_sebagian').length,
    ditolak: visible.filter((p) => p.status === 'ditolak').length,
  };
}

async function listVerifiedProposals({
  search = '',
  status = 'all',
  ormawaId = 'all',
  periode = 'all',
  sort = 'terbaru',
  page = 1,
  pageSize = 6,
} = {}) {
  const cleanSearch = String(search || '').trim().toLowerCase();
  const currentPage = Math.max(1, Number(page) || 1);
  const limit = Math.max(1, Number(pageSize) || 6);

  let items;
  if (getMode() === 'mysql') {
    const [rows] = await getPool().query(
      `SELECT p.*, o.singkatan AS ormawa_singkatan, o.nama AS ormawa_nama
       FROM proposals p
       JOIN ormawa o ON o.id = p.ormawa_id
       WHERE p.status IN (${WD_VISIBLE_STATUSES.map(() => '?').join(',')})`,
      WD_VISIBLE_STATUSES
    );
    items = rows;
  } else {
    const db = readJsonDb();
    items = db.proposals
      .filter((p) => WD_VISIBLE_STATUSES.includes(p.status))
      .map((p) => {
        const orm = db.ormawa.find((o) => o.id === p.ormawa_id);
        return {
          ...p,
          ormawa_singkatan: orm ? orm.singkatan : '-',
          ormawa_nama: orm ? orm.nama : '-',
        };
      });
  }

  let filtered = items.filter((p) => {
    if (cleanSearch) {
      const haystack = `${p.kode} ${p.nama_kegiatan} ${p.ormawa_singkatan} ${p.ormawa_nama}`.toLowerCase();
      if (!haystack.includes(cleanSearch)) return false;
    }
    if (status && status !== 'all') {
      if (p.status !== status) return false;
    }
    if (ormawaId && ormawaId !== 'all') {
      if (Number(p.ormawa_id) !== Number(ormawaId)) return false;
    }
    if (periode && periode !== 'all') {
      if (p.periode !== periode) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (sort === 'terlama') {
      return new Date(a.tanggal_pengajuan) - new Date(b.tanggal_pengajuan) || a.id - b.id;
    }
    if (sort === 'rab_terbesar') {
      return Number(b.total_diajukan) - Number(a.total_diajukan);
    }
    if (sort === 'rab_terkecil') {
      return Number(a.total_diajukan) - Number(b.total_diajukan);
    }
    return new Date(b.tanggal_pengajuan) - new Date(a.tanggal_pengajuan) || b.id - a.id;
  });

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(currentPage, totalPages);
  const start = (safePage - 1) * limit;
  const rows = filtered.slice(start, start + limit);

  return {
    rows,
    total,
    page: safePage,
    pageSize: limit,
    totalPages,
  };
}

async function getProposalDetailForWakilDekan(proposalId) {
  const id = Number(proposalId);
  if (!id) return null;

  if (getMode() === 'mysql') {
    const [propRows] = await getPool().query(
      `SELECT p.*, o.singkatan AS ormawa_singkatan, o.nama AS ormawa_nama
       FROM proposals p
       JOIN ormawa o ON o.id = p.ormawa_id
       WHERE p.id = ? AND p.status IN (${WD_VISIBLE_STATUSES.map(() => '?').join(',')})
       LIMIT 1`,
      [id, ...WD_VISIBLE_STATUSES]
    );
    const proposal = propRows[0];
    if (!proposal) return null;

    const [rabRows] = await getPool().query(
      'SELECT * FROM rab_items WHERE proposal_id = ? ORDER BY urutan ASC, id ASC',
      [id]
    );
    const [auditRows] = await getPool().query(
      'SELECT * FROM audit_logs WHERE proposal_id = ? ORDER BY created_at DESC, id DESC',
      [id]
    );
    const [notaRows] = await getPool().query(
      'SELECT * FROM nota_belanja WHERE proposal_id = ? ORDER BY uploaded_at DESC',
      [id]
    );

    return {
      proposal,
      rabItems: rabRows,
      auditLogs: auditRows,
      notas: notaRows,
      isEditable: WD_EDITABLE_STATUSES.includes(proposal.status),
    };
  }

  const db = readJsonDb();
  const prop = db.proposals.find((p) => p.id === id && WD_VISIBLE_STATUSES.includes(p.status));
  if (!prop) return null;

  const orm = db.ormawa.find((o) => o.id === prop.ormawa_id);
  const proposal = {
    ...prop,
    ormawa_singkatan: orm ? orm.singkatan : '-',
    ormawa_nama: orm ? orm.nama : '-',
  };
  const rabItems = db.rabItems
    .filter((r) => r.proposal_id === id)
    .sort((a, b) => a.urutan - b.urutan || a.id - b.id);
  const auditLogs = db.auditLogs
    .filter((a) => a.proposal_id === id)
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at) || b.id - a.id);
  const notas = db.notaBelanja.filter((n) => n.proposal_id === id);

  return {
    proposal,
    rabItems,
    auditLogs,
    notas,
    isEditable: WD_EDITABLE_STATUSES.includes(proposal.status),
  };
}

// Wakil Dekan hanya dapat MENYETUJUI (sesuai nominal rekomendasi Staff Keuangan) atau MENOLAK tiap komponen.
// Nominal tidak diinput Wakil Dekan: nominal disetujui = nominal rekomendasi Staff Keuangan.
// Jika nominal rekomendasi lebih kecil dari yang diajukan, komponen tercatat sebagai 'setuju_sebagian'.
function staffRecommendedNominal(dbItem) {
  const diajukan = Number(dbItem.biaya_diajukan);
  const rec = dbItem.rekomendasi_keputusan_staff || 'pending';
  if (rec === 'pending') return diajukan;
  const nominal = Number(dbItem.rekomendasi_nominal_staff);
  if (!Number.isFinite(nominal)) return diajukan;
  return Math.min(Math.max(0, nominal), diajukan);
}

function normalizeAndValidateItems(existingItems, submittedItems, { isFinalize }) {
  const byId = new Map();
  for (const item of submittedItems || []) {
    byId.set(Number(item.id), item);
  }

  const updated = [];
  for (const dbItem of existingItems) {
    const incoming = byId.get(Number(dbItem.id));
    const pilihan = incoming ? String(incoming.keputusan || 'pending') : 'pending';
    const catatan = incoming ? String(incoming.catatan_wd || '').trim() : '';

    if (!['pending', 'setuju', 'tolak'].includes(pilihan)) {
      throw new Error(`Keputusan tidak valid untuk komponen ${dbItem.komponen}. Pilih Setujui atau Tolak.`);
    }

    if (isFinalize && pilihan === 'pending') {
      throw new Error(`Komponen "${dbItem.komponen}" belum memiliki keputusan validasi.`);
    }

    const diajukan = Number(dbItem.biaya_diajukan);
    let keputusan = pilihan;
    let nominal = 0;

    if (pilihan === 'setuju') {
      nominal = staffRecommendedNominal(dbItem);
      if (nominal <= 0) {
        throw new Error(`Staff Keuangan tidak merekomendasikan dana untuk komponen "${dbItem.komponen}", sehingga hanya dapat ditolak.`);
      }
      keputusan = nominal >= diajukan ? 'setuju' : 'setuju_sebagian';
      if (isFinalize && keputusan === 'setuju_sebagian' && !catatan) {
        throw new Error(`Catatan wajib diisi untuk persetujuan "${dbItem.komponen}" karena nominal disetujui berbeda dari yang diajukan.`);
      }
    } else if (pilihan === 'tolak') {
      nominal = 0;
      if (isFinalize && !catatan) {
        throw new Error(`Catatan wajib diisi saat menolak komponen "${dbItem.komponen}".`);
      }
    }

    updated.push({
      id: dbItem.id,
      komponen: dbItem.komponen,
      biaya_diajukan: diajukan,
      keputusan,
      nominal_disetujui: nominal,
      catatan_wd: catatan,
    });
  }

  const totalDisetujui = updated.reduce((sum, item) => sum + Number(item.nominal_disetujui || 0), 0);
  return { updated, totalDisetujui };
}

function computeFinalProposalStatus(updatedItems) {
  const allApproved = updatedItems.every((i) => i.keputusan === 'setuju');
  const allRejected = updatedItems.every((i) => i.keputusan === 'tolak');
  if (allApproved) return 'disetujui';
  if (allRejected) return 'ditolak';
  return 'disetujui_sebagian';
}

async function saveValidationDraft(proposalId, user, submittedItems) {
  const detail = await getProposalDetailForWakilDekan(proposalId);
  if (!detail) {
    const err = new Error('Proposal tidak ditemukan atau belum diverifikasi Staff Keuangan.');
    err.statusCode = 404;
    throw err;
  }
  if (!detail.isEditable) {
    const err = new Error('Keputusan proposal ini sudah difinalkan dan tidak dapat diubah.');
    err.statusCode = 400;
    throw err;
  }

  const { updated, totalDisetujui } = normalizeAndValidateItems(detail.rabItems, submittedItems, {
    isFinalize: false,
  });
  const now = new Date();
  const nowIso = now.toISOString();

  if (getMode() === 'mysql') {
    const conn = await getPool().getConnection();
    try {
      await conn.beginTransaction();
      for (const item of updated) {
        await conn.query(
          'UPDATE rab_items SET keputusan = ?, nominal_disetujui = ?, catatan_wd = ? WHERE id = ? AND proposal_id = ?',
          [item.keputusan, item.nominal_disetujui, item.catatan_wd, item.id, detail.proposal.id]
        );
      }
      await conn.query(
        'UPDATE proposals SET status = ?, total_disetujui = ?, validated_by = ?, draft_saved_at = ? WHERE id = ?',
        ['draft_keputusan', totalDisetujui, user.id, now, detail.proposal.id]
      );
      await conn.query(
        'INSERT INTO audit_logs (proposal_id, user_id, pengguna_label, role_pengguna, aktivitas, tahap, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [
          detail.proposal.id,
          user.id,
          'Wakil Dekan',
          'wakil_dekan',
          `Menyimpan draft keputusan ${detail.proposal.kode}`,
          'Validasi',
          now,
        ]
      );
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  } else {
    const db = readJsonDb();
    const prop = db.proposals.find((p) => p.id === detail.proposal.id);
    prop.status = 'draft_keputusan';
    prop.total_disetujui = totalDisetujui;
    prop.validated_by = user.id;
    prop.draft_saved_at = nowIso;

    for (const item of updated) {
      const target = db.rabItems.find((r) => r.id === item.id && r.proposal_id === detail.proposal.id);
      if (target) {
        target.keputusan = item.keputusan;
        target.nominal_disetujui = item.nominal_disetujui;
        target.catatan_wd = item.catatan_wd;
      }
    }

    const nextAuditId = db.auditLogs.reduce((m, a) => Math.max(m, a.id), 0) + 1;
    db.auditLogs.push({
      id: nextAuditId,
      proposal_id: detail.proposal.id,
      user_id: user.id,
      pengguna_label: 'Wakil Dekan',
      role_pengguna: 'wakil_dekan',
      aktivitas: `Menyimpan draft keputusan ${detail.proposal.kode}`,
      tahap: 'Validasi',
      created_at: nowIso,
    });
    writeJsonDb(db);
  }

  return {
    status: 'draft_keputusan',
    totalDisetujui,
    draftSavedAt: nowIso,
  };
}

async function finalizeValidation(proposalId, user, submittedItems) {
  const detail = await getProposalDetailForWakilDekan(proposalId);
  if (!detail) {
    const err = new Error('Proposal tidak ditemukan atau belum diverifikasi Staff Keuangan.');
    err.statusCode = 404;
    throw err;
  }
  if (!detail.isEditable) {
    const err = new Error('Keputusan proposal ini sudah difinalkan dan tidak dapat diubah.');
    err.statusCode = 400;
    throw err;
  }

  const { updated, totalDisetujui } = normalizeAndValidateItems(detail.rabItems, submittedItems, {
    isFinalize: true,
  });
  const finalStatus = computeFinalProposalStatus(updated);
  const now = new Date();
  const nowIso = now.toISOString();

  let auditText = `Menyetujui proposal ${detail.proposal.kode}`;
  let statusText = 'disetujui';
  if (finalStatus === 'disetujui_sebagian') {
    auditText = `Menyetujui sebagian proposal ${detail.proposal.kode}`;
    statusText = 'disetujui sebagian';
  } else if (finalStatus === 'ditolak') {
    auditText = `Menolak proposal ${detail.proposal.kode}`;
    statusText = 'ditolak';
  }

  const notifOrmawa = `Proposal ${detail.proposal.kode} telah ${statusText} oleh Wakil Dekan (Total disetujui: Rp. ${totalDisetujui.toLocaleString('id-ID')}).`;
  const notifStaff = `Validasi RAB ${detail.proposal.kode} selesai dengan status ${statusText}.`;

  if (getMode() === 'mysql') {
    const conn = await getPool().getConnection();
    try {
      await conn.beginTransaction();
      for (const item of updated) {
        await conn.query(
          'UPDATE rab_items SET keputusan = ?, nominal_disetujui = ?, catatan_wd = ? WHERE id = ? AND proposal_id = ?',
          [item.keputusan, item.nominal_disetujui, item.catatan_wd, item.id, detail.proposal.id]
        );
      }
      await conn.query(
        'UPDATE proposals SET status = ?, total_disetujui = ?, validated_by = ?, finalized_at = ? WHERE id = ?',
        [finalStatus, totalDisetujui, user.id, now, detail.proposal.id]
      );
      await conn.query(
        'INSERT INTO audit_logs (proposal_id, user_id, pengguna_label, role_pengguna, aktivitas, tahap, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [detail.proposal.id, user.id, 'Wakil Dekan', 'wakil_dekan', auditText, 'Validasi', now]
      );
      await conn.query(
        'INSERT INTO notifications (user_id, role_target, ormawa_id, proposal_id, pesan, is_read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)',
        [null, 'ormawa', detail.proposal.ormawa_id, detail.proposal.id, notifOrmawa, now]
      );
      await conn.query(
        'INSERT INTO notifications (user_id, role_target, ormawa_id, proposal_id, pesan, is_read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)',
        [detail.proposal.verified_by || null, 'staff_keuangan', null, detail.proposal.id, notifStaff, now]
      );
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  } else {
    const db = readJsonDb();
    const prop = db.proposals.find((p) => p.id === detail.proposal.id);
    prop.status = finalStatus;
    prop.total_disetujui = totalDisetujui;
    prop.validated_by = user.id;
    prop.finalized_at = nowIso;

    for (const item of updated) {
      const target = db.rabItems.find((r) => r.id === item.id && r.proposal_id === detail.proposal.id);
      if (target) {
        target.keputusan = item.keputusan;
        target.nominal_disetujui = item.nominal_disetujui;
        target.catatan_wd = item.catatan_wd;
      }
    }

    const nextAuditId = db.auditLogs.reduce((m, a) => Math.max(m, a.id), 0) + 1;
    db.auditLogs.push({
      id: nextAuditId,
      proposal_id: detail.proposal.id,
      user_id: user.id,
      pengguna_label: 'Wakil Dekan',
      role_pengguna: 'wakil_dekan',
      aktivitas: auditText,
      tahap: 'Validasi',
      created_at: nowIso,
    });

    const nextNotifId = db.notifications.reduce((m, n) => Math.max(m, n.id), 0) + 1;
    db.notifications.push(
      {
        id: nextNotifId,
        user_id: null,
        role_target: 'ormawa',
        ormawa_id: detail.proposal.ormawa_id,
        proposal_id: detail.proposal.id,
        pesan: notifOrmawa,
        is_read: 0,
        created_at: nowIso,
      },
      {
        id: nextNotifId + 1,
        user_id: detail.proposal.verified_by || null,
        role_target: 'staff_keuangan',
        ormawa_id: null,
        proposal_id: detail.proposal.id,
        pesan: notifStaff,
        is_read: 0,
        created_at: nowIso,
      }
    );
    writeJsonDb(db);
  }

  return {
    status: finalStatus,
    totalDisetujui,
    finalizedAt: nowIso,
  };
}

async function getLaporanSerapan({ periode = 'Semester Ganjil 2026' } = {}) {
  const selectedPeriode = periode || 'all';

  let ormawaRows;
  let proposalRows;
  let notaRows;

  if (getMode() === 'mysql') {
    const [o] = await getPool().query('SELECT * FROM ormawa ORDER BY id ASC');
    const [p] = await getPool().query(
      `SELECT p.*, o.singkatan AS ormawa_singkatan, o.nama AS ormawa_nama
       FROM proposals p
       JOIN ormawa o ON o.id = p.ormawa_id
       WHERE p.status IN (${WD_VISIBLE_STATUSES.map(() => '?').join(',')})`,
      WD_VISIBLE_STATUSES
    );
    const [n] = await getPool().query("SELECT * FROM nota_belanja WHERE status = 'terverifikasi'");
    ormawaRows = o;
    proposalRows = p;
    notaRows = n;
  } else {
    const db = readJsonDb();
    ormawaRows = db.ormawa;
    proposalRows = db.proposals
      .filter((p) => WD_VISIBLE_STATUSES.includes(p.status))
      .map((p) => {
        const orm = db.ormawa.find((o) => o.id === p.ormawa_id);
        return {
          ...p,
          ormawa_singkatan: orm ? orm.singkatan : '-',
          ormawa_nama: orm ? orm.nama : '-',
        };
      });
    notaRows = db.notaBelanja.filter((n) => n.status === 'terverifikasi');
  }

  const notaMap = new Map();
  for (const n of notaRows) {
    notaMap.set(Number(n.proposal_id), (notaMap.get(Number(n.proposal_id)) || 0) + Number(n.nominal_nota || 0));
  }

  const filteredProposals = proposalRows.filter((p) =>
    selectedPeriode === 'all' ? true : p.periode === selectedPeriode
  );

  const byOrmawaMap = new Map();
  for (const o of ormawaRows) {
    byOrmawaMap.set(o.id, {
      ormawaId: o.id,
      singkatan: o.singkatan,
      nama: o.nama,
      jumlahProposal: 0,
      totalDiajukan: 0,
      totalDisetujui: 0,
      totalRealisasi: 0,
      persenSerapan: 0,
    });
  }

  let totalDiajukan = 0;
  let totalDisetujui = 0;
  let totalRealisasiNota = 0;
  let proposalDisetujuiCount = 0;

  for (const p of filteredProposals) {
    const diajukan = Number(p.total_diajukan || 0);
    const isFinalApproved = p.status === 'disetujui' || p.status === 'disetujui_sebagian';
    const disetujui = isFinalApproved ? Number(p.total_disetujui || 0) : 0;
    const realisasi = isFinalApproved ? (notaMap.get(Number(p.id)) || 0) : 0;

    totalDiajukan += diajukan;
    totalDisetujui += disetujui;
    totalRealisasiNota += realisasi;
    if (isFinalApproved) proposalDisetujuiCount += 1;

    const bucket = byOrmawaMap.get(p.ormawa_id);
    if (bucket) {
      bucket.jumlahProposal += 1;
      bucket.totalDiajukan += diajukan;
      bucket.totalDisetujui += disetujui;
      bucket.totalRealisasi += realisasi;
    }
  }

  const byOrmawa = Array.from(byOrmawaMap.values()).map((row) => ({
    ...row,
    persenSerapan: row.totalDisetujui > 0 ? Math.round((row.totalRealisasi / row.totalDisetujui) * 100) : 0,
  }));

  const riwayat = filteredProposals
    .filter((p) => ['disetujui', 'disetujui_sebagian', 'ditolak'].includes(p.status))
    .map((p) => ({
      id: p.id,
      kode: p.kode,
      nama_kegiatan: p.nama_kegiatan,
      ormawa_singkatan: p.ormawa_singkatan,
      status: p.status,
      tanggal: p.finalized_at || p.tanggal_pengajuan,
      total_diajukan: Number(p.total_diajukan || 0),
      total_disetujui: p.status === 'ditolak' ? 0 : Number(p.total_disetujui || 0),
      realisasi_nota: p.status === 'ditolak' ? 0 : (notaMap.get(Number(p.id)) || 0),
    }))
    .sort((a, b) => new Date(b.tanggal) - new Date(a.tanggal));

  const persenSerapan = totalDisetujui > 0 ? Math.round((totalRealisasiNota / totalDisetujui) * 100) : 0;

  return {
    periode: selectedPeriode,
    periodeLabel: selectedPeriode === 'all' ? 'Semua Periode' : selectedPeriode,
    summary: {
      totalDiajukan,
      totalDisetujui,
      totalRealisasiNota,
      persenSerapan,
      proposalDisetujuiCount,
      totalProposalCount: filteredProposals.length,
    },
    byOrmawa,
    riwayat,
  };
}

async function listAuditLogs({
  search = '',
  role = 'all',
  tahap = 'all',
  periode = 'all',
  tahapIn = null,
  limit = 10,
  page = 1,
  includePasswordAudit = false,
} = {}) {
  const cleanSearch = String(search || '').trim().toLowerCase();
  const pageSize = Math.max(1, Number(limit) || 10);
  const currentPage = Math.max(1, Number(page) || 1);

  let logs;
  if (getMode() === 'mysql') {
    const [rows] = await getPool().query(
      `SELECT a.*, p.periode AS proposal_periode
       FROM audit_logs a
       LEFT JOIN proposals p ON p.id = a.proposal_id
       ORDER BY a.created_at DESC, a.id DESC`
    );
    logs = rows;
  } else {
    const db = readJsonDb();
    logs = db.auditLogs
      .map((a) => {
        const prop = a.proposal_id ? db.proposals.find((p) => p.id === a.proposal_id) : null;
        return {
          ...a,
          proposal_periode: prop ? prop.periode : null,
        };
      })
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at) || b.id - a.id);
  }

  const filtered = logs.filter((a) => {
    const isPasswordAudit = String(a.aktivitas || '').startsWith('PASSWORD_AUDIT:');
    if (isPasswordAudit && !includePasswordAudit) return false;
    if (Array.isArray(tahapIn) && !tahapIn.includes(a.tahap)) return false;
    if (cleanSearch) {
      const hay = `${a.pengguna_label} ${a.aktivitas} ${a.tahap}`.toLowerCase();
      if (!hay.includes(cleanSearch)) return false;
    }
    if (role && role !== 'all') {
      if (a.role_pengguna !== role) return false;
    }
    if (tahap && tahap !== 'all') {
      if (a.tahap !== tahap) return false;
    }
    if (periode && periode !== 'all') {
      if (a.proposal_periode && a.proposal_periode !== periode) return false;
    }
    return true;
  });

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const start = (safePage - 1) * pageSize;

  return {
    rows: filtered.slice(start, start + pageSize),
    total,
    page: safePage,
    pageSize,
    totalPages,
  };
}

// Aturan keterlihatan notifikasi:
//  - Notifikasi untuk satu pengguna (user_id terisi)  -> hanya pengguna itu.
//  - Notifikasi untuk satu ormawa (ormawa_id terisi)  -> hanya pengurus ormawa tersebut.
//  - Notifikasi role biasa (keduanya kosong)          -> semua pengguna pada role_target.
// Sebelumnya notifikasi role 'ormawa' terlihat oleh SEMUA ormawa.
function canSeeNotification(n, userId, role, ormawaId) {
  if (n.user_id != null) return Number(n.user_id) === Number(userId);
  if (n.role_target !== role) return false;
  return n.ormawa_id == null || Number(n.ormawa_id) === Number(ormawaId);
}

const NOTIF_VISIBLE_SQL =
  '(user_id = ? OR (user_id IS NULL AND role_target = ? AND (ormawa_id IS NULL OR ormawa_id = ?)))';

async function listNotificationsForUser(userId, role, ormawaId = null) {
  if (getMode() === 'mysql') {
    const [rows] = await getPool().query(
      `SELECT * FROM notifications
       WHERE ${NOTIF_VISIBLE_SQL}
       ORDER BY created_at DESC, id DESC
       LIMIT 20`,
      [userId, role, ormawaId]
    );
    return rows;
  }

  const db = readJsonDb();
  return db.notifications
    .filter((n) => canSeeNotification(n, userId, role, ormawaId))
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at) || b.id - a.id)
    .slice(0, 20);
}

async function markNotificationRead(notifId, userId, role, ormawaId = null) {
  const id = Number(notifId);
  if (!id) return;

  if (getMode() === 'mysql') {
    await getPool().query(
      `UPDATE notifications SET is_read = 1 WHERE id = ? AND ${NOTIF_VISIBLE_SQL}`,
      [id, userId, role, ormawaId]
    );
    return;
  }

  const db = readJsonDb();
  const target = db.notifications.find((n) => n.id === id && canSeeNotification(n, userId, role, ormawaId));
  if (target) {
    target.is_read = 1;
    writeJsonDb(db);
  }
}

async function markAllNotificationsRead(userId, role, ormawaId = null) {
  if (getMode() === 'mysql') {
    await getPool().query(
      `UPDATE notifications SET is_read = 1 WHERE ${NOTIF_VISIBLE_SQL}`,
      [userId, role, ormawaId]
    );
    return;
  }

  const db = readJsonDb();
  for (const n of db.notifications) {
    if (canSeeNotification(n, userId, role, ormawaId)) n.is_read = 1;
  }
  writeJsonDb(db);
}

module.exports = {
  WD_VISIBLE_STATUSES,
  WD_EDITABLE_STATUSES,
  getUserByIdentifier,
  getUserById,
  getOrmawaList,
  getWakilDekanStats,
  listVerifiedProposals,
  getProposalDetailForWakilDekan,
  saveValidationDraft,
  finalizeValidation,
  getLaporanSerapan,
  listAuditLogs,
  listNotificationsForUser,
  markNotificationRead,
  markAllNotificationsRead,
};

// Gabungkan fungsi store untuk role Ormawa, Staff Keuangan, dan Sistem.
Object.assign(
  module.exports,
  require('./storeOrmawa'),
  require('./storeStaff'),
  require('./storeAdmin')
);
