const express = require('express');
const bcrypt = require('bcrypt');
const { rateLimit } = require('express-rate-limit');
const { getMode, getPool, readJsonDb, writeJsonDb } = require('../lib/db');
const { getUserByIdentifier } = require('../lib/store');
const { getHomePathForRole } = require('../lib/authMiddleware');
const { sendOtpEmail } = require('../lib/mailer');
const { createOtp, consumeOtp } = require('../lib/otp');

const router = express.Router();

const limiter = () =>
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    message: 'Terlalu banyak permintaan. Coba lagi 15 menit lagi.',
  });

function guestOnly(req, res, next) {
  if (req.session && req.session.user) return res.redirect(getHomePathForRole(req.session.user.role));
  return next();
}

async function findActiveUser(identifier) {
  const user = await getUserByIdentifier(identifier);
  return user && Number(user.is_active) !== 0 ? user : null;
}

async function updatePassword(userId, passwordHash) {
  if (getMode() === 'mysql') {
    await getPool().query('UPDATE users SET password_hash = ? WHERE id = ?', [passwordHash, userId]);
    return;
  }
  const db = readJsonDb();
  db.users.find((u) => u.id === userId).password_hash = passwordHash;
  writeJsonDb(db);
}

router.get('/lupa-sandi', guestOnly, (req, res) => {
  res.render('lupa-sandi', { error: null, sent: false, identifier: '' });
});

// Langkah 1: minta OTP
router.post('/lupa-sandi', guestOnly, limiter(), async (req, res, next) => {
  try {
    const identifier = String(req.body.identifier || '').trim();
    if (!identifier) {
      return res.status(400).render('lupa-sandi', {
        error: 'Email/NIP/NIM wajib diisi.',
        sent: false,
        identifier,
      });
    }

    const user = await findActiveUser(identifier);
    const otp = user ? createOtp(user.id) : null;
    if (otp) {
      // sengaja tanpa await, supaya waktu respons tidak membocorkan akun mana yang terdaftar
      sendOtpEmail(user.email, otp).catch((e) => console.error('[OTP] Gagal kirim:', e.message));
    }

    req.session.resetIdentifier = identifier;
    return res.redirect('/reset-sandi');
  } catch (err) {
    return next(err);
  }
});

// Langkah 2: masukkan OTP dan kata sandi baru
router.get('/reset-sandi', guestOnly, (req, res) => {
  if (!req.session.resetIdentifier) return res.redirect('/lupa-sandi');
  return res.render('reset-sandi', { error: null });
});

router.post('/reset-sandi', guestOnly, limiter(), async (req, res, next) => {
  try {
    const identifier = req.session.resetIdentifier;
    if (!identifier) return res.redirect('/lupa-sandi');

    const fail = (error) => res.status(400).render('reset-sandi', { error });
    const password = String(req.body.password || '');
    if (password.length < 6) return fail('Kata sandi minimal 6 karakter.');
    if (password !== String(req.body.confirm_password || '')) {
      return fail('Konfirmasi kata sandi tidak cocok.');
    }

    const user = await findActiveUser(identifier);
    if (!user || !consumeOtp(user.id, String(req.body.otp || '').trim())) {
      return fail('Kode OTP salah atau sudah tidak berlaku.');
    }

    await updatePassword(user.id, await bcrypt.hash(password, 10));
    delete req.session.resetIdentifier;

    return res.render('login', {
      error: null,
      success: 'Kata sandi berhasil diubah. Silakan masuk.',
      identifier,
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;