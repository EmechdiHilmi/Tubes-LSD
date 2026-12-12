const crypto = require('crypto');

const TTL_MS = 5 * 60 * 1000; // berlaku 5 menit
const COOLDOWN_MS = 60 * 1000; // jeda kirim ulang
const MAX_TRIES = 5;

// Disimpan di memori: hilang saat server restart, dan hanya cocok untuk 1 instance.
const store = new Map();

const hash = (otp) => crypto.createHash('sha256').update(String(otp)).digest();

// Mengembalikan kode baru, atau null kalau masih dalam masa jeda.
function createOtp(userId) {
  const old = store.get(userId);
  if (old && Date.now() - old.createdAt < COOLDOWN_MS) return null;

  const otp = String(crypto.randomInt(100000, 1000000));
  store.set(userId, { hash: hash(otp), createdAt: Date.now(), tries: 0 });
  return otp;
}

// Kode yang benar langsung dihapus, jadi hanya bisa dipakai sekali.
function consumeOtp(userId, otp) {
  const data = store.get(userId);
  if (!data) return false;

  if (Date.now() - data.createdAt > TTL_MS || data.tries >= MAX_TRIES) return false;

  if (!crypto.timingSafeEqual(data.hash, hash(otp))) {
    data.tries += 1;
    return false;
  }

  store.delete(userId);
  return true;
}

module.exports = { createOtp, consumeOtp };