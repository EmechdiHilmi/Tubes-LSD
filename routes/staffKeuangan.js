const express = require('express');
const { requireAuth, requireRole } = require('../lib/authMiddleware');
const {
  getOrmawaList,
  getStaffKeuanganStats,
  listProposalsForStaffKeuangan,
  getStaffKeuanganDashboardQueues,
  getProposalDetailForStaffKeuangan,
  verifyProposalByStaff,
  getNotaStats,
  listNotaForStaffKeuangan,
  getNotaDetailForStaffKeuangan,
  verifyNotaByStaff,
  updateSystemSettings,
  listProposalsNeedingNotaReminder,
  runNotaDeadlineReminders,
  listAuditLogs,
} = require('../lib/store');
const { getSettings } = require('../lib/db');
const { mountNotificationRoutes } = require('./shared/notifications');
const { AUDIT_SCOPE, mountLaporanRoutes, mountAuditRoute } = require('./shared/reportAudit');
const format = require('../lib/format');

const router = express.Router();

router.use(requireAuth, requireRole('staff_keuangan'));

router.use((req, res, next) => {
  res.locals.fmt = format;
  res.locals.basePath = '/staff-keuangan';
  next();
});

router.get('/dashboard', async (req, res, next) => {
  try {
    const [stats, needVerification, recentAudit] = await Promise.all([
      getStaffKeuanganStats(),
      getStaffKeuanganDashboardQueues(),
      listAuditLogs({ limit: 5, page: 1, tahapIn: AUDIT_SCOPE.staff_keuangan }),
    ]);

    res.render('staff-keuangan/dashboard', {
      pageTitle: 'Dashboard',
      activeNav: 'dashboard',
      stats,
      needVerification,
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
      getStaffKeuanganStats(),
      getOrmawaList(),
      listProposalsForStaffKeuangan({ search, status, ormawaId, periode, sort, page, pageSize: 6 }),
    ]);

    res.render('staff-keuangan/proposals', {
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

router.get('/proposals/:id/verifikasi', async (req, res, next) => {
  try {
    const detail = await getProposalDetailForStaffKeuangan(req.params.id);
    if (!detail) {
      return res.status(404).render('error', {
        title: 'Proposal Tidak Ditemukan',
        statusCode: 404,
        message: 'Proposal tidak ditemukan atau belum diajukan oleh Pengurus Ormawa.',
        backUrl: '/staff-keuangan/proposals',
      });
    }

    res.render('staff-keuangan/verifikasi', {
      pageTitle: 'Verifikasi Proposal',
      activeNav: 'proposals',
      detail,
      flashMessage: req.query.saved
        ? 'Keputusan verifikasi proposal berhasil disimpan.'
        : null,
      errorMessage: req.query.error || null,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/proposals/:id/verifikasi', async (req, res, next) => {
  try {
    const { keputusan, catatan } = req.body;
    const ids = Array.isArray(req.body.rab_item_id) ? req.body.rab_item_id : (req.body.rab_item_id ? [req.body.rab_item_id] : []);
    const keputusanItem = Array.isArray(req.body.rekomendasi_keputusan) ? req.body.rekomendasi_keputusan : (req.body.rekomendasi_keputusan ? [req.body.rekomendasi_keputusan] : []);
    const nominal = Array.isArray(req.body.rekomendasi_nominal) ? req.body.rekomendasi_nominal : (req.body.rekomendasi_nominal ? [req.body.rekomendasi_nominal] : []);
    const catatanItem = Array.isArray(req.body.rekomendasi_catatan) ? req.body.rekomendasi_catatan : (req.body.rekomendasi_catatan ? [req.body.rekomendasi_catatan] : []);
    const rekomendasiItems = ids.map((id, i) => ({ id, keputusan: keputusanItem[i], nominal: nominal[i], catatan: catatanItem[i] }));
    await verifyProposalByStaff(req.params.id, req.session.user, { keputusan, catatan, rekomendasiItems });
    if (req.headers.accept?.includes('application/json') || req.is('application/json')) {
      return res.json({ ok: true, message: 'Verifikasi proposal berhasil disimpan.' });
    }
    return res.redirect(`/staff-keuangan/proposals/${req.params.id}/verifikasi?saved=1`);
  } catch (err) {
    if (req.headers.accept?.includes('application/json') || req.is('application/json')) {
      return res.status(err.statusCode || 400).json({ ok: false, message: err.message });
    }
    if (err.statusCode === 400 || err.statusCode === 404) {
      return res.redirect(
        `/staff-keuangan/proposals/${req.params.id}/verifikasi?error=${encodeURIComponent(err.message)}`
      );
    }
    return next(err);
  }
});

router.get('/nota', async (req, res, next) => {
  try {
    const {
      search = '',
      status = 'all',
      ormawaId = 'all',
      periode = 'all',
      sort = 'terbaru',
      page = 1,
    } = req.query;

    const [stats, ormawaList, result, settings] = await Promise.all([
      getNotaStats(),
      getOrmawaList(),
      listNotaForStaffKeuangan({ search, status, ormawaId, periode, sort, page, pageSize: 6 }),
      getSettings(),
    ]);

    res.render('staff-keuangan/nota', {
      pageTitle: 'Nota Belanja',
      activeNav: 'nota',
      stats,
      ormawaList,
      result,
      settings,
      filters: { search, status, ormawaId, periode, sort },
      flashMessage: req.query.saved === 'settings'
        ? 'Konfigurasi batas waktu unggah nota berhasil diperbarui.'
        : null,
      errorMessage: req.query.error || null,
    });
  } catch (err) {
    next(err);
  }
});

// Pengingat batas waktu nota dikelola Staff Keuangan.
router.get('/pengingat', async (req, res, next) => {
  try {
    const reminderData = await listProposalsNeedingNotaReminder();
    res.render('staff-keuangan/pengingat', {
      pageTitle: 'Pengingat Batas Waktu Nota', activeNav: 'pengingat', reminderData,
      flashMessage: req.query.reminded !== undefined ? `Pengingat selesai dijalankan: ${req.query.reminded} notifikasi dikirim.` : null,
    });
  } catch (err) { next(err); }
});

router.post('/pengingat/jalankan', async (req, res, next) => {
  try {
    const result = await runNotaDeadlineReminders({ actorLabel: `${req.session.user.nama} (Staff Keuangan)`, actorId: req.session.user.id, actorRole: 'staff_keuangan', force: true });
    return res.redirect(`/staff-keuangan/pengingat?reminded=${result.sentCount}`);
  } catch (err) { next(err); }
});

// Konfigurasi batas waktu unggah nota dikelola Staff Keuangan (sebelumnya di Admin).
router.post('/settings', async (req, res, next) => {
  try {
    await updateSystemSettings(
      {
        nota_deadline_days: req.body.nota_deadline_days,
        auto_reminder_enabled: req.body.auto_reminder_enabled ? 'true' : 'false',
      },
      req.session.user
    );
    if (req.headers.accept?.includes('application/json') || req.is('application/json')) {
      return res.json({ ok: true });
    }
    return res.redirect('/staff-keuangan/nota?saved=settings');
  } catch (err) {
    if (err.statusCode === 400) {
      if (req.headers.accept?.includes('application/json') || req.is('application/json')) {
        return res.status(400).json({ ok: false, message: err.message });
      }
      return res.redirect(`/staff-keuangan/nota?error=${encodeURIComponent(err.message)}`);
    }
    return next(err);
  }
});

router.get('/nota/:id/verifikasi', async (req, res, next) => {
  try {
    const detail = await getNotaDetailForStaffKeuangan(req.params.id);
    if (!detail) {
      return res.status(404).render('error', {
        title: 'Nota Tidak Ditemukan',
        statusCode: 404,
        message: 'Nota belanja tidak ditemukan untuk proposal ini.',
        backUrl: '/staff-keuangan/nota',
      });
    }

    res.render('staff-keuangan/verifikasi-nota', {
      pageTitle: 'Verifikasi Nota',
      activeNav: 'nota',
      detail,
      flashMessage: req.query.saved
        ? 'Keputusan verifikasi nota belanja berhasil disimpan.'
        : null,
      errorMessage: req.query.error || null,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/nota/:id/verifikasi', async (req, res, next) => {
  try {
    const { keputusan, catatan } = req.body;
    await verifyNotaByStaff(req.params.id, req.session.user, { keputusan, catatan });
    if (req.headers.accept?.includes('application/json') || req.is('application/json')) {
      return res.json({ ok: true, message: 'Verifikasi nota belanja berhasil disimpan.' });
    }
    return res.redirect(`/staff-keuangan/nota/${req.params.id}/verifikasi?saved=1`);
  } catch (err) {
    if (req.headers.accept?.includes('application/json') || req.is('application/json')) {
      return res.status(err.statusCode || 400).json({ ok: false, message: err.message });
    }
    if (err.statusCode === 400 || err.statusCode === 404) {
      return res.redirect(
        `/staff-keuangan/nota/${req.params.id}/verifikasi?error=${encodeURIComponent(err.message)}`
      );
    }
    return next(err);
  }
});

// Laporan serapan (FR-15/16) & audit log (FR-19) memakai route bersama dengan Wakil Dekan.
mountLaporanRoutes(router, { basePath: '/staff-keuangan', viewPath: 'staff-keuangan/laporan' });
mountAuditRoute(router, { basePath: '/staff-keuangan', viewPath: 'staff-keuangan/audit', role: 'staff_keuangan' });

mountNotificationRoutes(router);

module.exports = router;
