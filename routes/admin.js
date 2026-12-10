const express = require('express');
const bcrypt = require('bcrypt');
const { requireAuth, requireRole } = require('../lib/authMiddleware');
const {
  getOrmawaList,
  getAdminDashboardData,
  listProposalsNeedingNotaReminder,
  runNotaDeadlineReminders,
  sendAnnouncementToAllOrmawa,
  resetUserPasswordByAdmin,
  listAllUsersWithOrmawa,
  createUserByAdmin,
  toggleUserActiveByAdmin,
  createOrmawaByAdmin,
} = require('../lib/store');
const { mountAuditRoute } = require('./shared/reportAudit');
const { mountNotificationRoutes } = require('./shared/notifications');
const format = require('../lib/format');

const router = express.Router();

router.use(requireAuth, requireRole('admin'));

router.use((req, res, next) => {
  res.locals.fmt = format;
  res.locals.basePath = '/admin';
  next();
});

router.get('/dashboard', async (req, res, next) => {
  try {
    const data = await getAdminDashboardData();
    res.render('admin/dashboard', {
      pageTitle: 'Dashboard Admin',
      activeNav: 'dashboard',
      ...data,
      flashMessage: req.query.reminded !== undefined
          ? `Pemeriksaan pengingat selesai: ${req.query.reminded} notifikasi pengingat dikirim.`
          : null,
    });
  } catch (err) {
    next(err);
  }
});

// Konfigurasi batas waktu nota dipindahkan ke Staff Keuangan (POST /staff-keuangan/settings).

router.post('/pengumuman', async (req, res, next) => {
  try {
    await sendAnnouncementToAllOrmawa(req.body.pesan, req.session.user);
    return res.redirect('/admin/pengingat?announced=1');
  } catch (err) {
    if (err.statusCode === 400) {
      return res.redirect(`/admin/pengingat?error=${encodeURIComponent(err.message)}`);
    }
    return next(err);
  }
});

router.get('/pengingat', async (req, res, next) => {
  try {
    const reminderData = await listProposalsNeedingNotaReminder();
    res.render('admin/pengingat', {
      pageTitle: 'Pengingat Batas Waktu Nota',
      activeNav: 'pengingat',
      reminderData,
      flashMessage: req.query.reminded !== undefined
        ? `Pengingat selesai dijalankan: ${req.query.reminded} notifikasi dikirim ke ormawa yang bersangkutan.`
        : req.query.announced === '1'
          ? 'Pengumuman berhasil dikirim ke seluruh ormawa.'
          : null,
      errorMessage: req.query.error || null,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/pengingat/jalankan', async (req, res, next) => {
  try {
    const result = await runNotaDeadlineReminders({
      actorLabel: `${req.session.user.nama} (Admin)`,
      actorId: req.session.user.id,
      force: true,
    });
    if (req.headers.accept?.includes('application/json') || req.is('application/json')) {
      return res.json({ ok: true, data: result });
    }
    const target = req.body.redirectTo === 'dashboard' ? '/admin/dashboard' : '/admin/pengingat';
    return res.redirect(`${target}?reminded=${result.sentCount}`);
  } catch (err) {
    next(err);
  }
});

router.get('/pengguna', async (req, res, next) => {
  try {
    const [users, ormawaList] = await Promise.all([
      listAllUsersWithOrmawa(),
      getOrmawaList(),
    ]);
    res.render('admin/pengguna', {
      pageTitle: 'Manajemen Pengguna',
      activeNav: 'pengguna',
      users,
      ormawaList,
      flashMessage: req.query.saved === 'user'
        ? 'Akun pengguna baru berhasil ditambahkan.'
        : req.query.saved === 'ormawa'
          ? 'Organisasi mahasiswa baru berhasil ditambahkan.'
          : req.query.saved === 'reset'
            ? 'Kata sandi pengguna berhasil direset. Sampaikan kata sandi baru kepada pengguna yang bersangkutan.'
            : req.query.saved === 'toggle'
            ? 'Status aktif pengguna berhasil diperbarui.'
            : null,
      errorMessage: req.query.error || null,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/pengguna', async (req, res, next) => {
  try {
    const { nama, email, identifier, role, ormawa_id, password } = req.body;
    const rawPass = String(password || 'password123');
    if (rawPass.length < 6) {
      return res.redirect(`/admin/pengguna?error=${encodeURIComponent('Kata sandi minimal 6 karakter.')}`);
    }
    const passwordHash = await bcrypt.hash(rawPass, 10);
    await createUserByAdmin(
      { nama, email, identifier, role, ormawaId: ormawa_id, passwordHash },
      req.session.user
    );
    return res.redirect('/admin/pengguna?saved=user');
  } catch (err) {
    if (err.statusCode === 400) {
      return res.redirect(`/admin/pengguna?error=${encodeURIComponent(err.message)}`);
    }
    return next(err);
  }
});

router.post('/pengguna/:id/reset-password', async (req, res, next) => {
  try {
    const rawPass = String(req.body.password || '');
    if (rawPass.length < 6) {
      return res.redirect(`/admin/pengguna?error=${encodeURIComponent('Kata sandi baru minimal 6 karakter.')}`);
    }
    await resetUserPasswordByAdmin(req.params.id, await bcrypt.hash(rawPass, 10), req.session.user);
    return res.redirect('/admin/pengguna?saved=reset');
  } catch (err) {
    if (err.statusCode === 400 || err.statusCode === 404) {
      return res.redirect(`/admin/pengguna?error=${encodeURIComponent(err.message)}`);
    }
    return next(err);
  }
});

router.post('/pengguna/:id/toggle', async (req, res, next) => {
  try {
    await toggleUserActiveByAdmin(req.params.id, req.session.user);
    return res.redirect('/admin/pengguna?saved=toggle');
  } catch (err) {
    if (err.statusCode === 400 || err.statusCode === 404) {
      return res.redirect(`/admin/pengguna?error=${encodeURIComponent(err.message)}`);
    }
    return next(err);
  }
});

router.post('/ormawa', async (req, res, next) => {
  try {
    await createOrmawaByAdmin(
      { singkatan: req.body.singkatan, nama: req.body.nama },
      req.session.user
    );
    return res.redirect('/admin/pengguna?saved=ormawa');
  } catch (err) {
    if (err.statusCode === 400) {
      return res.redirect(`/admin/pengguna?error=${encodeURIComponent(err.message)}`);
    }
    return next(err);
  }
});

mountAuditRoute(router, { basePath: '/admin', viewPath: 'admin/audit', role: 'admin', pageTitle: 'Audit Log Admin' });

mountNotificationRoutes(router);

module.exports = router;
