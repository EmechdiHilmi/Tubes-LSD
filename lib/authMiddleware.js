const { listNotificationsForUser } = require('./store');
const format = require('./format');

// Awalan URL untuk tiap role. Semua role sudah memiliki modul antarmuka sendiri.
const ROLE_BASE_PATH = {
  wakil_dekan: '/wakil-dekan',
  staff_keuangan: '/staff-keuangan',
  ormawa: '/ormawa',
  admin: '/admin',
};

function getHomePathForRole(role) {
  const base = ROLE_BASE_PATH[role];
  return base ? `${base}/dashboard` : '/login';
}

function wantsJson(req) {
  return Boolean(req.xhr || req.headers.accept?.includes('application/json'));
}

function requireAuth(req, res, next) {
  if (!req.session || !req.session.user) {
    if (wantsJson(req)) {
      return res.status(401).json({ ok: false, message: 'Sesi berakhir. Silakan login kembali.' });
    }
    return res.redirect('/login');
  }
  return next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.session || !req.session.user) {
      if (wantsJson(req)) {
        return res.status(401).json({ ok: false, message: 'Sesi berakhir. Silakan login kembali.' });
      }
      return res.redirect('/login');
    }
    if (!roles.includes(req.session.user.role)) {
      if (wantsJson(req)) {
        return res.status(403).json({ ok: false, message: 'Akses ditolak untuk peran Anda.' });
      }
      return res.status(403).render('error', {
        title: 'Akses Ditolak',
        statusCode: 403,
        message: `Halaman ini hanya dapat diakses oleh ${roles.map(format.getRoleDisplayName).join(' / ')}.`,
        backUrl: getHomePathForRole(req.session.user.role),
      });
    }
    return next();
  };
}

async function attachUserContext(req, res, next) {
  const user = req.session?.user || null;
  res.locals.currentUser = user;
  res.locals.currentPath = req.path;
  res.locals.fmt = format;
  res.locals.roleBase = user ? ROLE_BASE_PATH[user.role] || '' : '';
  res.locals.notifications = [];
  res.locals.unreadCount = 0;

  if (user) {
    try {
      const notifs = await listNotificationsForUser(user.id, user.role, user.ormawa_id);
      res.locals.notifications = notifs;
      res.locals.unreadCount = notifs.filter((n) => !n.is_read).length;
    } catch (err) {
      console.error('[Notif] Gagal memuat notifikasi:', err.message);
    }
  }
  next();
}

module.exports = {
  ROLE_BASE_PATH,
  getHomePathForRole,
  requireAuth,
  requireRole,
  attachUserContext,
};
