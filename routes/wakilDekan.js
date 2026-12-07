const express = require('express');
const { requireAuth, requireRole } = require('../lib/authMiddleware');
const {
  getOrmawaList,
  getWakilDekanStats,
  listVerifiedProposals,
  getProposalDetailForWakilDekan,
  saveValidationDraft,
  finalizeValidation,
  getLaporanSerapan,
  listAuditLogs,
  markNotificationRead,
  markAllNotificationsRead,
} = require('../lib/store');
const { buildLaporanPdf, buildLaporanExcel } = require('../lib/exportReport');
const format = require('../lib/format');

const router = express.Router();

router.use(requireAuth, requireRole('wakil_dekan'));

router.use((req, res, next) => {
  res.locals.fmt = format;
  next();
});

router.get('/dashboard', async (req, res, next) => {
  try {
    const [stats, pendingList, draftList, recentAudit] = await Promise.all([
      getWakilDekanStats(),
      listVerifiedProposals({ status: 'menunggu_validasi', sort: 'terbaru', page: 1, pageSize: 4 }),
      listVerifiedProposals({ status: 'draft_keputusan', sort: 'terbaru', page: 1, pageSize: 2 }),
      listAuditLogs({ limit: 5, page: 1 }),
    ]);

    const needValidation = [...pendingList.rows, ...draftList.rows].slice(0, 5);

    res.render('wakil-dekan/dashboard', {
      pageTitle: 'Dashboard',
      activeNav: 'dashboard',
      stats,
      needValidation,
      recentActivities: recentAudit.rows,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/proposals', async (req, res, next) => {
  try {
    const {
      search = '',
      status = 'all',
      ormawaId = 'all',
      periode = 'all',
      sort = 'terbaru',
      page = 1,
    } = req.query;

    const [stats, ormawaList, result] = await Promise.all([
      getWakilDekanStats(),
      getOrmawaList(),
      listVerifiedProposals({ search, status, ormawaId, periode, sort, page, pageSize: 6 }),
    ]);

    res.render('wakil-dekan/proposals', {
      pageTitle: 'Daftar Proposal',
      activeNav: 'proposals',
      stats,
      ormawaList,
      result,
      filters: { search, status, ormawaId, periode, sort },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/proposals/:id/validasi', async (req, res, next) => {
  try {
    const detail = await getProposalDetailForWakilDekan(req.params.id);
    if (!detail) {
      return res.status(404).render('error', {
        title: 'Proposal Tidak Ditemukan',
        statusCode: 404,
        message: 'Proposal tidak ditemukan atau belum diverifikasi oleh Staff Keuangan.',
        backUrl: '/wakil-dekan/proposals',
      });
    }

    res.render('wakil-dekan/validasi', {
      pageTitle: 'Validasi RAB',
      activeNav: 'proposals',
      detail,
      flashMessage: req.query.saved === 'draft'
        ? 'Draft keputusan berhasil disimpan.'
        : req.query.saved === 'final'
          ? 'Keputusan validasi RAB telah difinalkan.'
          : null,
    });
  } catch (err) {
    next(err);
  }
});

function parseItemsPayload(body) {
  if (Array.isArray(body.items)) {
    return body.items;
  }
  if (typeof body.itemsJson === 'string') {
    return JSON.parse(body.itemsJson);
  }
  return [];
}

router.post('/proposals/:id/draft', async (req, res) => {
  try {
    const items = parseItemsPayload(req.body);
    const result = await saveValidationDraft(req.params.id, req.session.user, items);
    if (req.headers.accept?.includes('application/json') || req.is('application/json')) {
      return res.json({
        ok: true,
        message: 'Draft keputusan berhasil disimpan.',
        data: result,
        formattedDraftTime: format.formatDateTime(result.draftSavedAt),
      });
    }
    return res.redirect(`/wakil-dekan/proposals/${req.params.id}/validasi?saved=draft`);
  } catch (err) {
    const status = err.statusCode || 400;
    return res.status(status).json({ ok: false, message: err.message });
  }
});

router.post('/proposals/:id/finalkan', async (req, res) => {
  try {
    const items = parseItemsPayload(req.body);
    const result = await finalizeValidation(req.params.id, req.session.user, items);
    if (req.headers.accept?.includes('application/json') || req.is('application/json')) {
      return res.json({
        ok: true,
        message: 'Keputusan validasi RAB telah difinalkan.',
        data: result,
      });
    }
    return res.redirect(`/wakil-dekan/proposals/${req.params.id}/validasi?saved=final`);
  } catch (err) {
    const status = err.statusCode || 400;
    return res.status(status).json({ ok: false, message: err.message });
  }
});

router.get('/laporan', async (req, res, next) => {
  try {
    const periode = req.query.periode || 'Semester Ganjil 2026';
    const laporan = await getLaporanSerapan({ periode });

    res.render('wakil-dekan/laporan', {
      pageTitle: 'Laporan Serapan',
      activeNav: 'laporan',
      laporan,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/laporan/export/pdf', async (req, res, next) => {
  try {
    const periode = req.query.periode || 'Semester Ganjil 2026';
    const laporan = await getLaporanSerapan({ periode });
    const pdfBuf = buildLaporanPdf(laporan);

    const safePeriode = periode.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="laporan-serapan-${safePeriode}.pdf"`);
    res.send(pdfBuf);
  } catch (err) {
    next(err);
  }
});

router.get('/laporan/export/excel', async (req, res, next) => {
  try {
    const periode = req.query.periode || 'Semester Ganjil 2026';
    const laporan = await getLaporanSerapan({ periode });
    const xlsxBuf = buildLaporanExcel(laporan);

    const safePeriode = periode.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="laporan-serapan-${safePeriode}.xlsx"`);
    res.send(xlsxBuf);
  } catch (err) {
    next(err);
  }
});

router.get('/audit-log', async (req, res, next) => {
  try {
    const {
      search = '',
      role = 'all',
      tahap = 'all',
      periode = 'all',
      page = 1,
    } = req.query;

    const result = await listAuditLogs({
      search,
      role,
      tahap,
      periode,
      limit: 8,
      page,
    });

    res.render('wakil-dekan/audit', {
      pageTitle: 'Audit Log',
      activeNav: 'audit',
      result,
      filters: { search, role, tahap, periode },
    });
  } catch (err) {
    next(err);
  }
});

router.post('/notifications/:id/read', async (req, res, next) => {
  try {
    await markNotificationRead(req.params.id, req.session.user.id, req.session.user.role);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.post('/notifications/read-all', async (req, res, next) => {
  try {
    await markAllNotificationsRead(req.session.user.id, req.session.user.role);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
