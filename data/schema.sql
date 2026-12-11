-- Schema Database DanaOrmawa
CREATE DATABASE IF NOT EXISTS danaormawa CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE danaormawa;

CREATE TABLE IF NOT EXISTS ormawa (
  id INT AUTO_INCREMENT PRIMARY KEY,
  singkatan VARCHAR(32) NOT NULL,
  nama VARCHAR(150) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  nama VARCHAR(150) NOT NULL,
  email VARCHAR(150) NOT NULL UNIQUE,
  identifier VARCHAR(64) NOT NULL UNIQUE COMMENT 'NIP atau NIM',
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('ormawa', 'staff_keuangan', 'wakil_dekan', 'admin') NOT NULL,
  ormawa_id INT NULL,
  avatar_initials VARCHAR(8) NOT NULL DEFAULT 'US',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  reset_requested_at DATETIME NULL COMMENT 'Waktu permintaan reset sandi yang belum selesai',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_users_ormawa FOREIGN KEY (ormawa_id) REFERENCES ormawa(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS proposals (
  id INT AUTO_INCREMENT PRIMARY KEY,
  kode VARCHAR(64) NOT NULL,
  nama_kegiatan VARCHAR(200) NOT NULL,
  ormawa_id INT NOT NULL,
  pengaju_id INT NOT NULL,
  tanggal_pelaksanaan DATE NOT NULL,
  tanggal_pengajuan DATE NOT NULL,
  periode VARCHAR(64) NOT NULL DEFAULT 'Semester Ganjil 2026',
  deskripsi TEXT NULL,
  dokumen_pdf VARCHAR(255) NOT NULL DEFAULT '',
  dokumen_nama_asli VARCHAR(255) NOT NULL DEFAULT '',
  total_diajukan BIGINT NOT NULL DEFAULT 0,
  total_disetujui BIGINT NOT NULL DEFAULT 0,
  status ENUM(
    'draft_ormawa',
    'menunggu_verifikasi',
    'revisi_staff',
    'ditolak_staff',
    'menunggu_validasi',
    'draft_keputusan',
    'disetujui',
    'disetujui_sebagian',
    'ditolak'
  ) NOT NULL DEFAULT 'draft_ormawa',
  catatan_staff TEXT NULL,
  verified_by INT NULL,
  verified_at DATETIME NULL,
  validated_by INT NULL,
  draft_saved_at DATETIME NULL,
  finalized_at DATETIME NULL,
  last_reminded_at DATETIME NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_proposals_ormawa FOREIGN KEY (ormawa_id) REFERENCES ormawa(id),
  CONSTRAINT fk_proposals_pengaju FOREIGN KEY (pengaju_id) REFERENCES users(id),
  CONSTRAINT fk_proposals_verifier FOREIGN KEY (verified_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_proposals_validator FOREIGN KEY (validated_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS rab_items (
  id INT AUTO_INCREMENT PRIMARY KEY,
  proposal_id INT NOT NULL,
  komponen VARCHAR(150) NOT NULL,
  keterangan VARCHAR(255) NOT NULL,
  biaya_diajukan BIGINT NOT NULL DEFAULT 0,
  keputusan ENUM('pending', 'setuju', 'setuju_sebagian', 'tolak') NOT NULL DEFAULT 'pending',
  nominal_disetujui BIGINT NOT NULL DEFAULT 0,
  catatan_wd TEXT NULL,
  rekomendasi_keputusan_staff VARCHAR(24) NOT NULL DEFAULT 'pending',
  rekomendasi_nominal_staff BIGINT NOT NULL DEFAULT 0,
  catatan_staff_item TEXT NULL,
  urutan INT NOT NULL DEFAULT 1,
  CONSTRAINT fk_rab_proposal FOREIGN KEY (proposal_id) REFERENCES proposals(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS nota_belanja (
  id INT AUTO_INCREMENT PRIMARY KEY,
  proposal_id INT NOT NULL,
  komponen VARCHAR(150) NOT NULL DEFAULT '',
  file_pdf VARCHAR(255) NOT NULL,
  nama_file_asli VARCHAR(255) NULL,
  nominal_nota BIGINT NOT NULL DEFAULT 0,
  status ENUM('menunggu', 'terverifikasi', 'revisi', 'ditolak') NOT NULL DEFAULT 'menunggu',
  catatan_staff TEXT NULL,
  uploaded_at DATETIME NOT NULL,
  verified_at DATETIME NULL,
  CONSTRAINT fk_nota_proposal FOREIGN KEY (proposal_id) REFERENCES proposals(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  proposal_id INT NULL,
  user_id INT NULL,
  pengguna_label VARCHAR(120) NOT NULL,
  role_pengguna VARCHAR(40) NOT NULL,
  aktivitas VARCHAR(255) NOT NULL,
  tahap ENUM('Pengajuan', 'Verifikasi', 'Validasi', 'Nota', 'Sistem') NOT NULL,
  catatan TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_audit_proposal FOREIGN KEY (proposal_id) REFERENCES proposals(id) ON DELETE SET NULL,
  CONSTRAINT fk_audit_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NULL,
  role_target ENUM('ormawa', 'staff_keuangan', 'wakil_dekan', 'admin') NOT NULL,
  ormawa_id INT NULL COMMENT 'Jika diisi, hanya terlihat oleh pengurus ormawa ini',
  proposal_id INT NULL,
  pesan VARCHAR(500) NOT NULL,
  is_read TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_notif_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_notif_proposal FOREIGN KEY (proposal_id) REFERENCES proposals(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS settings (
  setting_key VARCHAR(64) NOT NULL PRIMARY KEY,
  setting_value VARCHAR(255) NOT NULL DEFAULT ''
);
