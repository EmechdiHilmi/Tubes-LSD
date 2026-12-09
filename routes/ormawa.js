const express = require('express');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { requireAuth, requireRole } = require('../lib/authMiddleware');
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
    });
  } catch (err) {
    next(err);
  }
});

router.get('/proposals', async (req, res, next) => {
  try {
    const ormawaId = req.session.user.ormawa_id;
    const { search = '', status = 'all', page = 1 } = req.query;

    const result = await listProposalsForOrmawa(ormawaId, {
      search,
      status,
      sort: 'terbaru',
      page,
      pageSize: 8,
    });

    res.render('ormawa/proposals', {
      pageTitle: 'Proposal Saya',
      activeNav: 'proposals',
      result,
      filters: { search, status },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/proposals/buat', async (req, res, next) => {
  try {
    const ormawaList = await getOrmawaList();
    res.render('ormawa/buat-proposal', {
      pageTitle: 'Buat Proposal Anggaran',
      activeNav: 'buat',
      mode: 'create',
      ormawaList,
      proposal: {
        nama_kegiatan: '',
        kode: '',
        tanggal_pelaksanaan: '',
        ormawa_id: req.session.user.ormawa_id,
        periode: 'Semester Ganjil 2026',
        deskripsi: '',
        status: 'draft_ormawa',
        dokumen_pdf: '',
        dokumen_nama_asli: '',
      },
      rabItems: [
        { komponen: '', biaya_diajukan: '', keterangan: '' },
      ],
      errorMessage: null,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/proposals/buat', (req, res, next) => {
  uploadProposalPdf.single('dokumen_pdf')(req, res, async (uploadErr) => {
    try {
      if (uploadErr) {
        const ormawaList = await getOrmawaList();
        return res.status(400).render('ormawa/buat-proposal', {
          pageTitle: 'Buat Proposal Anggaran',
          activeNav: 'buat',
          mode: 'create',
          ormawaList,
          proposal: { ...req.body, status: 'draft_ormawa' },
          rabItems: parseRabItemsFromBody(req.body),
          errorMessage: uploadErr.message,
        });
      }

      const submitAction = req.body.submitAction === 'submit' ? 'submit' : 'draft';
      const rabItems = parseRabItemsFromBody(req.body);
      const dokumen_pdf = req.file ? `/uploads/proposals/${req.file.filename}` : '';
      const dokumen_nama_asli = req.file ? req.file.originalname : '';

      const saved = await createOrUpdateProposalByOrmawa(
        req.session.user,
        {
          nama_kegiatan: req.body.nama_kegiatan,
          kode: req.body.kode,
          deskripsi: req.body.deskripsi,
          tanggal_pelaksanaan: req.body.tanggal_pelaksanaan,
          periode: req.body.periode,
          ormawa_id: req.body.ormawa_id,
          dokumen_pdf,
          dokumen_nama_asli,
          rabItems,
        },
        { submitAction }
      );

      if (req.headers.accept?.includes('application/json') || req.is('application/json')) {
        return res.json({ ok: true, data: saved });
      }
      return res.redirect(`/ormawa/proposals/${saved.id}?saved=${submitAction}`);
    } catch (err) {
      if (err.statusCode === 400) {
        if (req.headers.accept?.includes('application/json') || req.is('application/json')) {
          return res.status(400).json({ ok: false, message: err.message });
        }
        const ormawaList = await getOrmawaList();
        return res.status(400).render('ormawa/buat-proposal', {
          pageTitle: 'Buat Proposal Anggaran',
          activeNav: 'buat',
          mode: 'create',
          ormawaList,
          proposal: { ...req.body, status: 'draft_ormawa' },
          rabItems: parseRabItemsFromBody(req.body),
          errorMessage: err.message,
        });
      }
      return next(err);
    }
  });
});

router.get('/proposals/:id/edit', async (req, res, next) => {
  try {
    const [detail, ormawaList] = await Promise.all([
      getProposalDetailForOrmawa(req.params.id, req.session.user.ormawa_id),
      getOrmawaList(),
    ]);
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

    res.render('ormawa/buat-proposal', {
      pageTitle: detail.proposal.status === 'revisi_staff' ? 'Revisi Proposal Anggaran' : 'Lanjutkan Draft Proposal',
      activeNav: 'proposals',
      mode: 'edit',
      ormawaList,
      proposal: detail.proposal,
      rabItems: detail.rabItems.length > 0 ? detail.rabItems : [{ komponen: '', biaya_diajukan: '', keterangan: '' }],
      errorMessage: null,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/proposals/:id/edit', (req, res, next) => {
  uploadProposalPdf.single('dokumen_pdf')(req, res, async (uploadErr) => {
    try {
      if (uploadErr) {
        const ormawaList = await getOrmawaList();
        return res.status(400).render('ormawa/buat-proposal', {
          pageTitle: 'Edit Proposal Anggaran',
          activeNav: 'proposals',
          mode: 'edit',
          ormawaList,
          proposal: { ...req.body, id: req.params.id },
          rabItems: parseRabItemsFromBody(req.body),
          errorMessage: uploadErr.message,
        });
      }

      const submitAction = req.body.submitAction === 'submit' ? 'submit' : 'draft';
      const rabItems = parseRabItemsFromBody(req.body);
      const dokumen_pdf = req.file ? `/uploads/proposals/${req.file.filename}` : '';
      const dokumen_nama_asli = req.file ? req.file.originalname : '';

      const saved = await createOrUpdateProposalByOrmawa(
        req.session.user,
        {
          nama_kegiatan: req.body.nama_kegiatan,
          kode: req.body.kode,
          deskripsi: req.body.deskripsi,
          tanggal_pelaksanaan: req.body.tanggal_pelaksanaan,
          periode: req.body.periode,
          ormawa_id: req.body.ormawa_id,
          dokumen_pdf,
          dokumen_nama_asli,
          rabItems,
        },
        { proposalId: req.params.id, submitAction }
      );

      if (req.headers.accept?.includes('application/json') || req.is('application/json')) {
        return res.json({ ok: true, data: saved });
      }
      return res.redirect(`/ormawa/proposals/${saved.id}?saved=${submitAction}`);
    } catch (err) {
      if (err.statusCode === 400 || err.statusCode === 404) {
        if (req.headers.accept?.includes('application/json') || req.is('application/json')) {
          return res.status(err.statusCode).json({ ok: false, message: err.message });
        }
        const ormawaList = await getOrmawaList();
        return res.status(err.statusCode).render('ormawa/buat-proposal', {
          pageTitle: 'Edit Proposal Anggaran',
          activeNav: 'proposals',
          mode: 'edit',
          ormawaList,
          proposal: { ...req.body, id: req.params.id },
          rabItems: parseRabItemsFromBody(req.body),
          errorMessage: err.message,
        });
      }
      return next(err);
    }
  });
});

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
    try {
      if (uploadErr) {
        return res.redirect(`/ormawa/laporan?error=${encodeURIComponent(uploadErr.message)}`);
      }

      const files = req.files || [];
      let notaItems = [];

      if (files.length > 0) {
        const komponenList = Array.isArray(req.body.nota_komponen)
          ? req.body.nota_komponen
          : [req.body.nota_komponen || 'Belanja Kegiatan'];
        const nominalList = Array.isArray(req.body.nota_nominal)
          ? req.body.nota_nominal
          : [req.body.nota_nominal || 0];

        notaItems = files.map((f, idx) => ({
          komponen: String(komponenList[idx] || komponenList[0] || 'Belanja Kegiatan').trim(),
          nominal_nota: Number(String(nominalList[idx] ?? nominalList[0] ?? '0').replace(/[^\d]/g, '')) || 0,
          file_pdf: `/uploads/nota/${f.filename}`,
          nama_file_asli: f.originalname,
        }));
      } else if (req.body.notaItems) {
        // Support JSON API submissions in automated tests
        notaItems = Array.isArray(req.body.notaItems) ? req.body.notaItems : [];
      }

      const result = await uploadNotaByOrmawa(req.params.proposalId, req.session.user, notaItems);
      if (req.headers.accept?.includes('application/json') || req.is('application/json')) {
        return res.json({ ok: true, data: result });
      }
      if (req.body.redirectTo === 'detail') {
        return res.redirect(`/ormawa/proposals/${req.params.proposalId}?uploaded=1`);
      }
      return res.redirect('/ormawa/laporan?uploaded=1');
    } catch (err) {
      if (req.headers.accept?.includes('application/json') || req.is('application/json')) {
        return res.status(err.statusCode || 400).json({ ok: false, message: err.message });
      }
      if (err.statusCode === 400 || err.statusCode === 404) {
        return res.redirect(`/ormawa/laporan?error=${encodeURIComponent(err.message)}`);
      }
      return next(err);
    }
  });
});

module.exports = router;
