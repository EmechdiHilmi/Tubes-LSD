const express = require('express');
const bcrypt = require('bcrypt');
const { getUserByIdentifier, requestPasswordReset } = require('../lib/store');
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
        error: 'Email/NIP/NIM atau kata sandi tidak sesuai.',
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
        error: 'Email/NIP/NIM atau kata sandi tidak sesuai.',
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

/* Halaman registrasi dihapus: seluruh akun dibuat oleh Admin. */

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

/* ------------------------------ Ubah kata sandi ------------------------------ */
router.get('/ubah-sandi', requireAuth, (req, res) => {
  return res.render('ubah-sandi', { error: null, success: null });
});

router.post('/ubah-sandi', requireAuth, async (req, res, next) => {
  try {
    const { current_password, new_password, confirm_password } = req.body;
    if (String(new_password || '').length < 8) {
      return res.status(400).render('ubah-sandi', { error: 'Kata sandi baru minimal 8 karakter.', success: null });
    }
    if (String(new_password) !== String(confirm_password || '')) {
      return res.status(400).render('ubah-sandi', { error: 'Konfirmasi kata sandi tidak cocok.', success: null });
    }
    const { changeOwnPassword } = require('../lib/store');
    await changeOwnPassword(req.session.user, current_password, await bcrypt.hash(String(new_password), 10));
    return res.render('ubah-sandi', { error: null, success: 'Kata sandi berhasil diubah.' });
  } catch (err) {
    if (err.statusCode === 400 || err.statusCode === 401) {
      return res.status(err.statusCode).render('ubah-sandi', { error: err.message, success: null });
    }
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
