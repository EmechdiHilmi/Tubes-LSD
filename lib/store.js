const { getMode, getPool, readJsonDb, writeJsonDb } = require('./db');

const WD_VISIBLE_STATUSES = [
  'menunggu_validasi',
  'draft_keputusan',
  'disetujui',
  'disetujui_sebagian',
  'ditolak',
];

const WD_EDITABLE_STATUSES = ['menunggu_validasi', 'draft_keputusan'];

const SK_VISIBLE_STATUSES = [
  'menunggu_verifikasi',
  'revisi_staff',
  'ditolak_staff',
  'menunggu_validasi',
  'draft_keputusan',
  'disetujui',
  'disetujui_sebagian',
  'ditolak',
];

const SK_VERIFIED_STATUSES = [
  'menunggu_validasi',
  'draft_keputusan',
  'disetujui',
  'disetujui_sebagian',
  'ditolak',
];

// ==================== SHARED HELPERS ====================

function filterSortPaginateProposals(items, {
  search = '',
  status = 'all',
  ormawaId = 'all',
  periode = 'all',
  sort = 'terbaru',
  page = 1,
  pageSize = 6,
  statusMapper = null,
} = {}) {
  const cleanSearch = String(search || '').trim().toLowerCase();
  const currentPage = Math.max(1, Number(page) || 1);
  const limit = Math.max(1, Number(pageSize) || 6);

  const filtered = items.filter((p) => {
    if (cleanSearch) {
      const haystack = `${p.kode} ${p.nama_kegiatan} ${p.ormawa_singkatan || ''} ${p.ormawa_nama || ''}`.toLowerCase();
      if (!haystack.includes(cleanSearch)) return false;
    }
    if (status && status !== 'all') {
      if (statusMapper) {
        if (!statusMapper(p.status, status)) return false;
      } else if (p.status !== status) {
        return false;
      }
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

async function insertAuditAndNotifsMySql(conn, { audits = [], notifs = [] }) {
  for (const a of audits) {
    await conn.query(
      'INSERT INTO audit_logs (proposal_id, user_id, pengguna_label, role_pengguna, aktivitas, catatan, tahap, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [
        a.proposal_id || null,
        a.user_id || null,
        a.pengguna_label,
        a.role_pengguna,
        a.aktivitas,
        a.catatan || null,
        a.tahap,
        a.created_at instanceof Date ? a.created_at : new Date(a.created_at || Date.now()),
      ]
    );
  }
  for (const n of notifs) {
    await conn.query(
      'INSERT INTO notifications (user_id, role_target, proposal_id, tipe, pesan, is_read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)',
      [
        n.user_id || null,
        n.role_target,
        n.proposal_id || null,
        n.tipe || 'status',
        n.pesan,
        n.created_at instanceof Date ? n.created_at : new Date(n.created_at || Date.now()),
      ]
    );
  }
}

function appendAuditAndNotifsJson(db, { audits = [], notifs = [] }) {
  let nextAuditId = db.auditLogs.reduce((m, a) => Math.max(m, a.id), 0) + 1;
  for (const a of audits) {
    db.auditLogs.push({
      id: nextAuditId++,
      proposal_id: a.proposal_id || null,
      user_id: a.user_id || null,
      pengguna_label: a.pengguna_label,
      role_pengguna: a.role_pengguna,
      aktivitas: a.aktivitas,
      catatan: a.catatan || null,
      tahap: a.tahap,
      created_at: typeof a.created_at === 'string' ? a.created_at : new Date(a.created_at || Date.now()).toISOString(),
    });
  }

  let nextNotifId = db.notifications.reduce((m, n) => Math.max(m, n.id), 0) + 1;
  for (const n of notifs) {
    db.notifications.push({
      id: nextNotifId++,
      user_id: n.user_id || null,
      role_target: n.role_target,
      proposal_id: n.proposal_id || null,
      tipe: n.tipe || 'status',
      pesan: n.pesan,
      is_read: 0,
      created_at: typeof n.created_at === 'string' ? n.created_at : new Date(n.created_at || Date.now()).toISOString(),
    });
  }
}

function summarizeAggregatedNotaStatus(notas) {
  if (!notas || notas.length === 0) return 'belum_ljp';
  if (notas.some((n) => n.status === 'menunggu')) return 'menunggu';
  if (notas.some((n) => n.status === 'revisi')) return 'revisi';
  if (notas.every((n) => n.status === 'ditolak')) return 'ditolak';
  if (notas.some((n) => n.status === 'terverifikasi')) return 'terverifikasi';
  return notas[0].status;
}

// ==================== USERS & ORMAWA ====================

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

async function registerOrmawaUser({ nama, identifier, email, ormawaId, passwordHash }) {
  const cleanNama = String(nama || '').trim();
  const cleanId = String(identifier || '').trim();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const ormIdNum = Number(ormawaId);

  if (!cleanNama || !cleanId || !cleanEmail || !ormIdNum || !passwordHash) {
    const err = new Error('Semua kolom pendaftaran wajib diisi.');
    err.statusCode = 400;
    throw err;
  }

  const initials = cleanNama
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('') || 'OR';

  if (getMode() === 'mysql') {
    const [ormRows] = await getPool().query('SELECT * FROM ormawa WHERE id = ? LIMIT 1', [ormIdNum]);
    if (ormRows.length === 0) {
      const err = new Error('Organisasi / Ormawa tidak valid.');
      err.statusCode = 400;
      throw err;
    }
    const [dupRows] = await getPool().query(
      'SELECT id FROM users WHERE LOWER(email) = ? OR LOWER(identifier) = ? LIMIT 1',
      [cleanEmail, cleanId.toLowerCase()]
    );
    if (dupRows.length > 0) {
      const err = new Error('Email atau NIM sudah terdaftar.');
      err.statusCode = 400;
      throw err;
    }
    const [res] = await getPool().query(
      'INSERT INTO users (nama, email, identifier, password_hash, role, ormawa_id, avatar_initials, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
      [cleanNama, cleanEmail, cleanId, passwordHash, 'ormawa', ormIdNum, initials]
    );
    return await getUserById(res.insertId);
  }

  const db = readJsonDb();
  const orm = db.ormawa.find((o) => o.id === ormIdNum);
  if (!orm) {
    const err = new Error('Organisasi / Ormawa tidak valid.');
    err.statusCode = 400;
    throw err;
  }
  if (db.users.some((u) => u.email.toLowerCase() === cleanEmail || u.identifier.toLowerCase() === cleanId.toLowerCase())) {
    const err = new Error('Email atau NIM sudah terdaftar.');
    err.statusCode = 400;
    throw err;
  }
  const nextId = db.users.reduce((m, u) => Math.max(m, u.id), 0) + 1;
  const newUser = {
    id: nextId,
    nama: cleanNama,
    email: cleanEmail,
    identifier: cleanId,
    password_hash: passwordHash,
    role: 'ormawa',
    ormawa_id: ormIdNum,
    avatar_initials: initials,
    is_active: 1,
  };
  db.users.push(newUser);
  writeJsonDb(db);
  return newUser;
}

// ==================== WAKIL DEKAN ====================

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

async function listVerifiedProposals(filters = {}) {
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

  return filterSortPaginateProposals(items, filters);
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

function normalizeAndValidateItems(existingItems, submittedItems, { isFinalize }) {
  const byId = new Map();
  for (const item of submittedItems || []) {
    byId.set(Number(item.id), item);
  }

  const updated = [];
  for (const dbItem of existingItems) {
    const incoming = byId.get(Number(dbItem.id));
    const keputusan = incoming ? String(incoming.keputusan || 'pending') : 'pending';
    const catatan = incoming ? String(incoming.catatan_wd || '').trim() : '';

    if (!['pending', 'setuju', 'setuju_sebagian', 'tolak'].includes(keputusan)) {
      throw new Error(`Keputusan tidak valid untuk komponen ${dbItem.komponen}.`);
    }

    if (isFinalize && keputusan === 'pending') {
      throw new Error(`Komponen "${dbItem.komponen}" belum memiliki keputusan validasi.`);
    }

    let nominal = 0;
    const diajukan = Number(dbItem.biaya_diajukan);

    if (keputusan === 'setuju') {
      nominal = diajukan;
    } else if (keputusan === 'tolak') {
      nominal = 0;
      if (isFinalize && !catatan) {
        throw new Error(`Catatan wajib diisi saat menolak komponen "${dbItem.komponen}".`);
      }
    } else if (keputusan === 'setuju_sebagian') {
      const rawNominal = Number(String(incoming.nominal_disetujui ?? '').replace(/[^\d]/g, ''));
      if (Number.isNaN(rawNominal) || rawNominal <= 0 || rawNominal >= diajukan) {
        if (isFinalize) {
          throw new Error(
            `Nominal disetujui untuk "${dbItem.komponen}" harus lebih dari Rp. 0 dan kurang dari Rp. ${diajukan.toLocaleString('id-ID')}.`
          );
        }
        nominal = Math.min(Math.max(0, rawNominal || 0), diajukan);
      } else {
        nominal = rawNominal;
      }
      if (isFinalize && !catatan) {
        throw new Error(`Catatan wajib diisi untuk keputusan Setuju Sebagian pada "${dbItem.komponen}".`);
      }
    } else {
      nominal = 0;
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

  const audits = [
    {
      proposal_id: detail.proposal.id,
      user_id: user.id,
      pengguna_label: `${user.nama} (Wakil Dekan)`,
      role_pengguna: 'wakil_dekan',
      aktivitas: `Menyimpan draft keputusan ${detail.proposal.kode}`,
      catatan: `Draft total disetujui sementara Rp. ${totalDisetujui.toLocaleString('id-ID')}.`,
      tahap: 'Validasi',
      created_at: nowIso,
    },
  ];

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
      await insertAuditAndNotifsMySql(conn, { audits });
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

    appendAuditAndNotifsJson(db, { audits });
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

  const audits = [
    {
      proposal_id: detail.proposal.id,
      user_id: user.id,
      pengguna_label: 'Wakil Dekan',
      role_pengguna: 'wakil_dekan',
      aktivitas: auditText,
      catatan: `Status akhir: ${statusText}. Total disetujui Rp. ${totalDisetujui.toLocaleString('id-ID')}.`,
      tahap: 'Validasi',
      created_at: nowIso,
    },
  ];

  const notifs = [
    {
      user_id: detail.proposal.pengaju_id,
      role_target: 'ormawa',
      proposal_id: detail.proposal.id,
      tipe: 'status',
      pesan: notifOrmawa,
      created_at: nowIso,
    },
    {
      user_id: detail.proposal.verified_by || null,
      role_target: 'staff_keuangan',
      proposal_id: detail.proposal.id,
      tipe: 'status',
      pesan: notifStaff,
      created_at: nowIso,
    },
  ];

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
      await insertAuditAndNotifsMySql(conn, { audits, notifs });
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

    appendAuditAndNotifsJson(db, { audits, notifs });
    writeJsonDb(db);
  }

  return {
    status: finalStatus,
    totalDisetujui,
    finalizedAt: nowIso,
  };
}

// ==================== STAFF KEUANGAN ====================

async function getStaffKeuanganStats() {
  if (getMode() === 'mysql') {
    const [propRows] = await getPool().query(
      `SELECT
         SUM(CASE WHEN status = 'menunggu_verifikasi' THEN 1 ELSE 0 END) AS menungguVerifikasi,
         SUM(CASE WHEN status IN ('menunggu_validasi', 'draft_keputusan', 'disetujui', 'disetujui_sebagian', 'ditolak') THEN 1 ELSE 0 END) AS terverifikasi,
         SUM(CASE WHEN status IN ('ditolak_staff', 'ditolak') THEN 1 ELSE 0 END) AS ditolak
       FROM proposals
       WHERE status != 'draft_ormawa'`
    );
    const [notaRows] = await getPool().query(
      `SELECT COUNT(DISTINCT proposal_id) AS notaPerluVerifikasi FROM nota_belanja WHERE status = 'menunggu'`
    );
    const r = propRows[0] || {};
    return {
      menungguVerifikasi: Number(r.menungguVerifikasi || 0),
      notaPerluVerifikasi: Number(notaRows[0]?.notaPerluVerifikasi || 0),
      terverifikasi: Number(r.terverifikasi || 0),
      ditolak: Number(r.ditolak || 0),
    };
  }

  const db = readJsonDb();
  const visible = db.proposals.filter((p) => p.status !== 'draft_ormawa');
  const pendingNotaProposalIds = new Set(
    db.notaBelanja.filter((n) => n.status === 'menunggu').map((n) => Number(n.proposal_id))
  );
  return {
    menungguVerifikasi: visible.filter((p) => p.status === 'menunggu_verifikasi').length,
    notaPerluVerifikasi: pendingNotaProposalIds.size,
    terverifikasi: visible.filter((p) => SK_VERIFIED_STATUSES.includes(p.status)).length,
    ditolak: visible.filter((p) => p.status === 'ditolak_staff' || p.status === 'ditolak').length,
  };
}

async function listProposalsForStaffKeuangan(filters = {}) {
  let items;
  if (getMode() === 'mysql') {
    const [rows] = await getPool().query(
      `SELECT p.*, o.singkatan AS ormawa_singkatan, o.nama AS ormawa_nama
       FROM proposals p
       JOIN ormawa o ON o.id = p.ormawa_id
       WHERE p.status != 'draft_ormawa'`
    );
    items = rows;
  } else {
    const db = readJsonDb();
    items = db.proposals
      .filter((p) => p.status !== 'draft_ormawa')
      .map((p) => {
        const orm = db.ormawa.find((o) => o.id === p.ormawa_id);
        return {
          ...p,
          ormawa_singkatan: orm ? orm.singkatan : '-',
          ormawa_nama: orm ? orm.nama : '-',
        };
      });
  }

  const statusMapper = (propStatus, filterStatus) => {
    if (filterStatus === 'terverifikasi') return SK_VERIFIED_STATUSES.includes(propStatus);
    if (filterStatus === 'ditolak') return propStatus === 'ditolak_staff' || propStatus === 'ditolak';
    return propStatus === filterStatus;
  };

  return filterSortPaginateProposals(items, { ...filters, statusMapper });
}

async function getStaffKeuanganDashboardQueues() {
  const [propRes, notaRes] = await Promise.all([
    listProposalsForStaffKeuangan({ status: 'menunggu_verifikasi', sort: 'terbaru', page: 1, pageSize: 4 }),
    listNotaForStaffKeuangan({ status: 'menunggu', sort: 'terbaru', page: 1, pageSize: 4 }),
  ]);

  const queue = [
    ...propRes.rows.map((p) => ({
      type: 'proposal',
      id: p.id,
      kode: p.kode,
      nama_kegiatan: p.nama_kegiatan,
      ormawa_singkatan: p.ormawa_singkatan,
      nominal: Number(p.total_diajukan || 0),
    })),
    ...notaRes.rows.map((n) => ({
      type: 'nota',
      id: n.proposal_id,
      kode: n.kode,
      nama_kegiatan: n.nama_kegiatan,
      ormawa_singkatan: n.ormawa_singkatan,
      nominal: Number(n.total_nota || 0),
    })),
  ];

  return queue.slice(0, 6);
}

async function getProposalDetailForStaffKeuangan(proposalId) {
  const id = Number(proposalId);
  if (!id) return null;

  if (getMode() === 'mysql') {
    const [propRows] = await getPool().query(
      `SELECT p.*, o.singkatan AS ormawa_singkatan, o.nama AS ormawa_nama
       FROM proposals p
       JOIN ormawa o ON o.id = p.ormawa_id
       WHERE p.id = ? AND p.status != 'draft_ormawa'
       LIMIT 1`,
      [id]
    );
    const proposal = propRows[0];
    if (!proposal) return null;

    const [rabRows] = await getPool().query(
      'SELECT * FROM rab_items WHERE proposal_id = ? ORDER BY urutan ASC, id ASC',
      [id]
    );
    const [auditRows] = await getPool().query(
      'SELECT * FROM audit_logs WHERE proposal_id = ? ORDER BY created_at ASC, id ASC',
      [id]
    );

    return {
      proposal,
      rabItems: rabRows,
      auditLogs: auditRows,
      isEditable: proposal.status === 'menunggu_verifikasi',
    };
  }

  const db = readJsonDb();
  const prop = db.proposals.find((p) => p.id === id && p.status !== 'draft_ormawa');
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
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at) || a.id - b.id);

  return {
    proposal,
    rabItems,
    auditLogs,
    isEditable: proposal.status === 'menunggu_verifikasi',
  };
}

async function verifyProposalByStaff(proposalId, user, { keputusan, catatan }) {
  const detail = await getProposalDetailForStaffKeuangan(proposalId);
  if (!detail) {
    const err = new Error('Proposal tidak ditemukan.');
    err.statusCode = 404;
    throw err;
  }
  if (!detail.isEditable) {
    const err = new Error('Proposal ini sudah diverifikasi dan tidak dapat diverifikasi ulang.');
    err.statusCode = 400;
    throw err;
  }

  const cleanDecision = String(keputusan || '').trim();
  const cleanNote = String(catatan || '').trim();

  if (!['setuju', 'revisi', 'tolak'].includes(cleanDecision)) {
    const err = new Error('Keputusan verifikasi tidak valid.');
    err.statusCode = 400;
    throw err;
  }
  if ((cleanDecision === 'revisi' || cleanDecision === 'tolak') && !cleanNote) {
    const err = new Error('Catatan Staff Keuangan wajib diisi saat meminta revisi atau menolak proposal.');
    err.statusCode = 400;
    throw err;
  }

  let nextStatus = 'menunggu_validasi';
  let aktivitas = `Menyetujui verifikasi proposal ${detail.proposal.kode}`;
  let notifOrmawa = `Proposal ${detail.proposal.kode} lolos verifikasi Staff Keuangan dan diteruskan ke Wakil Dekan.`;

  if (cleanDecision === 'revisi') {
    nextStatus = 'revisi_staff';
    aktivitas = `Meminta revisi proposal ${detail.proposal.kode}`;
    notifOrmawa = `Proposal ${detail.proposal.kode} dikembalikan untuk revisi oleh Staff Keuangan: ${cleanNote}`;
  } else if (cleanDecision === 'tolak') {
    nextStatus = 'ditolak_staff';
    aktivitas = `Menolak proposal ${detail.proposal.kode}`;
    notifOrmawa = `Proposal ${detail.proposal.kode} ditolak oleh Staff Keuangan: ${cleanNote}`;
  }

  const now = new Date();
  const nowIso = now.toISOString();

  const audits = [
    {
      proposal_id: detail.proposal.id,
      user_id: user.id,
      pengguna_label: `${user.nama} (Staff Keuangan)`,
      role_pengguna: 'staff_keuangan',
      aktivitas,
      catatan: cleanNote || 'Dokumen dan kelengkapan administrasi dinyatakan lengkap.',
      tahap: 'Verifikasi',
      created_at: nowIso,
    },
  ];

  const notifs = [
    {
      user_id: detail.proposal.pengaju_id,
      role_target: 'ormawa',
      proposal_id: detail.proposal.id,
      tipe: 'status',
      pesan: notifOrmawa,
      created_at: nowIso,
    },
  ];

  if (cleanDecision === 'setuju') {
    notifs.push({
      user_id: null,
      role_target: 'wakil_dekan',
      proposal_id: detail.proposal.id,
      tipe: 'status',
      pesan: `Proposal ${detail.proposal.kode} dari ${detail.proposal.ormawa_singkatan} telah diverifikasi Staff Keuangan dan menunggu validasi Anda.`,
      created_at: nowIso,
    });
  }

  if (getMode() === 'mysql') {
    const conn = await getPool().getConnection();
    try {
      await conn.beginTransaction();
      await conn.query(
        'UPDATE proposals SET status = ?, catatan_staff = ?, verified_by = ?, verified_at = ? WHERE id = ?',
        [nextStatus, cleanNote || null, user.id, now, detail.proposal.id]
      );
      await insertAuditAndNotifsMySql(conn, { audits, notifs });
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
    prop.status = nextStatus;
    prop.catatan_staff = cleanNote || null;
    prop.verified_by = user.id;
    prop.verified_at = nowIso;
    appendAuditAndNotifsJson(db, { audits, notifs });
    writeJsonDb(db);
  }

  return { status: nextStatus, verifiedAt: nowIso };
}

async function getNotaStats() {
  const all = await listNotaForStaffKeuangan({ page: 1, pageSize: 1000 });
  const rows = all.rows;
  return {
    total: rows.length,
    menunggu: rows.filter((r) => r.status === 'menunggu').length,
    terverifikasi: rows.filter((r) => r.status === 'terverifikasi').length,
    perluRevisi: rows.filter((r) => r.status === 'revisi').length,
  };
}

async function listNotaForStaffKeuangan({
  search = '',
  status = 'all',
  ormawaId = 'all',
  periode = 'all',
  sort = 'terbaru',
  page = 1,
  pageSize = 6,
} = {}) {
  let proposals;
  let notas;

  if (getMode() === 'mysql') {
    const [pRows] = await getPool().query(
      `SELECT p.*, o.singkatan AS ormawa_singkatan, o.nama AS ormawa_nama
       FROM proposals p
       JOIN ormawa o ON o.id = p.ormawa_id`
    );
    const [nRows] = await getPool().query('SELECT * FROM nota_belanja ORDER BY uploaded_at DESC, id DESC');
    proposals = pRows;
    notas = nRows;
  } else {
    const db = readJsonDb();
    proposals = db.proposals.map((p) => {
      const orm = db.ormawa.find((o) => o.id === p.ormawa_id);
      return {
        ...p,
        ormawa_singkatan: orm ? orm.singkatan : '-',
        ormawa_nama: orm ? orm.nama : '-',
      };
    });
    notas = [...db.notaBelanja].sort((a, b) => new Date(b.uploaded_at) - new Date(a.uploaded_at) || b.id - a.id);
  }

  const propById = new Map(proposals.map((p) => [Number(p.id), p]));
  const grouped = new Map();

  for (const n of notas) {
    const pid = Number(n.proposal_id);
    const prop = propById.get(pid);
    if (!prop) continue;
    if (!grouped.has(pid)) {
      grouped.set(pid, {
        proposal_id: pid,
        kode: prop.kode,
        nama_kegiatan: prop.nama_kegiatan,
        ormawa_id: prop.ormawa_id,
        ormawa_singkatan: prop.ormawa_singkatan,
        ormawa_nama: prop.ormawa_nama,
        periode: prop.periode,
        total_disetujui: Number(prop.total_disetujui || 0),
        total_nota: 0,
        jumlah_file: 0,
        tanggal_unggah: n.uploaded_at,
        items: [],
      });
    }
    const g = grouped.get(pid);
    g.total_nota += Number(n.nominal_nota || 0);
    g.jumlah_file += 1;
    if (new Date(n.uploaded_at) > new Date(g.tanggal_unggah)) {
      g.tanggal_unggah = n.uploaded_at;
    }
    g.items.push(n);
  }

  const cleanSearch = String(search || '').trim().toLowerCase();
  const rowsAll = Array.from(grouped.values()).map((g) => ({
    ...g,
    status: summarizeAggregatedNotaStatus(g.items),
  }));

  const filtered = rowsAll.filter((r) => {
    if (cleanSearch) {
      const hay = `${r.kode} ${r.nama_kegiatan} ${r.ormawa_singkatan} ${r.ormawa_nama}`.toLowerCase();
      if (!hay.includes(cleanSearch)) return false;
    }
    if (status && status !== 'all') {
      if (r.status !== status) return false;
    }
    if (ormawaId && ormawaId !== 'all') {
      if (Number(r.ormawa_id) !== Number(ormawaId)) return false;
    }
    if (periode && periode !== 'all') {
      if (r.periode !== periode) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (sort === 'terlama') {
      return new Date(a.tanggal_unggah) - new Date(b.tanggal_unggah);
    }
    return new Date(b.tanggal_unggah) - new Date(a.tanggal_unggah);
  });

  const currentPage = Math.max(1, Number(page) || 1);
  const limit = Math.max(1, Number(pageSize) || 6);
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(currentPage, totalPages);
  const start = (safePage - 1) * limit;

  return {
    rows: filtered.slice(start, start + limit),
    total,
    page: safePage,
    pageSize: limit,
    totalPages,
  };
}

async function getNotaDetailForStaffKeuangan(proposalOrNotaId) {
  const numId = Number(proposalOrNotaId);
  if (!numId) return null;

  let proposal = null;
  let rabItems = [];
  let notas = [];
  let auditLogs = [];

  if (getMode() === 'mysql') {
    const [pRows] = await getPool().query(
      `SELECT p.*, o.singkatan AS ormawa_singkatan, o.nama AS ormawa_nama
       FROM proposals p
       JOIN ormawa o ON o.id = p.ormawa_id
       WHERE p.id = ? LIMIT 1`,
      [numId]
    );
    proposal = pRows[0] || null;
    if (!proposal) {
      const [nLookup] = await getPool().query('SELECT proposal_id FROM nota_belanja WHERE id = ? LIMIT 1', [numId]);
      if (nLookup[0]) {
        const [p2] = await getPool().query(
          `SELECT p.*, o.singkatan AS ormawa_singkatan, o.nama AS ormawa_nama
           FROM proposals p JOIN ormawa o ON o.id = p.ormawa_id WHERE p.id = ? LIMIT 1`,
          [nLookup[0].proposal_id]
        );
        proposal = p2[0] || null;
      }
    }
    if (!proposal) return null;

    const [rRows] = await getPool().query('SELECT * FROM rab_items WHERE proposal_id = ? ORDER BY urutan ASC, id ASC', [proposal.id]);
    const [nRows] = await getPool().query('SELECT * FROM nota_belanja WHERE proposal_id = ? ORDER BY uploaded_at ASC, id ASC', [proposal.id]);
    const [aRows] = await getPool().query('SELECT * FROM audit_logs WHERE proposal_id = ? ORDER BY created_at ASC, id ASC', [proposal.id]);
    rabItems = rRows;
    notas = nRows;
    auditLogs = aRows;
  } else {
    const db = readJsonDb();
    let prop = db.proposals.find((p) => p.id === numId);
    if (!prop) {
      const nMatch = db.notaBelanja.find((n) => n.id === numId);
      if (nMatch) prop = db.proposals.find((p) => p.id === nMatch.proposal_id);
    }
    if (!prop) return null;
    const orm = db.ormawa.find((o) => o.id === prop.ormawa_id);
    proposal = {
      ...prop,
      ormawa_singkatan: orm ? orm.singkatan : '-',
      ormawa_nama: orm ? orm.nama : '-',
    };
    rabItems = db.rabItems.filter((r) => r.proposal_id === proposal.id).sort((a, b) => a.urutan - b.urutan || a.id - b.id);
    notas = db.notaBelanja.filter((n) => n.proposal_id === proposal.id).sort((a, b) => new Date(a.uploaded_at) - new Date(b.uploaded_at));
    auditLogs = db.auditLogs.filter((a) => a.proposal_id === proposal.id).sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  }

  if (notas.length === 0) return null;

  const totalNota = notas.reduce((s, n) => s + Number(n.nominal_nota || 0), 0);
  const totalRabDisetujui = Number(proposal.total_disetujui || 0);
  const status = summarizeAggregatedNotaStatus(notas);
  const latestNote = notas.find((n) => n.catatan_staff)?.catatan_staff || '';
  const latestUpload = notas[notas.length - 1]?.uploaded_at || null;

  return {
    proposal,
    rabItems,
    notas,
    auditLogs,
    totalNota,
    totalRabDisetujui,
    isSesuaiRab: totalNota <= totalRabDisetujui && totalNota > 0,
    status,
    catatanStaff: latestNote,
    latestUpload,
    isEditable: status === 'menunggu',
  };
}

async function verifyNotaByStaff(proposalId, user, { keputusan, catatan }) {
  const detail = await getNotaDetailForStaffKeuangan(proposalId);
  if (!detail) {
    const err = new Error('Nota belanja tidak ditemukan.');
    err.statusCode = 404;
    throw err;
  }
  if (!detail.isEditable) {
    const err = new Error('Nota belanja ini sudah diverifikasi.');
    err.statusCode = 400;
    throw err;
  }

  const cleanDecision = String(keputusan || '').trim();
  const cleanNote = String(catatan || '').trim();

  if (!['setuju', 'revisi', 'tolak'].includes(cleanDecision)) {
    const err = new Error('Keputusan verifikasi nota tidak valid.');
    err.statusCode = 400;
    throw err;
  }
  if ((cleanDecision === 'revisi' || cleanDecision === 'tolak') && !cleanNote) {
    const err = new Error('Catatan wajib diisi saat meminta revisi atau menolak nota.');
    err.statusCode = 400;
    throw err;
  }

  let nextStatus = 'terverifikasi';
  let aktivitas = `Memverifikasi nota belanja ${detail.proposal.kode}`;
  let notifOrmawa = `Nota belanja ${detail.proposal.kode} telah diverifikasi oleh Staff Keuangan.`;

  if (cleanDecision === 'revisi') {
    nextStatus = 'revisi';
    aktivitas = `Meminta revisi nota belanja ${detail.proposal.kode}`;
    notifOrmawa = `Nota belanja ${detail.proposal.kode} perlu direvisi: ${cleanNote}`;
  } else if (cleanDecision === 'tolak') {
    nextStatus = 'ditolak';
    aktivitas = `Menolak nota belanja ${detail.proposal.kode}`;
    notifOrmawa = `Nota belanja ${detail.proposal.kode} ditolak oleh Staff Keuangan: ${cleanNote}`;
  }

  const now = new Date();
  const nowIso = now.toISOString();

  const audits = [
    {
      proposal_id: detail.proposal.id,
      user_id: user.id,
      pengguna_label: `${user.nama} (Staff Keuangan)`,
      role_pengguna: 'staff_keuangan',
      aktivitas,
      catatan: cleanNote || `Total nota Rp. ${detail.totalNota.toLocaleString('id-ID')} dinyatakan sesuai.`,
      tahap: 'Nota',
      created_at: nowIso,
    },
  ];

  const notifs = [
    {
      user_id: detail.proposal.pengaju_id,
      role_target: 'ormawa',
      proposal_id: detail.proposal.id,
      tipe: 'status',
      pesan: notifOrmawa,
      created_at: nowIso,
    },
  ];

  if (cleanDecision === 'setuju') {
    notifs.push({
      user_id: detail.proposal.validated_by || null,
      role_target: 'wakil_dekan',
      proposal_id: detail.proposal.id,
      tipe: 'status',
      pesan: `Nota belanja ${detail.proposal.kode} terverifikasi dan otomatis masuk ke Laporan Serapan Anggaran.`,
      created_at: nowIso,
    });
  }

  if (getMode() === 'mysql') {
    const conn = await getPool().getConnection();
    try {
      await conn.beginTransaction();
      await conn.query(
        "UPDATE nota_belanja SET status = ?, catatan_staff = ?, verified_by = ?, verified_at = ? WHERE proposal_id = ? AND status = 'menunggu'",
        [nextStatus, cleanNote || null, user.id, now, detail.proposal.id]
      );
      await insertAuditAndNotifsMySql(conn, { audits, notifs });
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  } else {
    const db = readJsonDb();
    for (const n of db.notaBelanja) {
      if (n.proposal_id === detail.proposal.id && n.status === 'menunggu') {
        n.status = nextStatus;
        n.catatan_staff = cleanNote || null;
        n.verified_by = user.id;
        n.verified_at = nowIso;
      }
    }
    appendAuditAndNotifsJson(db, { audits, notifs });
    writeJsonDb(db);
  }

  return { status: nextStatus, verifiedAt: nowIso };
}

// ==================== ORMAWA ====================

async function getOrmawaStats(ormawaId) {
  const oid = Number(ormawaId);
  if (getMode() === 'mysql') {
    const [rows] = await getPool().query(
      `SELECT
         SUM(CASE WHEN status = 'draft_ormawa' THEN 1 ELSE 0 END) AS draft,
         SUM(CASE WHEN status IN ('menunggu_verifikasi', 'revisi_staff', 'menunggu_validasi', 'draft_keputusan') THEN 1 ELSE 0 END) AS menungguVerifikasi,
         SUM(CASE WHEN status IN ('disetujui', 'disetujui_sebagian') THEN 1 ELSE 0 END) AS disetujui,
         SUM(CASE WHEN status IN ('ditolak', 'ditolak_staff') THEN 1 ELSE 0 END) AS ditolak
       FROM proposals
       WHERE ormawa_id = ?`,
      [oid]
    );
    const r = rows[0] || {};
    return {
      draft: Number(r.draft || 0),
      menungguVerifikasi: Number(r.menungguVerifikasi || 0),
      disetujui: Number(r.disetujui || 0),
      ditolak: Number(r.ditolak || 0),
    };
  }

  const db = readJsonDb();
  const mine = db.proposals.filter((p) => Number(p.ormawa_id) === oid);
  return {
    draft: mine.filter((p) => p.status === 'draft_ormawa').length,
    menungguVerifikasi: mine.filter((p) =>
      ['menunggu_verifikasi', 'revisi_staff', 'menunggu_validasi', 'draft_keputusan'].includes(p.status)
    ).length,
    disetujui: mine.filter((p) => ['disetujui', 'disetujui_sebagian'].includes(p.status)).length,
    ditolak: mine.filter((p) => ['ditolak', 'ditolak_staff'].includes(p.status)).length,
  };
}

async function listProposalsForOrmawa(ormawaId, filters = {}) {
  const oid = Number(ormawaId);
  let items;

  if (getMode() === 'mysql') {
    const [rows] = await getPool().query(
      `SELECT p.*, o.singkatan AS ormawa_singkatan, o.nama AS ormawa_nama
       FROM proposals p
       JOIN ormawa o ON o.id = p.ormawa_id
       WHERE p.ormawa_id = ?`,
      [oid]
    );
    items = rows;
  } else {
    const db = readJsonDb();
    items = db.proposals
      .filter((p) => Number(p.ormawa_id) === oid)
      .map((p) => {
        const orm = db.ormawa.find((o) => o.id === p.ormawa_id);
        return {
          ...p,
          ormawa_singkatan: orm ? orm.singkatan : '-',
          ormawa_nama: orm ? orm.nama : '-',
        };
      });
  }

  const statusMapper = (propStatus, filterStatus) => {
    if (filterStatus === 'proses') {
      return ['menunggu_verifikasi', 'revisi_staff', 'menunggu_validasi', 'draft_keputusan'].includes(propStatus);
    }
    if (filterStatus === 'disetujui_all') {
      return ['disetujui', 'disetujui_sebagian'].includes(propStatus);
    }
    if (filterStatus === 'ditolak_all') {
      return ['ditolak', 'ditolak_staff'].includes(propStatus);
    }
    return propStatus === filterStatus;
  };

  return filterSortPaginateProposals(items, { ...filters, pageSize: filters.pageSize || 8, statusMapper });
}

async function listOrmawaRecentActivities(ormawaId, limit = 8) {
  const oid = Number(ormawaId);
  if (getMode() === 'mysql') {
    const [rows] = await getPool().query(
      `SELECT a.*
       FROM audit_logs a
       JOIN proposals p ON p.id = a.proposal_id
       WHERE p.ormawa_id = ?
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT ?`,
      [oid, limit]
    );
    return rows;
  }

  const db = readJsonDb();
  const propIds = new Set(db.proposals.filter((p) => Number(p.ormawa_id) === oid).map((p) => p.id));
  return db.auditLogs
    .filter((a) => propIds.has(a.proposal_id))
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at) || b.id - a.id)
    .slice(0, limit);
}

async function getProposalDetailForOrmawa(proposalId, ormawaId) {
  const id = Number(proposalId);
  const oid = Number(ormawaId);
  if (!id) return null;

  let proposal = null;
  let rabItems = [];
  let auditLogs = [];
  let notas = [];

  if (getMode() === 'mysql') {
    const [pRows] = await getPool().query(
      `SELECT p.*, o.singkatan AS ormawa_singkatan, o.nama AS ormawa_nama
       FROM proposals p
       JOIN ormawa o ON o.id = p.ormawa_id
       WHERE p.id = ? AND p.ormawa_id = ?
       LIMIT 1`,
      [id, oid]
    );
    proposal = pRows[0] || null;
    if (!proposal) return null;

    const [rRows] = await getPool().query('SELECT * FROM rab_items WHERE proposal_id = ? ORDER BY urutan ASC, id ASC', [id]);
    const [aRows] = await getPool().query('SELECT * FROM audit_logs WHERE proposal_id = ? ORDER BY created_at ASC, id ASC', [id]);
    const [nRows] = await getPool().query('SELECT * FROM nota_belanja WHERE proposal_id = ? ORDER BY uploaded_at DESC, id DESC', [id]);
    rabItems = rRows;
    auditLogs = aRows;
    notas = nRows;
  } else {
    const db = readJsonDb();
    const prop = db.proposals.find((p) => p.id === id && Number(p.ormawa_id) === oid);
    if (!prop) return null;
    const orm = db.ormawa.find((o) => o.id === prop.ormawa_id);
    proposal = {
      ...prop,
      ormawa_singkatan: orm ? orm.singkatan : '-',
      ormawa_nama: orm ? orm.nama : '-',
    };
    rabItems = db.rabItems
      .filter((r) => r.proposal_id === id)
      .sort((a, b) => a.urutan - b.urutan || a.id - b.id);
    auditLogs = db.auditLogs
      .filter((a) => a.proposal_id === id)
      .sort((a, b) => new Date(a.created_at) - new Date(b.created_at) || a.id - b.id);
    notas = db.notaBelanja
      .filter((n) => n.proposal_id === id)
      .sort((a, b) => new Date(b.uploaded_at) - new Date(a.uploaded_at) || b.id - a.id);
  }

  // Chronological Staff Keuangan activity log (Section 4A) + full chronological logs
  const staffLogs = auditLogs.filter((l) => l.role_pengguna === 'staff_keuangan');
  const canEdit = proposal.status === 'draft_ormawa' || proposal.status === 'revisi_staff';
  const canUploadNota = proposal.status === 'disetujui' || proposal.status === 'disetujui_sebagian';
  const notaStatus = summarizeAggregatedNotaStatus(notas);

  return {
    proposal,
    rabItems,
    auditLogs,
    staffLogs,
    notas,
    notaStatus,
    canEdit,
    canUploadNota,
  };
}

function buildKodeFromNama(namaKegiatan) {
  const words = String(namaKegiatan || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return '[Proposal]';
  const short = words.slice(0, 3).join(' ');
  const trimmed = short.length > 28 ? short.slice(0, 28).trim() : short;
  return `[${trimmed}]`;
}

async function createOrUpdateProposalByOrmawa(user, payload, { proposalId = null, submitAction = 'draft' } = {}) {
  const namaKegiatan = String(payload.nama_kegiatan || '').trim();
  const kodeInput = String(payload.kode || '').trim();
  const deskripsi = String(payload.deskripsi || '').trim();
  const tanggalPelaksanaan = String(payload.tanggal_pelaksanaan || '').trim();
  const periode = String(payload.periode || 'Semester Ganjil 2026').trim();
  const ormawaId = Number(user.ormawa_id || payload.ormawa_id);

  if (!namaKegiatan || !tanggalPelaksanaan || !ormawaId) {
    const err = new Error('Nama kegiatan, tanggal pelaksanaan, dan organisasi wajib diisi.');
    err.statusCode = 400;
    throw err;
  }

  const rawItems = Array.isArray(payload.rabItems) ? payload.rabItems : [];
  const cleanRab = rawItems
    .map((item, idx) => ({
      komponen: String(item.komponen || '').trim(),
      keterangan: String(item.keterangan || '').trim() || '-',
      biaya_diajukan: Math.max(0, Number(String(item.biaya_diajukan ?? '').replace(/[^\d]/g, '')) || 0),
      urutan: idx + 1,
    }))
    .filter((item) => item.komponen.length > 0);

  if (cleanRab.length === 0) {
    const err = new Error('Minimal satu baris komponen RAB wajib diisi.');
    err.statusCode = 400;
    throw err;
  }

  // FR-17: Hitung total RAB secara otomatis di server
  const totalDiajukan = cleanRab.reduce((sum, item) => sum + item.biaya_diajukan, 0);
  if (submitAction === 'submit' && totalDiajukan <= 0) {
    const err = new Error('Total biaya RAB harus lebih dari Rp. 0 sebelum mengajukan proposal.');
    err.statusCode = 400;
    throw err;
  }

  const kode = kodeInput
    ? (kodeInput.startsWith('[') && kodeInput.endsWith(']') ? kodeInput : `[${kodeInput}]`)
    : buildKodeFromNama(namaKegiatan);

  const now = new Date();
  const nowIso = now.toISOString();
  const todayDate = nowIso.slice(0, 10);

  let existing = null;
  if (proposalId) {
    const detail = await getProposalDetailForOrmawa(proposalId, ormawaId);
    if (!detail) {
      const err = new Error('Proposal tidak ditemukan atau bukan milik organisasi Anda.');
      err.statusCode = 404;
      throw err;
    }
    if (!detail.canEdit) {
      const err = new Error('Proposal dengan status saat ini tidak dapat diubah.');
      err.statusCode = 400;
      throw err;
    }
    existing = detail.proposal;
  }

  const dokumenPdf = payload.dokumen_pdf || existing?.dokumen_pdf || '';
  const dokumenNamaAsli = payload.dokumen_nama_asli || existing?.dokumen_nama_asli || '';

  if (submitAction === 'submit' && !dokumenPdf) {
    const err = new Error('Dokumen proposal (PDF) wajib diunggah sebelum mengajukan proposal.');
    err.statusCode = 400;
    throw err;
  }

  const finalDocPath = dokumenPdf || '/uploads/proposals/proposal_lkmm-td.pdf';
  const finalDocName = dokumenNamaAsli || 'draft_belum_unggah.pdf';
  const nextStatus = submitAction === 'submit' ? 'menunggu_verifikasi' : (existing?.status === 'revisi_staff' ? 'revisi_staff' : 'draft_ormawa');
  const isResubmit = existing?.status === 'revisi_staff' && submitAction === 'submit';

  const audits = [];
  const notifs = [];

  if (submitAction === 'submit') {
    audits.push({
      proposal_id: existing ? existing.id : null,
      user_id: user.id,
      pengguna_label: `${user.nama} (Pengurus Ormawa)`,
      role_pengguna: 'ormawa',
      aktivitas: isResubmit
        ? `Mengajukan ulang proposal ${kode}`
        : `Mengajukan proposal ${kode}`,
      catatan: isResubmit
        ? 'Revisi proposal telah dilengkapi dan diajukan ulang ke Staff Keuangan.'
        : 'Proposal anggaran beserta lampiran PDF diajukan untuk verifikasi.',
      tahap: 'Pengajuan',
      created_at: nowIso,
    });
    notifs.push({
      user_id: null,
      role_target: 'staff_keuangan',
      proposal_id: existing ? existing.id : null,
      tipe: 'status',
      pesan: isResubmit
        ? `Proposal revisi ${kode} diajukan ulang oleh Pengurus Ormawa dan menunggu verifikasi.`
        : `Proposal baru ${kode} (${namaKegiatan}) diajukan dan menunggu verifikasi Staff Keuangan.`,
      created_at: nowIso,
    });
  } else if (!existing) {
    audits.push({
      proposal_id: null,
      user_id: user.id,
      pengguna_label: `${user.nama} (Pengurus Ormawa)`,
      role_pengguna: 'ormawa',
      aktivitas: `Menyimpan draft proposal ${kode}`,
      catatan: 'Proposal disimpan sebagai draft awal.',
      tahap: 'Pengajuan',
      created_at: nowIso,
    });
  }

  if (getMode() === 'mysql') {
    const conn = await getPool().getConnection();
    try {
      await conn.beginTransaction();
      let savedId = existing ? existing.id : null;

      if (existing) {
        await conn.query(
          `UPDATE proposals
           SET kode = ?, nama_kegiatan = ?, deskripsi = ?, tanggal_pelaksanaan = ?, tanggal_pengajuan = ?, periode = ?,
               dokumen_pdf = ?, dokumen_nama_asli = ?, total_diajukan = ?, status = ?
           WHERE id = ?`,
          [
            kode, namaKegiatan, deskripsi, tanggalPelaksanaan,
            submitAction === 'submit' ? todayDate : existing.tanggal_pengajuan,
            periode, finalDocPath, finalDocName, totalDiajukan, nextStatus, existing.id,
          ]
        );
        await conn.query('DELETE FROM rab_items WHERE proposal_id = ?', [existing.id]);
      } else {
        const [ins] = await conn.query(
          `INSERT INTO proposals (kode, nama_kegiatan, deskripsi, ormawa_id, pengaju_id, tanggal_pelaksanaan, tanggal_pengajuan, periode, dokumen_pdf, dokumen_nama_asli, total_diajukan, total_disetujui, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
          [kode, namaKegiatan, deskripsi, ormawaId, user.id, tanggalPelaksanaan, todayDate, periode, finalDocPath, finalDocName, totalDiajukan, nextStatus]
        );
        savedId = ins.insertId;
      }

      for (const item of cleanRab) {
        await conn.query(
          'INSERT INTO rab_items (proposal_id, komponen, keterangan, biaya_diajukan, keputusan, nominal_disetujui, catatan_wd, urutan) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [savedId, item.komponen, item.keterangan, item.biaya_diajukan, 'pending', item.biaya_diajukan, '', item.urutan]
        );
      }

      for (const a of audits) a.proposal_id = savedId;
      for (const n of notifs) n.proposal_id = savedId;
      await insertAuditAndNotifsMySql(conn, { audits, notifs });
      await conn.commit();
      return { id: savedId, kode, status: nextStatus, total_diajukan: totalDiajukan };
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  }

  const db = readJsonDb();
  let savedId;
  if (existing) {
    const prop = db.proposals.find((p) => p.id === existing.id);
    prop.kode = kode;
    prop.nama_kegiatan = namaKegiatan;
    prop.deskripsi = deskripsi;
    prop.tanggal_pelaksanaan = tanggalPelaksanaan;
    if (submitAction === 'submit') prop.tanggal_pengajuan = todayDate;
    prop.periode = periode;
    prop.dokumen_pdf = finalDocPath;
    prop.dokumen_nama_asli = finalDocName;
    prop.total_diajukan = totalDiajukan;
    prop.status = nextStatus;
    savedId = prop.id;
    db.rabItems = db.rabItems.filter((r) => r.proposal_id !== savedId);
  } else {
    savedId = db.proposals.reduce((m, p) => Math.max(m, p.id), 0) + 1;
    db.proposals.push({
      id: savedId,
      kode,
      nama_kegiatan: namaKegiatan,
      deskripsi,
      ormawa_id: ormawaId,
      pengaju_id: user.id,
      tanggal_pelaksanaan: tanggalPelaksanaan,
      tanggal_pengajuan: todayDate,
      periode,
      dokumen_pdf: finalDocPath,
      dokumen_nama_asli: finalDocName,
      total_diajukan: totalDiajukan,
      total_disetujui: 0,
      status: nextStatus,
      catatan_staff: null,
      verified_by: null,
      verified_at: null,
      validated_by: null,
      draft_saved_at: null,
      finalized_at: null,
    });
  }

  let nextRabId = db.rabItems.reduce((m, r) => Math.max(m, r.id), 0) + 1;
  for (const item of cleanRab) {
    db.rabItems.push({
      id: nextRabId++,
      proposal_id: savedId,
      komponen: item.komponen,
      keterangan: item.keterangan,
      biaya_diajukan: item.biaya_diajukan,
      keputusan: 'pending',
      nominal_disetujui: item.biaya_diajukan,
      catatan_wd: '',
      urutan: item.urutan,
    });
  }

  for (const a of audits) a.proposal_id = savedId;
  for (const n of notifs) n.proposal_id = savedId;
  appendAuditAndNotifsJson(db, { audits, notifs });
  writeJsonDb(db);
  return { id: savedId, kode, status: nextStatus, total_diajukan: totalDiajukan };
}

async function listApprovedProposalsForOrmawaLaporan(ormawaId) {
  const oid = Number(ormawaId);
  const settings = await getSystemSettings();
  const deadlineDays = Number(settings.nota_deadline_days || 14);

  let proposals;
  let notas;

  if (getMode() === 'mysql') {
    const [pRows] = await getPool().query(
      `SELECT p.*, o.singkatan AS ormawa_singkatan, o.nama AS ormawa_nama
       FROM proposals p
       JOIN ormawa o ON o.id = p.ormawa_id
       WHERE p.ormawa_id = ? AND p.status IN ('disetujui', 'disetujui_sebagian')
       ORDER BY p.tanggal_pelaksanaan DESC`,
      [oid]
    );
    const [nRows] = await getPool().query('SELECT * FROM nota_belanja ORDER BY uploaded_at DESC, id DESC');
    proposals = pRows;
    notas = nRows;
  } else {
    const db = readJsonDb();
    proposals = db.proposals
      .filter((p) => Number(p.ormawa_id) === oid && ['disetujui', 'disetujui_sebagian'].includes(p.status))
      .map((p) => {
        const orm = db.ormawa.find((o) => o.id === p.ormawa_id);
        return {
          ...p,
          ormawa_singkatan: orm ? orm.singkatan : '-',
          ormawa_nama: orm ? orm.nama : '-',
        };
      })
      .sort((a, b) => new Date(b.tanggal_pelaksanaan) - new Date(a.tanggal_pelaksanaan));
    notas = db.notaBelanja;
  }

  return proposals.map((p) => {
    const pNotas = notas.filter((n) => Number(n.proposal_id) === Number(p.id));
    const notaStatus = summarizeAggregatedNotaStatus(pNotas);
    const totalNota = pNotas.reduce((s, n) => s + Number(n.nominal_nota || 0), 0);
    const baseDate = new Date(p.tanggal_pelaksanaan || p.finalized_at || p.tanggal_pengajuan);
    const deadlineDate = new Date(baseDate.getTime() + deadlineDays * 86400000);
    const catatanRevisi = pNotas.find((n) => n.catatan_staff)?.catatan_staff || '';

    return {
      ...p,
      notas: pNotas,
      notaCount: pNotas.length,
      totalNota,
      notaStatus,
      catatanRevisi,
      deadlineDate: deadlineDate.toISOString().slice(0, 10),
    };
  });
}

async function uploadNotaByOrmawa(proposalId, user, notaItems) {
  const detail = await getProposalDetailForOrmawa(proposalId, user.ormawa_id);
  if (!detail) {
    const err = new Error('Proposal tidak ditemukan.');
    err.statusCode = 404;
    throw err;
  }
  if (!detail.canUploadNota) {
    const err = new Error('Nota belanja hanya dapat diunggah untuk proposal yang telah disetujui Wakil Dekan.');
    err.statusCode = 400;
    throw err;
  }
  if (!Array.isArray(notaItems) || notaItems.length === 0) {
    const err = new Error('Minimal satu dokumen nota belanja wajib diunggah.');
    err.statusCode = 400;
    throw err;
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const totalBaru = notaItems.reduce((s, n) => s + Number(n.nominal_nota || 0), 0);

  const audits = [
    {
      proposal_id: detail.proposal.id,
      user_id: user.id,
      pengguna_label: `${user.nama} (Pengurus Ormawa)`,
      role_pengguna: 'ormawa',
      aktivitas: `Mengunggah nota belanja ${detail.proposal.kode}`,
      catatan: `${notaItems.length} file nota diunggah (Total Rp. ${totalBaru.toLocaleString('id-ID')}).`,
      tahap: 'Nota',
      created_at: nowIso,
    },
  ];
  const notifs = [
    {
      user_id: null,
      role_target: 'staff_keuangan',
      proposal_id: detail.proposal.id,
      tipe: 'status',
      pesan: `Nota belanja ${detail.proposal.kode} (${notaItems.length} file) diunggah oleh ${detail.proposal.ormawa_singkatan} dan menunggu verifikasi.`,
      created_at: nowIso,
    },
  ];

  if (getMode() === 'mysql') {
    const conn = await getPool().getConnection();
    try {
      await conn.beginTransaction();
      await conn.query(
        "DELETE FROM nota_belanja WHERE proposal_id = ? AND status IN ('revisi', 'ditolak')",
        [detail.proposal.id]
      );
      for (const n of notaItems) {
        await conn.query(
          'INSERT INTO nota_belanja (proposal_id, komponen, file_pdf, nama_file_asli, nominal_nota, status, catatan_staff, uploaded_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)',
          [
            detail.proposal.id,
            n.komponen || 'Belanja Kegiatan',
            n.file_pdf,
            n.nama_file_asli || null,
            Number(n.nominal_nota || 0),
            'menunggu',
            now,
          ]
        );
      }
      await insertAuditAndNotifsMySql(conn, { audits, notifs });
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  } else {
    const db = readJsonDb();
    db.notaBelanja = db.notaBelanja.filter(
      (n) => !(n.proposal_id === detail.proposal.id && ['revisi', 'ditolak'].includes(n.status))
    );
    let nextId = db.notaBelanja.reduce((m, n) => Math.max(m, n.id), 0) + 1;
    for (const n of notaItems) {
      db.notaBelanja.push({
        id: nextId++,
        proposal_id: detail.proposal.id,
        komponen: n.komponen || 'Belanja Kegiatan',
        file_pdf: n.file_pdf,
        nama_file_asli: n.nama_file_asli || null,
        nominal_nota: Number(n.nominal_nota || 0),
        status: 'menunggu',
        catatan_staff: null,
        verified_by: null,
        uploaded_at: nowIso,
        verified_at: null,
      });
    }
    appendAuditAndNotifsJson(db, { audits, notifs });
    writeJsonDb(db);
  }

  return { count: notaItems.length, totalNominal: totalBaru };
}

// ==================== LAPORAN SERAPAN & AUDIT LOG ====================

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
    // tahapIn = batas tahap yang boleh dilihat role pemanggil (lihat AUDIT_SCOPE di routes/shared/reportAudit.js)
    if (Array.isArray(tahapIn) && !tahapIn.includes(a.tahap)) return false;
    if (cleanSearch) {
      const hay = `${a.pengguna_label} ${a.aktivitas} ${a.catatan || ''} ${a.tahap}`.toLowerCase();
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

// ==================== NOTIFICATIONS ====================

async function listNotificationsForUser(userId, role) {
  if (getMode() === 'mysql') {
    const [rows] = await getPool().query(
      `SELECT * FROM notifications
       WHERE role_target = ? OR user_id = ?
       ORDER BY created_at DESC, id DESC
       LIMIT 20`,
      [role, userId]
    );
    return rows;
  }

  const db = readJsonDb();
  return db.notifications
    .filter((n) => n.role_target === role || n.user_id === userId)
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at) || b.id - a.id)
    .slice(0, 20);
}

async function markNotificationRead(notifId, userId, role) {
  const id = Number(notifId);
  if (!id) return;

  if (getMode() === 'mysql') {
    await getPool().query(
      'UPDATE notifications SET is_read = 1 WHERE id = ? AND (role_target = ? OR user_id = ?)',
      [id, role, userId]
    );
    return;
  }

  const db = readJsonDb();
  const target = db.notifications.find(
    (n) => n.id === id && (n.role_target === role || n.user_id === userId)
  );
  if (target) {
    target.is_read = 1;
    writeJsonDb(db);
  }
}

async function markAllNotificationsRead(userId, role) {
  if (getMode() === 'mysql') {
    await getPool().query(
      'UPDATE notifications SET is_read = 1 WHERE role_target = ? OR user_id = ?',
      [role, userId]
    );
    return;
  }

  const db = readJsonDb();
  for (const n of db.notifications) {
    if (n.role_target === role || n.user_id === userId) {
      n.is_read = 1;
    }
  }
  writeJsonDb(db);
}

// ==================== SISTEM & OTOMASI (FR-17..FR-21) ====================

async function getSystemSettings() {
  const defaults = {
    nota_deadline_days: '14',
    auto_reminder_enabled: 'true',
    last_reminder_run_at: '',
  };

  if (getMode() === 'mysql') {
    const [rows] = await getPool().query('SELECT setting_key, setting_value FROM system_settings');
    const out = { ...defaults };
    for (const r of rows) {
      out[r.setting_key] = r.setting_value;
    }
    return out;
  }

  const db = readJsonDb();
  return { ...defaults, ...(db.systemSettings || {}) };
}

async function updateSystemSettings({ nota_deadline_days, auto_reminder_enabled }, user) {
  const days = Math.min(90, Math.max(1, Number(nota_deadline_days) || 14));
  const enabled = auto_reminder_enabled === true || auto_reminder_enabled === 'true' || auto_reminder_enabled === '1' ? 'true' : 'false';
  const now = new Date();
  const nowIso = now.toISOString();

  const audits = user
    ? [
        {
          proposal_id: null,
          user_id: user.id,
          pengguna_label: `${user.nama} (Sistem)`,
          role_pengguna: 'sistem',
          aktivitas: `Memperbarui konfigurasi batas waktu unggah nota menjadi ${days} hari (Otomatis: ${enabled === 'true' ? 'Aktif' : 'Nonaktif'})`,
          catatan: 'Pengaturan otomasi pengingat batas waktu nota.',
          tahap: 'Sistem',
          created_at: nowIso,
        },
      ]
    : [];

  if (getMode() === 'mysql') {
    const conn = await getPool().getConnection();
    try {
      await conn.beginTransaction();
      await conn.query(
        'INSERT INTO system_settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)',
        ['nota_deadline_days', String(days)]
      );
      await conn.query(
        'INSERT INTO system_settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)',
        ['auto_reminder_enabled', enabled]
      );
      if (audits.length > 0) await insertAuditAndNotifsMySql(conn, { audits });
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  } else {
    const db = readJsonDb();
    db.systemSettings = {
      ...(db.systemSettings || {}),
      nota_deadline_days: String(days),
      auto_reminder_enabled: enabled,
    };
    if (audits.length > 0) appendAuditAndNotifsJson(db, { audits });
    writeJsonDb(db);
  }

  return { nota_deadline_days: String(days), auto_reminder_enabled: enabled };
}

async function listProposalsNeedingNotaReminder() {
  const settings = await getSystemSettings();
  const deadlineDays = Number(settings.nota_deadline_days || 14);
  const now = new Date();

  let proposals;
  let notas;
  let reminders;

  if (getMode() === 'mysql') {
    const [pRows] = await getPool().query(
      `SELECT p.*, o.singkatan AS ormawa_singkatan, o.nama AS ormawa_nama
       FROM proposals p
       JOIN ormawa o ON o.id = p.ormawa_id
       WHERE p.status IN ('disetujui', 'disetujui_sebagian')
       ORDER BY p.tanggal_pelaksanaan ASC`
    );
    const [nRows] = await getPool().query('SELECT * FROM nota_belanja');
    const [notifRows] = await getPool().query(
      "SELECT * FROM notifications WHERE tipe = 'reminder_nota' ORDER BY created_at DESC"
    );
    proposals = pRows;
    notas = nRows;
    reminders = notifRows;
  } else {
    const db = readJsonDb();
    proposals = db.proposals
      .filter((p) => ['disetujui', 'disetujui_sebagian'].includes(p.status))
      .map((p) => {
        const orm = db.ormawa.find((o) => o.id === p.ormawa_id);
        return {
          ...p,
          ormawa_singkatan: orm ? orm.singkatan : '-',
          ormawa_nama: orm ? orm.nama : '-',
        };
      })
      .sort((a, b) => new Date(a.tanggal_pelaksanaan) - new Date(b.tanggal_pelaksanaan));
    notas = db.notaBelanja;
    reminders = db.notifications.filter((n) => n.tipe === 'reminder_nota');
  }

  const list = [];
  for (const p of proposals) {
    const pNotas = notas.filter((n) => Number(n.proposal_id) === Number(p.id));
    const notaStatus = summarizeAggregatedNotaStatus(pNotas);
    if (notaStatus === 'terverifikasi') continue;

    const eventDate = new Date(p.tanggal_pelaksanaan || p.finalized_at || p.tanggal_pengajuan);
    const deadlineDate = new Date(eventDate.getTime() + deadlineDays * 86400000);
    const daysLeft = Math.ceil((deadlineDate.getTime() - now.getTime()) / 86400000);
    const lastReminder = reminders.find((r) => Number(r.proposal_id) === Number(p.id));

    list.push({
      proposal_id: p.id,
      kode: p.kode,
      nama_kegiatan: p.nama_kegiatan,
      ormawa_id: p.ormawa_id,
      ormawa_singkatan: p.ormawa_singkatan,
      pengaju_id: p.pengaju_id,
      tanggal_pelaksanaan: p.tanggal_pelaksanaan,
      deadline_date: deadlineDate.toISOString().slice(0, 10),
      days_left: daysLeft,
      is_overdue: daysLeft < 0,
      nota_status: notaStatus,
      last_reminded_at: lastReminder ? lastReminder.created_at : null,
    });
  }

  return { deadlineDays, items: list };
}

async function runNotaDeadlineReminders({ actorLabel = 'Sistem Otomatis', actorId = null, force = false } = {}) {
  const settings = await getSystemSettings();
  if (!force && settings.auto_reminder_enabled !== 'true') {
    return { sentCount: 0, skipped: true };
  }

  const { items } = await listProposalsNeedingNotaReminder();
  const now = new Date();
  const nowIso = now.toISOString();
  const todayStr = nowIso.slice(0, 10);

  const notifs = [];
  const audits = [];

  for (const item of items) {
    // Only send if overdue or within 3 days of deadline (or forced manually by Sistem)
    if (!force && item.days_left > 3) continue;
    // Idempotent: at most 1 reminder per proposal per day unless forced
    if (!force && item.last_reminded_at && String(item.last_reminded_at).slice(0, 10) === todayStr) {
      continue;
    }

    const statusDesc = item.is_overdue
      ? `telah melewati batas waktu unggah nota (${item.deadline_date})`
      : `mendekati batas waktu unggah nota (${item.deadline_date})`;

    notifs.push({
      user_id: item.pengaju_id,
      role_target: 'ormawa',
      proposal_id: item.proposal_id,
      tipe: 'reminder_nota',
      pesan: `Pengingat Sistem: Proposal ${item.kode} ${statusDesc}. Segera unggah dokumen nota belanja.`,
      created_at: nowIso,
    });

    audits.push({
      proposal_id: item.proposal_id,
      user_id: actorId,
      pengguna_label: actorLabel,
      role_pengguna: 'sistem',
      aktivitas: `Mengirim pengingat batas waktu nota ${item.kode} ke ${item.ormawa_singkatan}`,
      catatan: `Status nota: ${item.nota_status}, batas waktu: ${item.deadline_date}.`,
      tahap: 'Sistem',
      created_at: nowIso,
    });
  }

  if (getMode() === 'mysql') {
    const conn = await getPool().getConnection();
    try {
      await conn.beginTransaction();
      await insertAuditAndNotifsMySql(conn, { audits, notifs });
      await conn.query(
        'INSERT INTO system_settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)',
        ['last_reminder_run_at', nowIso]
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
    appendAuditAndNotifsJson(db, { audits, notifs });
    db.systemSettings = { ...(db.systemSettings || {}), last_reminder_run_at: nowIso };
    writeJsonDb(db);
  }

  return { sentCount: notifs.length, runAt: nowIso };
}

async function getSistemDashboardData() {
  const [settings, reminderInfo, auditRes, laporan] = await Promise.all([
    getSystemSettings(),
    listProposalsNeedingNotaReminder(),
    listAuditLogs({ limit: 6, page: 1 }),
    getLaporanSerapan({ periode: 'all' }),
  ]);

  let totalUsers = 0;
  let totalProposals = 0;
  let totalNotifications = 0;
  let totalAuditLogs = auditRes.total;

  if (getMode() === 'mysql') {
    const [[uRow]] = await getPool().query('SELECT COUNT(*) AS cnt FROM users');
    const [[pRow]] = await getPool().query('SELECT COUNT(*) AS cnt FROM proposals');
    const [[nRow]] = await getPool().query('SELECT COUNT(*) AS cnt FROM notifications');
    totalUsers = Number(uRow.cnt || 0);
    totalProposals = Number(pRow.cnt || 0);
    totalNotifications = Number(nRow.cnt || 0);
  } else {
    const db = readJsonDb();
    totalUsers = db.users.length;
    totalProposals = db.proposals.length;
    totalNotifications = db.notifications.length;
  }

  return {
    stats: {
      totalUsers,
      totalProposals,
      pendingNotaReminders: reminderInfo.items.length,
      overdueNotaCount: reminderInfo.items.filter((i) => i.is_overdue).length,
      totalNotifications,
      totalAuditLogs,
    },
    settings,
    laporanSummary: laporan.summary,
    recentAudit: auditRes.rows,
    reminderPreview: reminderInfo.items.slice(0, 5),
  };
}

async function listAllUsersWithOrmawa() {
  if (getMode() === 'mysql') {
    const [rows] = await getPool().query(
      `SELECT u.id, u.nama, u.email, u.identifier, u.role, u.ormawa_id, u.avatar_initials, u.is_active, u.created_at,
              o.singkatan AS ormawa_singkatan, o.nama AS ormawa_nama
       FROM users u
       LEFT JOIN ormawa o ON o.id = u.ormawa_id
       ORDER BY u.id ASC`
    );
    return rows;
  }

  const db = readJsonDb();
  return db.users.map((u) => {
    const orm = u.ormawa_id ? db.ormawa.find((o) => o.id === u.ormawa_id) : null;
    return {
      ...u,
      ormawa_singkatan: orm ? orm.singkatan : null,
      ormawa_nama: orm ? orm.nama : null,
    };
  });
}

async function createUserBySistem({ nama, email, identifier, role, ormawaId, passwordHash }, adminUser) {
  const cleanNama = String(nama || '').trim();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanId = String(identifier || '').trim();
  const cleanRole = String(role || '').trim();
  const ormId = cleanRole === 'ormawa' ? Number(ormawaId || 0) : null;

  if (!cleanNama || !cleanEmail || !cleanId || !['ormawa', 'staff_keuangan', 'wakil_dekan', 'sistem'].includes(cleanRole)) {
    const err = new Error('Data pengguna tidak lengkap atau role tidak valid.');
    err.statusCode = 400;
    throw err;
  }
  if (cleanRole === 'ormawa' && !ormId) {
    const err = new Error('Ormawa wajib dipilih untuk akun Pengurus Ormawa.');
    err.statusCode = 400;
    throw err;
  }

  const initials = cleanNama
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('') || 'US';

  const nowIso = new Date().toISOString();
  const audits = [
    {
      proposal_id: null,
      user_id: adminUser.id,
      pengguna_label: `${adminUser.nama} (Sistem)`,
      role_pengguna: 'sistem',
      aktivitas: `Menambahkan akun ${cleanNama} (${cleanRole})`,
      catatan: `Identifier: ${cleanId}, Email: ${cleanEmail}.`,
      tahap: 'Sistem',
      created_at: nowIso,
    },
  ];

  if (getMode() === 'mysql') {
    const [dup] = await getPool().query(
      'SELECT id FROM users WHERE LOWER(email) = ? OR LOWER(identifier) = ? LIMIT 1',
      [cleanEmail, cleanId.toLowerCase()]
    );
    if (dup.length > 0) {
      const err = new Error('Email atau NIP/NIM sudah terdaftar.');
      err.statusCode = 400;
      throw err;
    }
    const conn = await getPool().getConnection();
    try {
      await conn.beginTransaction();
      const [res] = await conn.query(
        'INSERT INTO users (nama, email, identifier, password_hash, role, ormawa_id, avatar_initials, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
        [cleanNama, cleanEmail, cleanId, passwordHash, cleanRole, ormId, initials]
      );
      await insertAuditAndNotifsMySql(conn, { audits });
      await conn.commit();
      return res.insertId;
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  }

  const db = readJsonDb();
  if (db.users.some((u) => u.email.toLowerCase() === cleanEmail || u.identifier.toLowerCase() === cleanId.toLowerCase())) {
    const err = new Error('Email atau NIP/NIM sudah terdaftar.');
    err.statusCode = 400;
    throw err;
  }
  const nextId = db.users.reduce((m, u) => Math.max(m, u.id), 0) + 1;
  db.users.push({
    id: nextId,
    nama: cleanNama,
    email: cleanEmail,
    identifier: cleanId,
    password_hash: passwordHash,
    role: cleanRole,
    ormawa_id: ormId,
    avatar_initials: initials,
    is_active: 1,
  });
  appendAuditAndNotifsJson(db, { audits });
  writeJsonDb(db);
  return nextId;
}

async function toggleUserActiveBySistem(targetUserId, adminUser) {
  const id = Number(targetUserId);
  if (id === Number(adminUser.id)) {
    const err = new Error('Tidak dapat menonaktifkan akun Sistem yang sedang digunakan.');
    err.statusCode = 400;
    throw err;
  }

  const target = await getUserById(id);
  if (!target) {
    const err = new Error('Pengguna tidak ditemukan.');
    err.statusCode = 404;
    throw err;
  }

  const nextActive = target.is_active === 0 ? 1 : 0;
  const nowIso = new Date().toISOString();
  const audits = [
    {
      proposal_id: null,
      user_id: adminUser.id,
      pengguna_label: `${adminUser.nama} (Sistem)`,
      role_pengguna: 'sistem',
      aktivitas: `${nextActive ? 'Mengaktifkan' : 'Menonaktifkan'} akun ${target.nama}`,
      catatan: `Role: ${target.role}.`,
      tahap: 'Sistem',
      created_at: nowIso,
    },
  ];

  if (getMode() === 'mysql') {
    const conn = await getPool().getConnection();
    try {
      await conn.beginTransaction();
      await conn.query('UPDATE users SET is_active = ? WHERE id = ?', [nextActive, id]);
      await insertAuditAndNotifsMySql(conn, { audits });
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  } else {
    const db = readJsonDb();
    const u = db.users.find((x) => x.id === id);
    if (u) u.is_active = nextActive;
    appendAuditAndNotifsJson(db, { audits });
    writeJsonDb(db);
  }
  return nextActive;
}

async function createOrmawaBySistem({ singkatan, nama }, adminUser) {
  const cleanShort = String(singkatan || '').trim();
  const cleanName = String(nama || '').trim();
  if (!cleanShort || !cleanName) {
    const err = new Error('Singkatan dan nama lengkap Ormawa wajib diisi.');
    err.statusCode = 400;
    throw err;
  }

  const nowIso = new Date().toISOString();
  const audits = [
    {
      proposal_id: null,
      user_id: adminUser.id,
      pengguna_label: `${adminUser.nama} (Sistem)`,
      role_pengguna: 'sistem',
      aktivitas: `Menambahkan Ormawa ${cleanShort} (${cleanName})`,
      catatan: 'Data master organisasi mahasiswa.',
      tahap: 'Sistem',
      created_at: nowIso,
    },
  ];

  if (getMode() === 'mysql') {
    const conn = await getPool().getConnection();
    try {
      await conn.beginTransaction();
      const [res] = await conn.query('INSERT INTO ormawa (singkatan, nama) VALUES (?, ?)', [cleanShort, cleanName]);
      await insertAuditAndNotifsMySql(conn, { audits });
      await conn.commit();
      return res.insertId;
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  }

  const db = readJsonDb();
  const nextId = db.ormawa.reduce((m, o) => Math.max(m, o.id), 0) + 1;
  db.ormawa.push({ id: nextId, singkatan: cleanShort, nama: cleanName });
  appendAuditAndNotifsJson(db, { audits });
  writeJsonDb(db);
  return nextId;
}

module.exports = {
  WD_VISIBLE_STATUSES,
  WD_EDITABLE_STATUSES,
  SK_VISIBLE_STATUSES,
  SK_VERIFIED_STATUSES,
  getUserByIdentifier,
  getUserById,
  getOrmawaList,
  registerOrmawaUser,
  // Wakil Dekan
  getWakilDekanStats,
  listVerifiedProposals,
  getProposalDetailForWakilDekan,
  saveValidationDraft,
  finalizeValidation,
  // Staff Keuangan
  getStaffKeuanganStats,
  listProposalsForStaffKeuangan,
  getStaffKeuanganDashboardQueues,
  getProposalDetailForStaffKeuangan,
  verifyProposalByStaff,
  getNotaStats,
  listNotaForStaffKeuangan,
  getNotaDetailForStaffKeuangan,
  verifyNotaByStaff,
  // Ormawa
  getOrmawaStats,
  listProposalsForOrmawa,
  listOrmawaRecentActivities,
  getProposalDetailForOrmawa,
  createOrUpdateProposalByOrmawa,
  listApprovedProposalsForOrmawaLaporan,
  uploadNotaByOrmawa,
  // Shared
  getLaporanSerapan,
  listAuditLogs,
  listNotificationsForUser,
  markNotificationRead,
  markAllNotificationsRead,
  // Sistem
  getSystemSettings,
  updateSystemSettings,
  listProposalsNeedingNotaReminder,
  runNotaDeadlineReminders,
  getSistemDashboardData,
  listAllUsersWithOrmawa,
  createUserBySistem,
  toggleUserActiveBySistem,
  createOrmawaBySistem,
};
