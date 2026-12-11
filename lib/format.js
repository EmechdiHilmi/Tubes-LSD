const BULAN_PENDEK = [
  'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
  'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des',
];

const BULAN_PANJANG = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

// Mengubah input tanggal menjadi Date. String "YYYY-MM-DD" diperlakukan sebagai tanggal LOKAL
// (bukan UTC) agar tidak bergeser sehari pada zona waktu tertentu.
function parseDate(dateInput) {
  if (!dateInput) return null;
  if (dateInput instanceof Date) return Number.isNaN(dateInput.getTime()) ? null : dateInput;
  const str = String(dateInput);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str);
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(str);
  return Number.isNaN(d.getTime()) ? null : d;
}

// Nilai untuk <input type="date"> (YYYY-MM-DD), baik dari string maupun objek Date (MySQL DATE).
function toDateInput(dateInput) {
  const d = parseDate(dateInput);
  if (!d) return '';
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

// Kode singkat kegiatan tidak memakai kurung siku.
function cleanKode(kode) {
  return String(kode || '').replace(/[[\]]/g, '').trim();
}

function formatNumber(amount) {
  return Math.round(Number(amount) || 0).toLocaleString('id-ID');
}

function formatRupiah(amount) {
  const num = Number(amount) || 0;
  return 'Rp. ' + Math.round(num).toLocaleString('id-ID');
}

function formatDateLong(dateInput) {
  if (!dateInput) return '-';
  const d = parseDate(dateInput);
  if (!d) return String(dateInput);
  const day = String(d.getDate()).padStart(2, '0');
  const month = BULAN_PANJANG[d.getMonth()];
  const year = d.getFullYear();
  return `${day} ${month} ${year}`;
}

function formatDateShort(dateInput) {
  if (!dateInput) return '-';
  const d = parseDate(dateInput);
  if (!d) return String(dateInput);
  const day = String(d.getDate()).padStart(2, '0');
  const month = BULAN_PENDEK[d.getMonth()];
  const year = d.getFullYear();
  return `${day} ${month} ${year}`;
}

function formatDateTime(dateInput) {
  if (!dateInput) return '-';
  const d = parseDate(dateInput);
  if (!d) return String(dateInput);
  const day = String(d.getDate()).padStart(2, '0');
  const month = BULAN_PENDEK[d.getMonth()];
  const year = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${day} ${month} ${year}, ${hh}:${mm}`;
}

const STATUS_META = {
  draft_ormawa: {
    label: 'Draft',
    chipClass: 'chip-draft',
    actionLabel: 'Lanjutkan',
    description: 'Proposal masih berupa draft. Lengkapi data dan dokumen, lalu ajukan untuk diverifikasi Staff Keuangan.',
  },
  menunggu_verifikasi: {
    label: 'Menunggu verifikasi',
    chipClass: 'chip-warning',
    actionLabel: 'Verifikasi',
    description: 'Proposal telah diajukan dan sedang menunggu verifikasi dokumen oleh Staff Keuangan.',
  },
  revisi_staff: {
    label: 'Perlu revisi',
    chipClass: 'chip-danger',
    actionLabel: 'Revisi',
    description: 'Staff Keuangan meminta perbaikan. Periksa catatan di bawah, perbaiki proposal, lalu ajukan ulang.',
  },
  ditolak_staff: {
    label: 'Ditolak Staff Keuangan',
    chipClass: 'chip-danger',
    actionLabel: 'Detail',
    description: 'Proposal ditolak pada tahap verifikasi dokumen oleh Staff Keuangan.',
  },
  menunggu_validasi: {
    label: 'Menunggu validasi',
    chipClass: 'chip-warning',
    actionLabel: 'Validasi',
    description: 'Dokumen telah diverifikasi Staff Keuangan dan menunggu validasi RAB oleh Wakil Dekan.',
  },
  draft_keputusan: {
    label: 'Draft keputusan',
    chipClass: 'chip-info',
    actionLabel: 'Lanjutkan',
    description: 'Wakil Dekan sedang menyusun keputusan validasi RAB.',
  },
  disetujui: {
    label: 'Disetujui',
    chipClass: 'chip-success',
    actionLabel: 'Detail',
    description: 'Seluruh komponen RAB disetujui Wakil Dekan. Anda dapat mengunggah nota belanja setelah kegiatan.',
  },
  disetujui_sebagian: {
    label: 'Disetujui sebagian',
    chipClass: 'chip-partial',
    actionLabel: 'Detail',
    description: 'Sebagian komponen RAB disetujui Wakil Dekan. Nota belanja hanya untuk komponen yang disetujui.',
  },
  ditolak: {
    label: 'Ditolak',
    chipClass: 'chip-danger',
    actionLabel: 'Detail',
    description: 'Proposal ditolak oleh Wakil Dekan pada tahap validasi RAB.',
  },
};

// Label status dari sudut pandang Staff Keuangan (supaya jelas siapa yang harus bertindak).
const STAFF_STATUS_LABEL = {
  menunggu_verifikasi: 'Perlu verifikasi',
  revisi_staff: 'Menunggu revisi Ormawa',
  menunggu_validasi: 'Menunggu Wakil Dekan',
  draft_keputusan: 'Diproses Wakil Dekan',
};

// Label status dari sudut pandang Wakil Dekan.
const WD_STATUS_LABEL = {
  menunggu_validasi: 'Perlu validasi',
};

function getStatusMeta(status, role) {
  const base = STATUS_META[status] || { label: status, chipClass: 'chip-neutral', actionLabel: 'Detail', description: '' };
  if (role === 'staff_keuangan' && STAFF_STATUS_LABEL[status]) {
    return { ...base, label: STAFF_STATUS_LABEL[status] };
  }
  if (role === 'wakil_dekan' && WD_STATUS_LABEL[status]) {
    return { ...base, label: WD_STATUS_LABEL[status] };
  }
  return base;
}

const NOTA_STATUS_META = {
  belum: { label: 'Belum diunggah', chipClass: 'chip-neutral' },
  menunggu: { label: 'Menunggu verifikasi', chipClass: 'chip-warning' },
  terverifikasi: { label: 'Terverifikasi', chipClass: 'chip-success' },
  revisi: { label: 'Perlu revisi', chipClass: 'chip-partial' },
  ditolak: { label: 'Ditolak', chipClass: 'chip-danger' },
};

const STAFF_NOTA_STATUS_LABEL = {
  menunggu: 'Perlu verifikasi',
  revisi: 'Menunggu revisi Ormawa',
};

function getNotaStatusMeta(status, role) {
  const base = NOTA_STATUS_META[status] || NOTA_STATUS_META.belum;
  if (role === 'staff_keuangan' && STAFF_NOTA_STATUS_LABEL[status]) {
    return { ...base, label: STAFF_NOTA_STATUS_LABEL[status] };
  }
  return base;
}

const ROLE_NAMES = {
  ormawa: 'Pengurus Ormawa',
  staff_keuangan: 'Staff Keuangan',
  wakil_dekan: 'Wakil Dekan',
  admin: 'Admin',
};

function getRoleDisplayName(role) {
  return ROLE_NAMES[role] || role;
}

module.exports = {
  parseDate,
  toDateInput,
  cleanKode,
  formatNumber,
  getNotaStatusMeta,
  getRoleDisplayName,
  formatRupiah,
  formatDateLong,
  formatDateShort,
  formatDateTime,
  getStatusMeta,
};
