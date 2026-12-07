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
  menunggu_validasi: { label: 'Menunggu validasi', chipClass: 'chip-warning', actionLabel: 'Validasi' },
  draft_keputusan: { label: 'Draft keputusan', chipClass: 'chip-info', actionLabel: 'Lanjutkan' },
  disetujui: { label: 'Disetujui', chipClass: 'chip-success', actionLabel: 'Detail' },
  disetujui_sebagian: { label: 'Disetujui sebagian', chipClass: 'chip-partial', actionLabel: 'Detail' },
  ditolak: { label: 'Ditolak', chipClass: 'chip-danger', actionLabel: 'Detail' },
};

function getStatusMeta(status) {
  return STATUS_META[status] || { label: status, chipClass: 'chip-neutral', actionLabel: 'Detail' };
}

module.exports = {
  formatRupiah,
  formatDateLong,
  formatDateShort,
  formatDateTime,
  getStatusMeta,
};
