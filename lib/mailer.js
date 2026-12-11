// Pengiriman email OTP untuk fitur lupa kata sandi.
// Konfigurasi lewat .env (SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, MAIL_FROM).
// Jika SMTP_HOST kosong (mode pengembangan), kode OTP dicetak ke console server dan TIDAK dikirim.
const nodemailer = require('nodemailer');

let transporter = null;

function getTransporter() {
  if (!process.env.SMTP_HOST) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT) || 587,
      secure: String(process.env.SMTP_SECURE).toLowerCase() === 'true',
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '' } : undefined,
    });
  }
  return transporter;
}

async function sendOtpEmail({ to, nama, otp, expiresInMinutes }) {
  const tx = getTransporter();
  if (!tx) {
    console.log(`[OTP] SMTP belum dikonfigurasi. Kode OTP untuk ${to}: ${otp} (berlaku ${expiresInMinutes} menit)`);
    return { delivered: false };
  }
  await tx.sendMail({
    from: process.env.MAIL_FROM || process.env.SMTP_USER,
    to,
    subject: 'Kode OTP Reset Kata Sandi DanaOrmawa',
    text:
      `Halo ${nama},\n\n` +
      `Kode OTP untuk mengatur ulang kata sandi akun DanaOrmawa Anda: ${otp}\n` +
      `Kode berlaku ${expiresInMinutes} menit. Jangan bagikan kode ini kepada siapa pun.\n\n` +
      'Jika Anda tidak meminta reset kata sandi, abaikan email ini.',
  });
  return { delivered: true };
}

module.exports = { sendOtpEmail };
