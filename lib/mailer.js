// Pengiriman email OTP untuk fitur lupa kata sandi, lewat API HTTPS Brevo
// (Railway Free/Trial/Hobby memblokir SMTP).
// Konfigurasi lewat .env: BREVO_API_KEY, MAIL_FROM.
// Jika BREVO_API_KEY kosong (mode pengembangan), kode OTP dicetak ke console server.

const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const otpHtml = (nama, otp, menit) => `
<div style="background:#f3f4f6;padding:32px 16px;font-family:Arial,Helvetica,sans-serif;color:#111827;">
  <div style="max-width:440px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
    <div style="background:#1e3a8a;color:#ffffff;padding:20px 24px;">
      <div style="font-size:20px;font-weight:bold;">DanaOrmawa</div>
      <div style="font-size:13px;margin-top:4px;">Keamanan Akun</div>
    </div>
    <div style="padding:24px;">
      <h2 style="margin:0 0 12px;font-size:18px;">Permintaan Reset Kata Sandi</h2>
      <p style="margin:0 0 16px;font-size:14px;line-height:1.6;">Halo ${esc(nama)}, gunakan kode OTP berikut untuk mengatur ulang kata sandi kamu:</p>
      <div style="background:#eff6ff;border:2px dashed #1e3a8a;border-radius:8px;padding:16px;text-align:center;font-size:32px;font-weight:bold;letter-spacing:8px;color:#1e3a8a;">${otp}</div>
      <p style="margin:12px 0 20px;font-size:13px;text-align:center;color:#6b7280;">Berlaku selama <b>${menit} menit</b></p>
      <div style="background:#fef2f2;border-left:4px solid #dc2626;padding:12px 14px;font-size:13px;line-height:1.6;">
        <b style="color:#b91c1c;">PENTING:</b> Jangan bagikan kode ini kepada siapa pun, termasuk yang mengaku sebagai Admin.
      </div>
      <p style="margin:20px 0 0;font-size:12px;line-height:1.6;color:#6b7280;">Jika kamu tidak meminta reset kata sandi, abaikan email ini. Kata sandi kamu tidak berubah.</p>
    </div>
  </div>
</div>`;

async function sendOtpEmail({ to, nama, otp, expiresInMinutes }) {
  if (!process.env.BREVO_API_KEY) {
    console.log(`[OTP] Brevo belum dikonfigurasi. Kode OTP untuk ${to}: ${otp} (berlaku ${expiresInMinutes} menit)`);
    return { delivered: false };
  }

  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': process.env.BREVO_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sender: { name: 'DanaOrmawa Security', email: process.env.MAIL_FROM },
      to: [{ email: to }],
      subject: '[PENTING] Kode OTP Reset Kata Sandi DanaOrmawa',
      htmlContent: otpHtml(nama, otp, expiresInMinutes),
      textContent: `Halo ${nama}, kode OTP reset kata sandi kamu: ${otp}. Berlaku ${expiresInMinutes} menit. Jangan bagikan ke siapa pun.`,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Brevo ${res.status}: ${await res.text()}`);
  return { delivered: true };
}

module.exports = { sendOtpEmail };