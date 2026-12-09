const express = require('express');
const bcrypt = require('bcrypt');
const {
  getUserByIdentifier,
  getOrmawaList,
  registerOrmawaUser,
  markNotificationRead,
  markAllNotificationsRead,
} = require('../lib/store');
const { getHomePathForRole, requireAuth } = require('../lib/authMiddleware');

const router = express.Router();

router.get('/', (req, res) => {
  if (req.session && req.session.user) {
    return res.redirect(getHomePathForRole(req.session.user.role));
  }
  return res.redirect('/login');
});

router.get('/login', (req, res) => {
  if (req.session && req.session.user) {
    return res.redirect(getHomePathForRole(req.session.user.role));
  }
  return res.render('login', {
    error: null,
    success: req.query.registered ? 'Pendaftaran berhasil! Silakan masuk dengan akun Anda.' : null,
    identifier: '',
  });
});

router.post('/login', async (req, res, next) => {
  try {
    const { identifier, password, remember } = req.body;
    const cleanIdentifier = String(identifier || '').trim();
    const rawPassword = String(password || '');

    if (!cleanIdentifier || !rawPassword) {
      return res.status(400).render('login', {
        error: 'Email/NIP/NIM dan kata sandi wajib diisi.',
        success: null,
        identifier: cleanIdentifier,
      });
    }

    const user = await getUserByIdentifier(cleanIdentifier);
    if (!user) {
      return res.status(401).render('login', {
        error: 'Akun tidak ditemukan. Periksa kembali Email, NIP, atau NIM Anda.',
        success: null,
        identifier: cleanIdentifier,
      });
    }

    if (user.is_active === 0) {
      return res.status(403).render('login', {
        error: 'Akun Anda sedang dinonaktifkan. Hubungi Administrator Sistem.',
        success: null,
        identifier: cleanIdentifier,
      });
    }

    const passwordValid = await bcrypt.compare(rawPassword, user.password_hash);
    if (!passwordValid) {
      return res.status(401).render('login', {
        error: 'Kata sandi yang Anda masukkan salah.',
        success: null,
        identifier: cleanIdentifier,
      });
    }

    req.session.user = {
      id: user.id,
      nama: user.nama,
      email: user.email,
      identifier: user.identifier,
      role: user.role,
      ormawa_id: user.ormawa_id,
      avatar_initials: user.avatar_initials,
    };

    if (remember) {
      req.session.cookie.maxAge = 7 * 24 * 60 * 60 * 1000;
    } else {
      req.session.cookie.expires = false;
    }

    return res.redirect(getHomePathForRole(user.role));
  } catch (err) {
    return next(err);
  }
});

router.get('/register', async (req, res, next) => {
  try {
    if (req.session && req.session.user) {
      return res.redirect(getHomePathForRole(req.session.user.role));
    }
    const ormawaList = await getOrmawaList();
    return res.render('register', {
      error: null,
      ormawaList,
      form: {},
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/register', async (req, res, next) => {
  try {
    const { nama, identifier, email, ormawa_id, password, confirm_password } = req.body;
    const ormawaList = await getOrmawaList();
    const form = { nama, identifier, email, ormawa_id };

    if (!password || String(password).length < 6) {
      return res.status(400).render('register', {
        error: 'Kata sandi minimal 6 karakter.',
        ormawaList,
        form,
      });
    }
    if (password !== confirm_password) {
      return res.status(400).render('register', {
        error: 'Konfirmasi kata sandi tidak cocok.',
        ormawaList,
        form,
      });
    }

    const passwordHash = await bcrypt.hash(String(password), 10);
    await registerOrmawaUser({ nama, identifier, email, ormawaId: ormawa_id, passwordHash });
    return res.redirect('/login?registered=1');
  } catch (err) {
    if (err.statusCode === 400) {
      const ormawaList = await getOrmawaList();
      return res.status(400).render('register', {
        error: err.message,
        ormawaList,
        form: req.body,
      });
    }
    return next(err);
  }
});

router.get('/role-info', requireAuth, (req, res) => {
  return res.redirect(getHomePathForRole(req.session.user.role));
});

router.post('/notifications/:id/read', requireAuth, async (req, res, next) => {
  try {
    await markNotificationRead(req.params.id, req.session.user.id, req.session.user.role);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.post('/notifications/read-all', requireAuth, async (req, res, next) => {
  try {
    await markAllNotificationsRead(req.session.user.id, req.session.user.role);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

function handleLogout(req, res) {
  req.session.destroy(() => {
    res.clearCookie('connect.sid');
    res.redirect('/login');
  });
}

router.post('/logout', handleLogout);
router.get('/logout', handleLogout);

module.exports = router;
