const BULAN_PENDEK = [
  'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
  'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des',
];

const BULAN_PANJANG = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

function formatRupiah(amount) {
  const num = Number(amount) || 0;
  return 'Rp. ' + Math.round(num).toLocaleString('id-ID');
}

function formatDateLong(dateInput) {
  if (!dateInput) return '-';
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return String(dateInput);
  const day = String(d.getDate()).padStart(2, '0');
  const month = BULAN_PANJANG[d.getMonth()];
  const year = d.getFullYear();
  return `${day} ${month} ${year}`;
}

function formatDateShort(dateInput) {
  if (!dateInput) return '-';
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return String(dateInput);
  const day = String(d.getDate()).padStart(2, '0');
  const month = BULAN_PENDEK[d.getMonth()];
  const year = d.getFullYear();
  return `${day} ${month} ${year}`;
}

function formatDateTime(dateInput) {
  if (!dateInput) return '-';
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return String(dateInput);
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
    chipClass: 'chip-neutral',
    actionLabel: 'Lanjutkan',
    description: 'Proposal masih disimpan sebagai draft oleh Pengurus Ormawa dan belum diajukan.',
  },
  menunggu_verifikasi: {
    label: 'Menunggu verifikasi',
    chipClass: 'chip-warning',
    actionLabel: 'Verifikasi',
    description: 'Proposal telah diajukan dan sedang menunggu pemeriksaan kelengkapan oleh Staff Keuangan.',
  },
  revisi_staff: {
    label: 'Perlu Revisi',
    chipClass: 'chip-partial',
    actionLabel: 'Revisi',
    description: 'Staff Keuangan meminta revisi pada proposal. Periksa catatan dan ajukan ulang.',
  },
  ditolak_staff: {
    label: 'Ditolak Staff',
    chipClass: 'chip-danger',
    actionLabel: 'Detail',
    description: 'Proposal ditolak pada tahap verifikasi administrasi oleh Staff Keuangan.',
  },
  menunggu_validasi: {
    label: 'Menunggu validasi',
    chipClass: 'chip-info',
    actionLabel: 'Validasi',
    description: 'Proposal telah lolos verifikasi Staff Keuangan dan sedang menunggu validasi RAB oleh Wakil Dekan.',
  },
  draft_keputusan: {
    label: 'Draft keputusan',
    chipClass: 'chip-info',
    actionLabel: 'Lanjutkan',
    description: 'Wakil Dekan telah menyimpan draft validasi RAB dan belum memfinalkannya.',
  },
  disetujui: {
    label: 'Disetujui',
    chipClass: 'chip-success',
    actionLabel: 'Detail',
    description: 'Proposal dan seluruh RAB disetujui oleh Wakil Dekan. Silakan unggah nota belanja setelah kegiatan.',
  },
  disetujui_sebagian: {
    label: 'Disetujui sebagian',
    chipClass: 'chip-partial',
    actionLabel: 'Detail',
    description: 'Proposal disetujui sebagian oleh Wakil Dekan. Silakan unggah nota belanja sesuai nominal yang disetujui.',
  },
  ditolak: {
    label: 'Ditolak',
    chipClass: 'chip-danger',
    actionLabel: 'Detail',
    description: 'Proposal ditolak oleh Wakil Dekan pada tahap validasi RAB.',
  },
};

const NOTA_STATUS_META = {
  belum_ljp: { label: 'Belum LPJ', chipClass: 'chip-warning' },
  menunggu: { label: 'Menunggu verifikasi', chipClass: 'chip-warning' },
  terverifikasi: { label: 'Terverifikasi', chipClass: 'chip-success' },
  revisi: { label: 'Perlu Revisi', chipClass: 'chip-partial' },
  ditolak: { label: 'Ditolak', chipClass: 'chip-danger' },
};

function getStatusMeta(status) {
  return STATUS_META[status] || {
    label: status,
    chipClass: 'chip-neutral',
    actionLabel: 'Detail',
    description: '-',
  };
}

function getNotaStatusMeta(status) {
  return NOTA_STATUS_META[status] || { label: status || '-', chipClass: 'chip-neutral' };
}

function getRoleDisplayName(role) {
  if (role === 'wakil_dekan') return 'Wakil Dekan';
  if (role === 'staff_keuangan') return 'Staff Keuangan';
  if (role === 'ormawa') return 'Pengurus Ormawa';
  if (role === 'sistem') return 'Sistem';
  return role || 'Pengguna';
}

module.exports = {
  formatRupiah,
  formatDate: formatDateLong,
  formatDateLong,
  formatDateShort,
  formatDateTime,
  getStatusMeta,
  getNotaStatusMeta,
  getRoleDisplayName,
};
