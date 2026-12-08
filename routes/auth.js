const express = require('express');
const bcrypt = require('bcrypt');
const { getUserByIdentifier } = require('../lib/store');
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

router.get('/role-info', requireAuth, (req, res) => {
  const role = req.session.user.role;

  if (role === 'wakil_dekan') {
    return res.redirect('/wakil-dekan/dashboard');
  }
  if (role === 'staff_keuangan') {
    return res.redirect('/staff-keuangan/dashboard');
  }

  return res.render('role-info', {
    user: req.session.user,
  });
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
