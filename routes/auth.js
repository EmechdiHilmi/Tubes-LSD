const express = require('express');
const bcrypt = require('bcrypt');
const { getUserByIdentifier, getOrmawaList, registerOrmawaAccount, requestPasswordReset } = require('../lib/store');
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
        identifier: cleanIdentifier,
      });
    }

    const user = await getUserByIdentifier(cleanIdentifier);
    if (!user) {
      return res.status(401).render('login', {
        error: 'Akun tidak ditemukan. Periksa kembali Email, NIP, atau NIM Anda.',
        identifier: cleanIdentifier,
      });
    }

    if (Number(user.is_active) === 0) {
      return res.status(403).render('login', {
        error: 'Akun Anda dinonaktifkan. Hubungi Admin.',
        identifier: cleanIdentifier,
      });
    }

    const passwordValid = await bcrypt.compare(rawPassword, user.password_hash);
    if (!passwordValid) {
      return res.status(401).render('login', {
        error: 'Kata sandi yang Anda masukkan salah.',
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

/* ------------------------------ Register ------------------------------ */

async function renderRegister(res, status, error, form = {}) {
  return res.status(status).render('register', { error, form, ormawaList: await getOrmawaList() });
}

router.get('/register', async (req, res, next) => {
  try {
    if (req.session && req.session.user) return res.redirect(getHomePathForRole(req.session.user.role));
    return await renderRegister(res, 200, null);
  } catch (err) {
    return next(err);
  }
});

router.post('/register', async (req, res, next) => {
  try {
    if (req.session && req.session.user) return res.redirect(getHomePathForRole(req.session.user.role));
    const form = {
      nama: String(req.body.nama || '').trim(),
      identifier: String(req.body.identifier || '').trim(),
      email: String(req.body.email || '').trim(),
      ormawa_id: req.body.ormawa_id || '',
    };
    const password = String(req.body.password || '');
    if (password.length < 6) return await renderRegister(res, 400, 'Kata sandi minimal 6 karakter.', form);
    if (password !== String(req.body.confirm_password || '')) {
      return await renderRegister(res, 400, 'Konfirmasi kata sandi tidak cocok.', form);
    }
    try {
      await registerOrmawaAccount({
        nama: form.nama,
        email: form.email,
        identifier: form.identifier,
        ormawaId: form.ormawa_id,
        passwordHash: await bcrypt.hash(password, 10),
      });
    } catch (err) {
      if (err.statusCode === 400) return await renderRegister(res, 400, err.message, form);
      throw err;
    }
    return res.render('login', {
      error: null,
      success: 'Pendaftaran berhasil. Silakan masuk dengan NIM/email dan kata sandi Anda.',
      identifier: form.identifier,
    });
  } catch (err) {
    return next(err);
  }
});

/* ------------------------------ Lupa kata sandi ------------------------------ */

router.get('/lupa-sandi', (req, res) => {
  if (req.session && req.session.user) return res.redirect(getHomePathForRole(req.session.user.role));
  return res.render('lupa-sandi', { error: null, sent: false, identifier: '' });
});

router.post('/lupa-sandi', async (req, res, next) => {
  try {
    const identifier = String(req.body.identifier || '').trim();
    try {
      await requestPasswordReset(identifier);
    } catch (err) {
      if (err.statusCode === 400) return res.status(400).render('lupa-sandi', { error: err.message, sent: false, identifier });
      throw err;
    }
    return res.render('lupa-sandi', { error: null, sent: true, identifier });
  } catch (err) {
    return next(err);
  }
});

// Halaman lama /role-info ("sedang dalam pengembangan") sudah tidak dipakai; arahkan ke dashboard role.
router.get('/role-info', requireAuth, (req, res) => res.redirect(getHomePathForRole(req.session.user.role)));

function handleLogout(req, res) {
  req.session.destroy(() => {
    res.clearCookie('connect.sid');
    res.redirect('/login');
  });
}

router.post('/logout', handleLogout);
router.get('/logout', handleLogout);

module.exports = router;

