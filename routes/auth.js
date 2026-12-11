const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const {
  getUserByIdentifier,
  findActiveUserForReset,
  recordPasswordResetRequest,
  resetPasswordWithOtp,
} = require('../lib/store');
const mailer = require('../lib/mailer');
const { getHomePathForRole, requireAuth, ROLE_BASE_PATH } = require('../lib/authMiddleware');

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
    success: req.query.reset === 'ok' ? 'Kata sandi berhasil diubah. Silakan masuk dengan kata sandi baru.' : null,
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

/* Registrasi mandiri dinonaktifkan: seluruh akun dibuat oleh Admin. */
router.get('/register', (_req, res) => res.redirect('/login'));
router.post('/register', (_req, res) => res.redirect('/login'));

/* ------------------------------ Lupa kata sandi (OTP) ------------------------------ */
// Alur: (1) masukkan email/NIP/NIM -> kode OTP 6 digit dikirim ke email terdaftar,
//       (2) masukkan OTP + kata sandi baru. Status OTP disimpan di sesi peramban yang meminta.
const OTP_TTL_MINUTES = 10;
const OTP_MAX_ATTEMPTS = 5;
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
const lastOtpSentAt = new Map(); // userId -> waktu kirim terakhir (batasi spam email)

function hashOtp(otp, userId) {
  const secret = process.env.SESSION_SECRET || 'danaormawa_dev_secret_key_2026';
  return crypto.createHash('sha256').update(`${secret}:${userId}:${otp}`).digest('hex');
}

function safeEqualHex(a, b) {
  const ba = Buffer.from(String(a), 'hex');
  const bb = Buffer.from(String(b), 'hex');
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

router.get('/lupa-sandi', (req, res) => {
  if (req.session && req.session.user) return res.redirect(getHomePathForRole(req.session.user.role));
  return res.render('lupa-sandi', { error: null, identifier: '' });
});

router.post('/lupa-sandi', async (req, res, next) => {
  try {
    if (req.session && req.session.user) return res.redirect(getHomePathForRole(req.session.user.role));
    const identifier = String(req.body.identifier || '').trim();
    let user;
    try {
      user = await findActiveUserForReset(identifier);
    } catch (err) {
      if (err.statusCode === 400) return res.status(400).render('lupa-sandi', { error: err.message, identifier });
      throw err;
    }

    // Respons selalu sama untuk akun terdaftar / tidak terdaftar agar akun tidak dapat ditebak.
    const state = { userId: user ? user.id : null, otpHash: null, expiresAt: 0, attempts: 0 };
    const last = user ? lastOtpSentAt.get(user.id) || 0 : 0;
    if (user && Date.now() - last >= OTP_RESEND_COOLDOWN_MS) {
      const otp = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
      state.otpHash = hashOtp(otp, user.id);
      state.expiresAt = Date.now() + OTP_TTL_MINUTES * 60 * 1000;
      lastOtpSentAt.set(user.id, Date.now());
      await recordPasswordResetRequest(user);
      try {
        await mailer.sendOtpEmail({ to: user.email, nama: user.nama, otp, expiresInMinutes: OTP_TTL_MINUTES });
      } catch (mailErr) {
        console.error('[OTP] Gagal mengirim email:', mailErr.message);
      }
    } else if (user && req.session.pwReset && req.session.pwReset.userId === user.id) {
      // Masih dalam masa tunggu kirim ulang: pakai OTP yang sudah dikirim sebelumnya.
      Object.assign(state, req.session.pwReset);
    }
    req.session.pwReset = state;
    return res.redirect('/lupa-sandi/verifikasi');
  } catch (err) {
    return next(err);
  }
});

router.get('/lupa-sandi/verifikasi', (req, res) => {
  if (req.session && req.session.user) return res.redirect(getHomePathForRole(req.session.user.role));
  if (!req.session.pwReset) return res.redirect('/lupa-sandi');
  return res.render('lupa-sandi-otp', { error: null, ttl: OTP_TTL_MINUTES });
});

router.post('/lupa-sandi/verifikasi', async (req, res, next) => {
  try {
    if (req.session && req.session.user) return res.redirect(getHomePathForRole(req.session.user.role));
    const state = req.session.pwReset;
    if (!state) return res.redirect('/lupa-sandi');

    const fail = (message, status = 400) => res.status(status).render('lupa-sandi-otp', { error: message, ttl: OTP_TTL_MINUTES });
    const otp = String(req.body.otp || '').replace(/\s+/g, '');
    const newPassword = String(req.body.new_password || '');
    const confirm = String(req.body.confirm_password || '');

    if (!/^\d{6}$/.test(otp)) return fail('Masukkan kode OTP 6 digit.');
    if (newPassword.length < 8) return fail('Kata sandi baru minimal 8 karakter.');
    if (newPassword !== confirm) return fail('Konfirmasi kata sandi tidak cocok.');

    state.attempts = (state.attempts || 0) + 1;
    const valid = state.userId && state.otpHash && Date.now() <= state.expiresAt
      && state.attempts <= OTP_MAX_ATTEMPTS
      && safeEqualHex(hashOtp(otp, state.userId), state.otpHash);
    if (!valid) {
      if (state.attempts >= OTP_MAX_ATTEMPTS) {
        delete req.session.pwReset;
        return res.status(400).render('lupa-sandi', { error: 'Terlalu banyak percobaan. Silakan minta kode OTP baru.', identifier: '' });
      }
      req.session.pwReset = state;
      return fail('Kode OTP tidak valid atau sudah kedaluwarsa.');
    }

    await resetPasswordWithOtp(state.userId, await bcrypt.hash(newPassword, 10));
    delete req.session.pwReset;
    return res.redirect('/login?reset=ok');
  } catch (err) {
    return next(err);
  }
});

/* ------------------------------ Ubah kata sandi ------------------------------ */
router.get('/ubah-sandi', requireAuth, (req, res) => {
  // Bagi Pengurus Ormawa, ubah kata sandi adalah fitur di Dashboard.
  if (req.session.user.role === 'ormawa') return res.redirect(`${ROLE_BASE_PATH.ormawa}/dashboard`);
  return res.render('ubah-sandi', { error: null, success: null });
});

router.post('/ubah-sandi', requireAuth, async (req, res, next) => {
  // Form di Dashboard Ormawa mengirim from=dashboard; hasilnya ditampilkan kembali di Dashboard.
  const fromDashboard = req.body.from === 'dashboard' && req.session.user.role === 'ormawa';
  const back = (status, error, success) => {
    if (fromDashboard) {
      const q = error ? `pwError=${encodeURIComponent(error)}` : 'pwSaved=1';
      return res.redirect(`${ROLE_BASE_PATH.ormawa}/dashboard?${q}`);
    }
    return res.status(status).render('ubah-sandi', { error, success });
  };
  try {
    const { current_password, new_password, confirm_password } = req.body;
    if (String(new_password || '').length < 8) return back(400, 'Kata sandi baru minimal 8 karakter.', null);
    if (String(new_password) !== String(confirm_password || '')) return back(400, 'Konfirmasi kata sandi tidak cocok.', null);
    const { changeOwnPassword } = require('../lib/store');
    await changeOwnPassword(req.session.user, current_password, await bcrypt.hash(String(new_password), 10));
    return back(200, null, 'Kata sandi berhasil diubah.');
  } catch (err) {
    if (err.statusCode === 400 || err.statusCode === 401) return back(err.statusCode, err.message, null);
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
