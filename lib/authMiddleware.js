const { listNotificationsForUser } = require('./store');
const { getRoleDisplayName } = require('./format');

function getHomePathForRole(role) {
  if (role === 'wakil_dekan') return '/wakil-dekan/dashboard';
  if (role === 'staff_keuangan') return '/staff-keuangan/dashboard';
  if (role === 'ormawa') return '/ormawa/dashboard';
  if (role === 'sistem') return '/sistem/dashboard';
  return '/login';
}

function requireAuth(req, res, next) {
  if (!req.session || !req.session.user) {
    if (req.xhr || req.headers.accept?.includes('application/json')) {
      return res.status(401).json({ ok: false, message: 'Sesi berakhir. Silakan login kembali.' });
    }
    return res.redirect('/login');
  }
  return next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.session || !req.session.user) {
      return res.redirect('/login');
    }
    if (!roles.includes(req.session.user.role)) {
      if (req.xhr || req.headers.accept?.includes('application/json')) {
        return res.status(403).json({ ok: false, message: 'Akses ditolak untuk peran Anda.' });
      }
      const allowedNames = roles.map(getRoleDisplayName).join(' atau ');
      return res.status(403).render('error', {
        title: 'Akses Ditolak',
        statusCode: 403,
        message: `Halaman ini hanya dapat diakses oleh ${allowedNames}.`,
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
  res.locals.notifications = [];
  res.locals.unreadCount = 0;

  if (user) {
    try {
      const notifs = await listNotificationsForUser(user.id, user.role);
      res.locals.notifications = notifs;
      res.locals.unreadCount = notifs.filter((n) => !n.is_read).length;
    } catch (err) {
      console.error('[Notif] Gagal memuat notifikasi:', err.message);
    }
  }
  next();
}

module.exports = {
  getHomePathForRole,
  requireAuth,
  requireRole,
  attachUserContext,
};
