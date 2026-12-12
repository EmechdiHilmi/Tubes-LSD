const express = require('express');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { requireAuth, requireRole } = require('../lib/authMiddleware');
const { mountNotificationRoutes } = require('./shared/notifications');
const { UPLOAD_PROPOSAL_DIR, UPLOAD_NOTA_DIR } = require('../lib/db');
const {
  getOrmawaList,
  getOrmawaStats,
  listProposalsForOrmawa,
  listOrmawaRecentActivities,
  getProposalDetailForOrmawa,
  createOrUpdateProposalByOrmawa,
  listApprovedProposalsForOrmawaLaporan,
  uploadNotaByOrmawa,
} = require('../lib/store');
const format = require('../lib/format');

const router = express.Router();

fs.mkdirSync(UPLOAD_PROPOSAL_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_NOTA_DIR, { recursive: true });

const proposalStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_PROPOSAL_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '.pdf').toLowerCase() || '.pdf';
    const base = path.basename(file.originalname || 'proposal', ext).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
    cb(null, `${Date.now()}_${base}${ext}`);
  },
});

const uploadProposalPdf = multer({
  storage: proposalStorage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok = file.mimetype === 'application/pdf' || /\.pdf$/i.test(file.originalname || '');
    if (!ok) return cb(new Error('Dokumen proposal harus berformat PDF.'));
    cb(null, true);
  },
});

const notaStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_NOTA_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '.pdf').toLowerCase() || '.pdf';
    const base = path.basename(file.originalname || 'nota', ext).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
    cb(null, `${Date.now()}_${base}${ext}`);
  },
});

const uploadNotaFiles = multer({
  storage: notaStorage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok =
      file.mimetype === 'application/pdf' ||
      /^image\/(jpeg|jpg|png|webp)$/i.test(file.mimetype || '') ||
      /\.(pdf|jpe?g|png|webp)$/i.test(file.originalname || '');
    if (!ok) return cb(new Error('File nota harus berformat PDF, JPG, atau PNG.'));
    cb(null, true);
  },
});

router.use(requireAuth, requireRole('ormawa'));

const wantsJson = (req) => Boolean(req.headers.accept?.includes('application/json') || req.is('application/json'));

function removeUploadedFiles(files) {
  for (const f of files || []) {
    if (f && f.path) fs.unlink(f.path, () => {});
  }
}

// Render form proposal. Organisasi SELALU milik akun yang login (dropdown dikunci).
async function renderProposalForm(req, res, { statusCode = 200, mode, proposal, rabItems, errorMessage = null }) {
  const ormawaList = await getOrmawaList();
  const myOrmawa = ormawaList.find((o) => Number(o.id) === Number(req.session.user.ormawa_id)) || null;
  const isEdit = mode === 'edit';
  const items = rabItems && rabItems.length > 0 ? rabItems : [{ komponen: '', biaya_diajukan: '', keterangan: '' }];
  return res.status(statusCode).render('ormawa/buat-proposal', {
    pageTitle: isEdit
      ? (proposal.status === 'revisi_staff' ? 'Revisi Proposal Anggaran' : 'Lanjutkan Draft Proposal')
      : 'Buat Proposal Anggaran',
    activeNav: isEdit ? 'proposals' : 'buat',
    mode,
    myOrmawa,
    proposal,
    rabItems: items,
    errorMessage,
  });
}

function proposalFromBody(body, base = {}) {
  return {
    ...base,
    nama_kegiatan: body.nama_kegiatan || '',
    kode: body.kode || '',
    deskripsi: body.deskripsi || '',
    tanggal_pelaksanaan: body.tanggal_pelaksanaan || '',
    periode: body.periode || base.periode || 'Semester Ganjil 2026',
    dokumen_pdf: body.hapus_dokumen_pdf === '1' ? '' : (base.dokumen_pdf || ''),
    dokumen_nama_asli: body.hapus_dokumen_pdf === '1' ? '' : (base.dokumen_nama_asli || ''),
    hapus_dokumen_pdf: body.hapus_dokumen_pdf === '1',
  };
}


router.use((req, res, next) => {
  res.locals.fmt = format;
  res.locals.basePath = '/ormawa';
  next();
});

function parseRabItemsFromBody(body) {
  if (Array.isArray(body.rabItems)) return body.rabItems;
  if (typeof body.rabItemsJson === 'string' && body.rabItemsJson.trim()) {
    return JSON.parse(body.rabItemsJson);
  }
  const komponenArr = Array.isArray(body.komponen) ? body.komponen : (body.komponen ? [body.komponen] : []);
  const biayaArr = Array.isArray(body.biaya) ? body.biaya : (body.biaya ? [body.biaya] : []);
  const ketArr = Array.isArray(body.keterangan) ? body.keterangan : (body.keterangan ? [body.keterangan] : []);
  return komponenArr.map((k, idx) => ({
    komponen: k,
    biaya_diajukan: biayaArr[idx] || 0,
    keterangan: ketArr[idx] || '-',
  }));
}

router.get('/dashboard', async (req, res, next) => {
  try {
    const ormawaId = req.session.user.ormawa_id;
    const [stats, recentActivities] = await Promise.all([
      getOrmawaStats(ormawaId),
      listOrmawaRecentActivities(ormawaId, 6),
    ]);

    res.render('ormawa/dashboard', {
      pageTitle: 'Dashboard',
      activeNav: 'dashboard',
      stats,
      recentActivities,
      pwSaved: req.query.pwSaved === '1',
      pwError: req.query.pwError ? String(req.query.pwError).slice(0, 200) : null,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/proposals', async (req, res, next) => {
  try {
    const ormawaId = req.session.user.ormawa_id;
    const { search = '', status = 'all', page = 1 } = req.query;

    // Halaman 1 = proposal yang masih diproses, Halaman 2 = riwayat (sudah disetujui / ditolak).
    // Filter status dari Dashboard otomatis membuka halaman yang sesuai.
    const FINAL_FILTERS = ['disetujui', 'disetujui_sebagian', 'disetujui_all', 'ditolak_staff', 'ditolak', 'ditolak_all'];
    let halaman = String(req.query.halaman || '');
    if (halaman !== '1' && halaman !== '2') {
      halaman = status !== 'all' ? (FINAL_FILTERS.includes(status) ? '2' : '1') : '';
    }

    let result = null;
    if (halaman) {
      result = await listProposalsForOrmawa(ormawaId, {
        search, status, sort: 'terbaru', page, pageSize: 8,
        bagian: halaman === '2' ? 'riwayat' : 'proses',
      });
    } else {
      // Tanpa pilihan: buka Halaman 1; bila tidak ada proposal yang diproses, pindah ke Halaman 2.
      result = await listProposalsForOrmawa(ormawaId, { search, status, sort: 'terbaru', page, pageSize: 8, bagian: 'proses' });
      halaman = '1';
      if (result.counts.proses === 0 && result.counts.riwayat > 0) {
        halaman = '2';
        result = await listProposalsForOrmawa(ormawaId, { search, status, sort: 'terbaru', page, pageSize: 8, bagian: 'riwayat' });
      }
    }

    res.render('ormawa/proposals', {
      pageTitle: 'Proposal Saya',
      activeNav: 'proposals',
      result,
      filters: { search, status },
      halaman,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/proposals/buat', async (req, res, next) => {
  try {
    await renderProposalForm(req, res, {
      mode: 'create',
      proposal: {
        nama_kegiatan: '',
        kode: '',
        tanggal_pelaksanaan: '',
        periode: 'Semester Ganjil 2026',
        deskripsi: '',
        status: 'draft_ormawa',
        dokumen_pdf: '',
        dokumen_nama_asli: '',
      },
      rabItems: [],
    });
  } catch (err) {
    next(err);
  }
});

function handleProposalSubmit(mode) {
  return (req, res, next) => {
    uploadProposalPdf.single('dokumen_pdf')(req, res, async (uploadErr) => {
      const proposalId = mode === 'edit' ? req.params.id : null;
      let existing = null;
      try {
        if (mode === 'edit') {
          const detail = await getProposalDetailForOrmawa(proposalId, req.session.user.ormawa_id);
          existing = detail ? detail.proposal : null;
        }
        const baseForRender = existing || { status: 'draft_ormawa', dokumen_pdf: '', dokumen_nama_asli: '' };

        if (uploadErr) {
          removeUploadedFiles(req.file ? [req.file] : []);
          if (wantsJson(req)) return res.status(400).json({ ok: false, message: uploadErr.message });
          return await renderProposalForm(req, res, {
            statusCode: 400,
            mode,
            proposal: proposalFromBody(req.body, baseForRender),
            rabItems: parseRabItemsFromBody(req.body),
            errorMessage: uploadErr.message,
          });
        }

        const submitAction = req.body.submitAction === 'submit' ? 'submit' : 'draft';
        const rabItems = parseRabItemsFromBody(req.body);

        try {
          const saved = await createOrUpdateProposalByOrmawa(
            req.session.user,
            {
              nama_kegiatan: req.body.nama_kegiatan,
              kode: req.body.kode,
              deskripsi: req.body.deskripsi,
              tanggal_pelaksanaan: req.body.tanggal_pelaksanaan,
              periode: req.body.periode,
              // ormawa_id dari form sengaja tidak dipakai: organisasi ditentukan oleh akun yang login.
              dokumen_pdf: req.file ? `/uploads/proposals/${req.file.filename}` : '',
              dokumen_nama_asli: req.file ? req.file.originalname : '',
              hapus_dokumen_pdf: !req.file && req.body.hapus_dokumen_pdf === '1',
              rabItems,
            },
            { proposalId, submitAction }
          );
          if (existing && existing.dokumen_pdf && existing.dokumen_pdf !== saved.dokumen_pdf) {
            const oldPath = path.join(UPLOAD_PROPOSAL_DIR, path.basename(existing.dokumen_pdf));
            fs.unlink(oldPath, () => {});
          }
          if (wantsJson(req)) return res.json({ ok: true, data: saved });
          return res.redirect(`/ormawa/proposals/${saved.id}?saved=${submitAction}`);
        } catch (err) {
          removeUploadedFiles(req.file ? [req.file] : []);
          if (err.statusCode === 400 || err.statusCode === 404) {
            if (wantsJson(req)) return res.status(err.statusCode).json({ ok: false, message: err.message });
            return await renderProposalForm(req, res, {
              statusCode: err.statusCode,
              mode,
              proposal: proposalFromBody(req.body, baseForRender),
              rabItems,
              errorMessage: err.message,
            });
          }
          throw err;
        }
      } catch (err) {
        return next(err);
      }
    });
  };
}

router.post('/proposals/buat', handleProposalSubmit('create'));

router.get('/proposals/:id/edit', async (req, res, next) => {
  try {
    const detail = await getProposalDetailForOrmawa(req.params.id, req.session.user.ormawa_id);
    if (!detail) {
      return res.status(404).render('error', {
        title: 'Proposal Tidak Ditemukan',
        statusCode: 404,
        message: 'Proposal tidak ditemukan atau bukan milik organisasi Anda.',
        backUrl: '/ormawa/proposals',
      });
    }
    if (!detail.canEdit) {
      return res.redirect(`/ormawa/proposals/${detail.proposal.id}`);
    }
    await renderProposalForm(req, res, {
      mode: 'edit',
      proposal: detail.proposal,
      rabItems: detail.rabItems,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/proposals/:id/edit', handleProposalSubmit('edit'));

router.get('/proposals/:id', async (req, res, next) => {
  try {
    const detail = await getProposalDetailForOrmawa(req.params.id, req.session.user.ormawa_id);
    if (!detail) {
      return res.status(404).render('error', {
        title: 'Proposal Tidak Ditemukan',
        statusCode: 404,
        message: 'Proposal tidak ditemukan atau bukan milik organisasi Anda.',
        backUrl: '/ormawa/proposals',
      });
    }

    let flashMessage = null;
    if (req.query.saved === 'draft') flashMessage = 'Draft proposal berhasil disimpan.';
    else if (req.query.saved === 'submit') flashMessage = 'Proposal berhasil diajukan untuk verifikasi Staff Keuangan.';
    else if (req.query.uploaded === '1') flashMessage = 'Nota belanja berhasil diunggah dan menunggu verifikasi Staff Keuangan.';

    res.render('ormawa/detail', {
      pageTitle: 'Detail Proposal',
      activeNav: 'proposals',
      detail,
      flashMessage,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/laporan', async (req, res, next) => {
  try {
    const proposals = await listApprovedProposalsForOrmawaLaporan(req.session.user.ormawa_id);
    res.render('ormawa/laporan', {
      pageTitle: 'Laporan',
      activeNav: 'laporan',
      proposals,
      openProposalId: req.query.proposalId ? Number(req.query.proposalId) : null,
      flashMessage: req.query.uploaded === '1'
        ? 'Dokumen nota belanja berhasil diunggah untuk diverifikasi Staff Keuangan.'
        : null,
      errorMessage: req.query.error || null,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/laporan/:proposalId/nota', (req, res, next) => {
  uploadNotaFiles.array('nota_files', 10)(req, res, async (uploadErr) => {
    const files = req.files || [];
    const proposalId = req.params.proposalId;
    const backWithError = (message) =>
      res.redirect(`/ormawa/laporan?proposalId=${encodeURIComponent(proposalId)}&error=${encodeURIComponent(message)}`);

    try {
      if (uploadErr) {
        removeUploadedFiles(files);
        if (wantsJson(req)) return res.status(400).json({ ok: false, message: uploadErr.message });
        return backWithError(uploadErr.message);
      }

      let notaItems = [];
      if (files.length > 0) {
        const asArray = (v) => (Array.isArray(v) ? v : v === undefined ? [] : [v]);
        const komponenList = asArray(req.body.nota_komponen);
        const nominalList = asArray(req.body.nota_nominal);

        // Setiap baris form = satu komponen + satu nominal + satu file (urutan sama).
        notaItems = files.map((f, idx) => ({
          komponen: String(komponenList[idx] || '').trim(),
          nominal_nota: nominalList[idx], // dibersihkan (hanya angka) di store
          file_pdf: `/uploads/nota/${f.filename}`,
          nama_file_asli: f.originalname,
        }));
      } else if (req.body.notaItems) {
        // Dukungan pengiriman JSON (dipakai tes otomatis)
        notaItems = Array.isArray(req.body.notaItems) ? req.body.notaItems : [];
      }

      let result;
      try {
        result = await uploadNotaByOrmawa(proposalId, req.session.user, notaItems);
      } catch (err) {
        removeUploadedFiles(files);
        if (wantsJson(req)) return res.status(err.statusCode || 400).json({ ok: false, message: err.message });
        if (err.statusCode === 400 || err.statusCode === 404) return backWithError(err.message);
        throw err;
      }

      if (wantsJson(req)) return res.json({ ok: true, data: result });
      if (req.body.redirectTo === 'detail') return res.redirect(`/ormawa/proposals/${proposalId}?uploaded=1`);
      return res.redirect('/ormawa/laporan?uploaded=1');
    } catch (err) {
      return next(err);
    }
  });
});

mountNotificationRoutes(router);

module.exports = router;
