const express = require('express');
const bcrypt = require('bcrypt');
const { requireAuth, requireRole } = require('../lib/authMiddleware');
const {
  getOrmawaList,
  getSistemDashboardData,
  listProposalsNeedingNotaReminder,
  updateSystemSettings,
  runNotaDeadlineReminders,
  listAllUsersWithOrmawa,
  createUserBySistem,
  toggleUserActiveBySistem,
  createOrmawaBySistem,
} = require('../lib/store');
const { mountAuditRoute } = require('./shared/reportAudit');
const format = require('../lib/format');

const router = express.Router();

router.use(requireAuth, requireRole('sistem'));

router.use((req, res, next) => {
  res.locals.fmt = format;
  res.locals.basePath = '/sistem';
  next();
});

router.get('/dashboard', async (req, res, next) => {
  try {
    const data = await getSistemDashboardData();
    res.render('sistem/dashboard', {
      pageTitle: 'Dashboard Sistem',
      activeNav: 'dashboard',
      ...data,
      flashMessage: req.query.saved === 'settings'
        ? 'Pengaturan otomasi sistem berhasil diperbarui.'
        : req.query.reminded !== undefined
          ? `Pemeriksaan pengingat selesai: ${req.query.reminded} notifikasi pengingat dikirim.`
          : null,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/settings', async (req, res, next) => {
  try {
    await updateSystemSettings(
      {
        nota_deadline_days: req.body.nota_deadline_days,
        auto_reminder_enabled: req.body.auto_reminder_enabled ? 'true' : 'false',
      },
      req.session.user
    );
    res.redirect('/sistem/dashboard?saved=settings');
  } catch (err) {
    next(err);
  }
});

router.get('/pengingat', async (req, res, next) => {
  try {
    const reminderData = await listProposalsNeedingNotaReminder();
    res.render('sistem/pengingat', {
      pageTitle: 'Pengingat Batas Waktu Nota',
      activeNav: 'pengingat',
      reminderData,
      flashMessage: req.query.reminded !== undefined
        ? `Pengingat otomatis selesai dijalankan: ${req.query.reminded} notifikasi pengingat dikirim.`
        : null,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/pengingat/jalankan', async (req, res, next) => {
  try {
    const result = await runNotaDeadlineReminders({
      actorLabel: `${req.session.user.nama} (Sistem)`,
      actorId: req.session.user.id,
      force: true,
    });
    if (req.headers.accept?.includes('application/json') || req.is('application/json')) {
      return res.json({ ok: true, data: result });
    }
    const target = req.body.redirectTo === 'dashboard' ? '/sistem/dashboard' : '/sistem/pengingat';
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
    res.render('sistem/pengguna', {
      pageTitle: 'Manajemen Pengguna',
      activeNav: 'pengguna',
      users,
      ormawaList,
      flashMessage: req.query.saved === 'user'
        ? 'Akun pengguna baru berhasil ditambahkan.'
        : req.query.saved === 'ormawa'
          ? 'Organisasi mahasiswa baru berhasil ditambahkan.'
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
      return res.redirect(`/sistem/pengguna?error=${encodeURIComponent('Kata sandi minimal 6 karakter.')}`);
    }
    const passwordHash = await bcrypt.hash(rawPass, 10);
    await createUserBySistem(
      { nama, email, identifier, role, ormawaId: ormawa_id, passwordHash },
      req.session.user
    );
    return res.redirect('/sistem/pengguna?saved=user');
  } catch (err) {
    if (err.statusCode === 400) {
      return res.redirect(`/sistem/pengguna?error=${encodeURIComponent(err.message)}`);
    }
    return next(err);
  }
});

router.post('/pengguna/:id/toggle', async (req, res, next) => {
  try {
    await toggleUserActiveBySistem(req.params.id, req.session.user);
    return res.redirect('/sistem/pengguna?saved=toggle');
  } catch (err) {
    if (err.statusCode === 400 || err.statusCode === 404) {
      return res.redirect(`/sistem/pengguna?error=${encodeURIComponent(err.message)}`);
    }
    return next(err);
  }
});

router.post('/ormawa', async (req, res, next) => {
  try {
    await createOrmawaBySistem(
      { singkatan: req.body.singkatan, nama: req.body.nama },
      req.session.user
    );
    return res.redirect('/sistem/pengguna?saved=ormawa');
  } catch (err) {
    if (err.statusCode === 400) {
      return res.redirect(`/sistem/pengguna?error=${encodeURIComponent(err.message)}`);
    }
    return next(err);
  }
});

mountAuditRoute(router, { basePath: '/sistem', viewPath: 'sistem/audit', role: 'sistem', pageTitle: 'Audit Log Sistem' });

module.exports = router;
