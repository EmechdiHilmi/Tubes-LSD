const bcrypt = require('bcrypt');

// Data awal (dummy) DanaOrmawa.
//
// Aturan konsistensi data:
//  - ID berurutan tanpa celah di setiap tabel.
//  - Setiap pengajuan (proposal) diajukan oleh akun Pengurus dari ormawa yang sama
//    (pengaju_id = akun milik ormawa_id proposal tersebut).
//  - Kode singkat kegiatan TANPA kurung siku.
//  - total_diajukan / total_disetujui selalu dihitung dari item RAB.
//  - Nota belanja mengacu pada komponen RAB yang disetujui dan file nota-nya sendiri
//    (bukan file proposal).
//  - Audit log & notifikasi dibangkitkan dari data di atas, diurutkan kronologis,
//    lalu diberi ID berurutan.

const AUDIT_LABEL = {
  ormawa: 'Pengurus Ormawa',
  staff_keuangan: 'Staff Keuangan',
  wakil_dekan: 'Wakil Dekan',
  admin: 'Admin',
};

async function createDemoSeedData() {
  const defaultPasswordHash = await bcrypt.hash('password123', 10);

  const ormawa = [
    { id: 1, singkatan: 'BEM FTI', nama: 'BEM Fakultas Teknologi Informasi' },
    { id: 2, singkatan: 'HMSI', nama: 'Himpunan Mahasiswa Sistem Informasi' },
    { id: 3, singkatan: 'UKM Seni', nama: 'Unit Kegiatan Mahasiswa Seni' },
    { id: 4, singkatan: 'HMIF', nama: 'Himpunan Mahasiswa Informatika' },
    { id: 5, singkatan: 'HMTI', nama: 'Himpunan Mahasiswa Teknik Industri' },
  ];

  const mkUser = (id, nama, email, identifier, role, ormawa_id, avatar_initials) => ({
    id, nama, email, identifier,
    password_hash: defaultPasswordHash,
    role, ormawa_id, avatar_initials,
    is_active: 1,
  });

  // ID 1-3 = akun internal fakultas, ID 4-8 = satu akun pengurus per ormawa (ID = ormawa_id + 3).
  const users = [
    mkUser(1, 'Dr. Hendra Wijaya, M.T.', 'wakildekan@kampus.ac.id', '197804152005011001', 'wakil_dekan', null, 'WD'),
    mkUser(2, 'Siti Rahmawati, S.E.', 'keuangan@kampus.ac.id', '198906202014022003', 'staff_keuangan', null, 'SK'),
    mkUser(3, 'Administrator', 'admin@kampus.ac.id', '199201152018011001', 'admin', null, 'AD'),
    mkUser(4, 'Ahmad Fauzan', 'bemfti@ormawa.ac.id', '2111521001', 'ormawa', 1, 'AF'),
    mkUser(5, 'Rina Maharani', 'hmsi@ormawa.ac.id', '2111522002', 'ormawa', 2, 'RM'),
    mkUser(6, 'Dimas Pratama', 'ukmseni@ormawa.ac.id', '2111523003', 'ormawa', 3, 'DP'),
    mkUser(7, 'Nabila Putri', 'hmif@ormawa.ac.id', '2111524004', 'ormawa', 4, 'NP'),
    mkUser(8, 'Rizky Ramadhan', 'hmti@ormawa.ac.id', '2111525005', 'ormawa', 5, 'RR'),
  ];
  const pengajuOf = (ormawaId) => ormawaId + 3;

  // ---- RAB per proposal: [komponen, keterangan, biaya, keputusan, nominal_disetujui, catatan_wd]
  // Untuk proposal yang belum divalidasi, keputusan = 'pending' dan nominal = biaya.
  const rabByProposal = {
    1: [
      ['Konsumsi', '100 x Rp. 25.000', 2500000],
      ['Sound System', '1 Hari', 500000],
      ['Gedung', '1 Hari', 1500000],
    ],
    2: [
      ['Konsumsi Peserta', '150 x Rp. 25.000', 3750000],
      ['Modul & ATK', '150 Paket x Rp. 12.000', 1800000],
      ['Honor Pemateri', '2 Sesi x Rp. 800.000', 1600000],
    ],
    3: [
      ['Panggung & Lighting', 'Paket 1 Malam', 4500000],
      ['Dekorasi & Backdrop', '1 Set', 2400000],
      ['Konsumsi Panitia', '60 x Rp. 25.000', 1500000],
    ],
    4: [
      ['Honorarium Narasumber', '2 Praktisi x Rp. 1.250.000', 2500000],
      ['Sertifikat & Souvenir', '80 x Rp. 15.000', 1200000],
      ['Konsumsi Peserta', '75 x Rp. 20.000', 1500000],
    ],
    5: [
      ['Sewa Booth Pameran', '10 Booth x Rp. 500.000', 5000000, 'setuju', 5000000, 'Disetujui sesuai kebutuhan pameran'],
      ['Sound & Multimedia', '2 Hari', 3300000, 'setuju_sebagian', 2800000, 'Gunakan proyektor fakultas untuk menghemat biaya'],
      ['Tenda VIP Tamu', '1 Unit', 2000000, 'tolak', 0, 'Acara menggunakan aula tertutup'],
    ],
    6: [
      ['Honorarium Pembicara', '2 Orang x Rp. 1.500.000', 3000000, 'setuju', 3000000, 'Sesuai standar honorarium nasional'],
      ['Konsumsi & Coffee Break', '120 x Rp. 20.000', 2400000, 'setuju', 2400000, ''],
      ['Publikasi & Spanduk', '1 Paket', 800000, 'setuju', 800000, ''],
    ],
    7: [
      ['Konsumsi Relawan', '80 x Rp. 20.000', 1600000, 'setuju', 1600000, ''],
      ['Peralatan Kebersihan', '1 Paket Lengkap', 1850000, 'setuju_sebagian', 1350000, 'Sebagian alat sudah tersedia di gudang fakultas'],
    ],
    8: [
      ['Hadiah Pemenang', 'Juara 1, 2, 3', 5000000, 'setuju', 5000000, ''],
      ['Konsumsi & Jaringan', '100 Peserta', 3000000, 'setuju', 3000000, ''],
    ],
    9: [
      ['Perlengkapan Acara', '1 Paket', 3000000, 'setuju', 3000000, ''],
      ['Konsumsi Undangan', '100 x Rp. 25.000', 2500000, 'setuju', 2500000, ''],
    ],
    10: [
      ['Hadiah Lomba', '3 Kategori', 2600000, 'setuju_sebagian', 2000000, 'Disesuaikan pagu kompetisi fakultas'],
      ['Cetak & Publikasi', '1 Paket', 1500000, 'setuju', 1500000, ''],
    ],
    11: [
      ['Transportasi Bus', '1 Unit PP', 3200000, 'setuju', 3200000, ''],
      ['Konsumsi & Cinderamata', '40 Orang', 1600000, 'setuju', 1600000, ''],
    ],
    12: [
      ['Sertifikasi & Modul', '60 Peserta', 2400000, 'setuju', 2400000, ''],
      ['Honorarium Trainer', '1 Hari', 1500000, 'setuju', 1500000, ''],
    ],
    13: [
      ['Paket Sembako', '70 Paket x Rp. 40.000', 2800000, 'tolak', 0, 'Bantuan sembako tidak termasuk pos dana kemahasiswaan'],
    ],
    14: [
      ['Sewa Lapangan & Wasit', '2 Hari', 2200000, 'tolak', 0, 'Jadwal bertepatan dengan minggu UTS fakultas'],
      ['Piala & Medali', '1 Set', 1000000, 'tolak', 0, 'Mengikuti penolakan kegiatan utama'],
    ],
    15: [
      ['Konsumsi Lomba', '100 Peserta', 4000000],
    ],
    16: [
      ['Dekorasi Stand', '10 Stand', 5000000],
    ],
  };

  // ---- Proposal: tanpa total (dihitung dari RAB)
  const P = (id, kode, nama_kegiatan, ormawa_id, tgl_laksana, tgl_ajuan, periode, pdf, pdfAsli, status, extra) => ({
    id, kode, nama_kegiatan, ormawa_id,
    pengaju_id: pengajuOf(ormawa_id),
    tanggal_pelaksanaan: tgl_laksana,
    tanggal_pengajuan: tgl_ajuan,
    periode,
    dokumen_pdf: `/uploads/proposals/${pdf}`,
    dokumen_nama_asli: pdfAsli,
    status,
    deskripsi: '',
    catatan_staff: null,
    verified_by: null,
    verified_at: null,
    validated_by: null,
    draft_saved_at: null,
    finalized_at: null,
    last_reminded_at: null,
    ...extra,
  });

  const GANJIL = 'Semester Ganjil 2026';
  const GENAP = 'Semester Genap 2026';

  const proposalsRaw = [
    // --- Menunggu Validasi (sudah diverifikasi Staff Keuangan)
    P(1, 'LKMM-TD', 'LKMM Tingkat Dasar', 1, '2026-12-14', '2026-11-12', GANJIL, 'proposal_lkmm-td.pdf', 'proposal_lkmm-td.pdf', 'menunggu_validasi', {
      deskripsi: 'Latihan Keterampilan Manajemen Mahasiswa tingkat dasar bagi pengurus dan anggota baru BEM FTI.',
      catatan_staff: 'Dokumen proposal lengkap. Mohon tinjau komponen Sound System dan Gedung sebelum memutuskan.',
      verified_by: 2, verified_at: '2026-11-22T15:30:00',
    }),
    P(2, 'Kaderisasi', 'Pelatihan Kaderisasi HMSI', 2, '2026-12-18', '2026-11-10', GANJIL, 'proposal_kaderisasi.pdf', 'proposal_kaderisasi.pdf', 'menunggu_validasi', {
      deskripsi: 'Pelatihan kaderisasi bagi calon pengurus HMSI periode berikutnya.',
      catatan_staff: 'Revisi dokumen telah diperbaiki oleh HMSI dan dinyatakan lengkap.',
      verified_by: 2, verified_at: '2026-11-22T14:15:00',
    }),
    P(3, 'Pentas-Seni', 'Malam Apresiasi Seni Mahasiswa', 3, '2026-12-20', '2026-11-08', GANJIL, 'proposal_pentas-seni.pdf', 'proposal_pentas-seni.pdf', 'menunggu_validasi', {
      deskripsi: 'Pagelaran seni akhir semester yang menampilkan karya mahasiswa.',
      catatan_staff: 'Kelengkapan administrasi sesuai. Perlu validasi anggaran panggung & lighting.',
      verified_by: 2, verified_at: '2026-11-21T11:00:00',
    }),
    P(4, 'Workshop-UIUX', 'Workshop UI/UX Design Sprint', 4, '2026-12-10', '2026-11-06', GANJIL, 'proposal_workshop-uiux.pdf', 'proposal_workshop-uiux.pdf', 'menunggu_validasi', {
      deskripsi: 'Workshop dua hari tentang metode design sprint untuk mahasiswa Informatika.',
      catatan_staff: 'Surat undangan pemateri & rincian honorarium sudah terlampir.',
      verified_by: 2, verified_at: '2026-11-20T16:10:00',
    }),
    // --- Draft Keputusan Wakil Dekan
    P(5, 'Festival-Inovasi', 'Festival Inovasi Mahasiswa', 3, '2026-12-05', '2026-11-05', GANJIL, 'proposal_kegiatan-a.pdf', 'proposal_festival-inovasi.pdf', 'draft_keputusan', {
      deskripsi: 'Pameran dan festival inovasi karya mahasiswa lintas program studi.',
      catatan_staff: 'Dokumen valid. Mohon review item sewa tenda pameran.',
      verified_by: 2, verified_at: '2026-11-19T10:20:00', validated_by: 1, draft_saved_at: '2026-11-21T16:40:00',
    }),
    // --- Disetujui / Disetujui Sebagian
    P(6, 'Semnas-AI', 'Seminar Nasional Teknologi AI', 4, '2026-11-25', '2026-10-28', GANJIL, 'proposal_seminar-nasional.pdf', 'proposal_seminar-nasional.pdf', 'disetujui', {
      deskripsi: 'Seminar nasional tentang perkembangan teknologi kecerdasan buatan.',
      catatan_staff: 'Seluruh dokumen dan RAB sesuai standar pembiayaan fakultas.',
      verified_by: 2, verified_at: '2026-11-15T09:45:00', validated_by: 1, finalized_at: '2026-11-20T11:30:00',
    }),
    P(7, 'Bakti-Kampus', 'Bakti Kampus BEM FTI', 1, '2026-09-12', '2026-08-08', GANJIL, 'proposal_kegiatan-b.pdf', 'proposal_bakti-kampus.pdf', 'disetujui_sebagian', {
      deskripsi: 'Kegiatan kerja bakti dan penghijauan lingkungan kampus.',
      catatan_staff: 'Proposal lengkap, pengadaan alat kebersihan mohon disesuaikan.',
      verified_by: 2, verified_at: '2026-08-14T10:15:00', validated_by: 1, finalized_at: '2026-08-18T11:20:00',
    }),
    P(8, 'Hackathon-FTI', 'FTI Hackathon 2026', 4, '2026-10-15', '2026-09-20', GANJIL, 'proposal_hackathon.pdf', 'proposal_hackathon.pdf', 'disetujui', {
      deskripsi: 'Kompetisi pemrograman 24 jam tingkat fakultas.',
      catatan_staff: 'RAB sudah diverifikasi dan disetujui tanpa catatan.',
      verified_by: 2, verified_at: '2026-09-25T13:00:00', validated_by: 1, finalized_at: '2026-09-28T15:10:00',
    }),
    P(9, 'Dies-Natalis', 'Dies Natalis Fakultas', 1, '2026-10-08', '2026-09-15', GANJIL, 'proposal_dies-natalis.pdf', 'proposal_dies-natalis.pdf', 'disetujui', {
      deskripsi: 'Rangkaian perayaan Dies Natalis fakultas.',
      catatan_staff: 'Terverifikasi lengkap.',
      verified_by: 2, verified_at: '2026-09-18T09:20:00', validated_by: 1, finalized_at: '2026-09-20T14:00:00',
    }),
    P(10, 'Lomba-Desain', 'Kompetisi Poster & Ilustrasi', 3, '2026-09-28', '2026-09-02', GANJIL, 'proposal_lomba-desain.pdf', 'proposal_lomba-desain.pdf', 'disetujui_sebagian', {
      deskripsi: 'Lomba desain poster dan ilustrasi digital tingkat universitas.',
      catatan_staff: 'Verifikasi selesai. Nominal hadiah agar disesuaikan pagu lomba.',
      verified_by: 2, verified_at: '2026-09-05T11:30:00', validated_by: 1, finalized_at: '2026-09-07T10:15:00',
    }),
    P(11, 'Studi-Banding', 'Studi Banding HMSI ke ITB', 2, '2026-05-20', '2026-04-18', GENAP, 'proposal_studi-banding.pdf', 'proposal_studi-banding.pdf', 'disetujui', {
      deskripsi: 'Kunjungan studi banding pengelolaan himpunan ke ITB.',
      catatan_staff: 'Surat balasan instansi tujuan telah dilampirkan.',
      verified_by: 2, verified_at: '2026-04-21T14:00:00', validated_by: 1, finalized_at: '2026-04-24T09:40:00',
    }),
    P(12, 'Pelatihan-Lean', 'Pelatihan Lean Manufacturing', 5, '2026-05-10', '2026-04-04', GENAP, 'proposal_pelatihan-lean.pdf', 'proposal_pelatihan-lean.pdf', 'disetujui', {
      deskripsi: 'Pelatihan dan sertifikasi dasar Lean Manufacturing.',
      catatan_staff: 'Dokumen & rincian RAB valid.',
      verified_by: 2, verified_at: '2026-04-08T10:00:00', validated_by: 1, finalized_at: '2026-04-10T16:20:00',
    }),
    // --- Ditolak Wakil Dekan
    P(13, 'Baksos-HMTI', 'Bakti Sosial HMTI', 5, '2026-08-18', '2026-07-15', GANJIL, 'proposal_bakti-sosial.pdf', 'proposal_bakti-sosial.pdf', 'ditolak', {
      deskripsi: 'Penyaluran bantuan sembako untuk warga sekitar kampus.',
      catatan_staff: 'Mohon tinjau relevansi belanja sembako dari pos dana kemahasiswaan.',
      verified_by: 2, verified_at: '2026-07-18T11:40:00', validated_by: 1, finalized_at: '2026-07-20T15:05:00',
    }),
    P(14, 'Futsal-Angkatan', 'Turnamen Futsal Antar Angkatan', 1, '2026-04-25', '2026-03-10', GENAP, 'proposal_turnamen-futsal.pdf', 'proposal_turnamen-futsal.pdf', 'ditolak', {
      deskripsi: 'Turnamen futsal untuk mempererat hubungan antar angkatan.',
      catatan_staff: 'Dokumen lengkap, namun kegiatan berdekatan dengan jadwal UTS.',
      verified_by: 2, verified_at: '2026-03-14T13:15:00', validated_by: 1, finalized_at: '2026-03-16T10:30:00',
    }),
    // --- Belum sampai ke Wakil Dekan (FR-12: tidak boleh tampil di Wakil Dekan)
    P(15, 'Pekan-Ilmiah', 'Pekan Ilmiah Mahasiswa HMSI', 2, '2026-12-22', '2026-11-23', GANJIL, 'proposal_pekan-ilmiah.pdf', 'proposal_pekan-ilmiah.pdf', 'menunggu_verifikasi', {
      deskripsi: 'Pekan lomba karya ilmiah mahasiswa Sistem Informasi.',
    }),
    P(16, 'Expo-Ormawa', 'Expo Ormawa FTI', 1, '2026-12-28', '2026-11-21', GANJIL, 'proposal_expo-ormawa.pdf', 'proposal_expo-ormawa.pdf', 'revisi_staff', {
      deskripsi: 'Pameran seluruh organisasi mahasiswa di lingkungan FTI.',
      catatan_staff: 'Lampiran surat izin tempat belum ditandatangani.',
      verified_by: 2, verified_at: '2026-11-21T13:45:00',
    }),
  ];

  // ---- RAB items (ID berurutan lintas proposal) + total proposal dari RAB
  const rabItems = [];
  let rabId = 1;
  for (const prop of proposalsRaw) {
    const rows = rabByProposal[prop.id];
    rows.forEach((r, idx) => {
      const [komponen, keterangan, biaya, keputusan = 'pending', nominal = biaya, catatan = ''] = r;
      rabItems.push({
        id: rabId++,
        proposal_id: prop.id,
        komponen,
        keterangan,
        biaya_diajukan: biaya,
        keputusan,
        nominal_disetujui: nominal,
        catatan_wd: catatan,
        urutan: idx + 1,
      });
    });
  }

  const proposals = proposalsRaw.map((p) => {
    const items = rabItems.filter((r) => r.proposal_id === p.id);
    const hasDecision = ['draft_keputusan', 'disetujui', 'disetujui_sebagian', 'ditolak'].includes(p.status);
    return {
      ...p,
      total_diajukan: items.reduce((s, r) => s + r.biaya_diajukan, 0),
      total_disetujui: hasDecision ? items.reduce((s, r) => s + (r.keputusan === 'tolak' ? 0 : r.nominal_disetujui), 0) : 0,
    };
  });

  // ---- Nota belanja: [proposal_id, komponen, nominal, status, uploaded_at, verified_at, catatan]
  const notaSpec = [
    [6, 'Honorarium Pembicara', 3000000, 'terverifikasi', '2026-11-26T10:00:00', '2026-11-27T14:20:00', 'Semua kuitansi valid'],
    [6, 'Konsumsi & Coffee Break', 2350000, 'terverifikasi', '2026-11-26T10:00:00', '2026-11-27T14:20:00', 'Semua kuitansi valid'],
    [6, 'Publikasi & Spanduk', 700000, 'terverifikasi', '2026-11-26T10:00:00', '2026-11-27T14:20:00', 'Semua kuitansi valid'],
    [7, 'Konsumsi Relawan', 1600000, 'terverifikasi', '2026-09-15T11:30:00', '2026-09-16T09:10:00', 'Nota pembelian sesuai RAB disetujui'],
    [7, 'Peralatan Kebersihan', 1300000, 'terverifikasi', '2026-09-15T11:30:00', '2026-09-16T09:10:00', 'Nota pembelian sesuai RAB disetujui'],
    [8, 'Hadiah Pemenang', 4900000, 'menunggu', '2026-12-07T15:00:00', null, null],
    [8, 'Konsumsi & Jaringan', 2850000, 'menunggu', '2026-12-07T15:00:00', null, null],
    [9, 'Perlengkapan Acara', 2950000, 'terverifikasi', '2026-10-11T09:30:00', '2026-10-12T10:00:00', 'Sesuai'],
    [9, 'Konsumsi Undangan', 2450000, 'terverifikasi', '2026-10-11T09:30:00', '2026-10-12T10:00:00', 'Sesuai'],
    [11, 'Transportasi Bus', 3100000, 'terverifikasi', '2026-05-24T08:45:00', '2026-05-25T13:20:00', 'Invoice bus dan konsumsi valid'],
    [11, 'Konsumsi & Cinderamata', 1550000, 'terverifikasi', '2026-05-24T08:45:00', '2026-05-25T13:20:00', 'Invoice bus dan konsumsi valid'],
    [12, 'Sertifikasi & Modul', 2350000, 'revisi', '2026-05-14T10:15:00', '2026-05-15T11:30:00', 'Nota honorarium trainer belum bertanda tangan. Mohon unggah ulang.'],
    [12, 'Honorarium Trainer', 1450000, 'revisi', '2026-05-14T10:15:00', '2026-05-15T11:30:00', 'Nota honorarium trainer belum bertanda tangan. Mohon unggah ulang.'],
  ];
  const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const notaBelanja = notaSpec.map((n, i) => {
    const prop = proposals.find((p) => p.id === n[0]);
    const fileBase = `nota_${slug(prop.kode)}_${slug(n[1])}.pdf`;
    return {
      id: i + 1,
      proposal_id: n[0],
      komponen: n[1],
      file_pdf: `/uploads/nota/${fileBase}`,
      nama_file_asli: `nota-${slug(n[1])}.pdf`,
      nominal_nota: n[2],
      status: n[3],
      catatan_staff: n[6],
      uploaded_at: n[4],
      verified_at: n[5],
    };
  });

  // ---- Audit log dibangkitkan dari data di atas
  const events = [];
  const ev = (proposal_id, user_id, role, aktivitas, tahap, created_at, catatan = null) =>
    events.push({ proposal_id, user_id, pengguna_label: AUDIT_LABEL[role], role_pengguna: role, aktivitas, tahap, created_at, catatan });

  for (const p of proposals) {
    ev(p.id, p.pengaju_id, 'ormawa', `Mengajukan proposal ${p.kode}`, 'Pengajuan', `${p.tanggal_pengajuan}T09:00:00`);
    if (p.status === 'revisi_staff') {
      ev(p.id, 2, 'staff_keuangan', `Meminta revisi proposal ${p.kode}`, 'Verifikasi', p.verified_at, p.catatan_staff);
    } else if (p.verified_at) {
      ev(p.id, 2, 'staff_keuangan', `Memverifikasi proposal ${p.kode}`, 'Verifikasi', p.verified_at, p.catatan_staff);
    }
    if (p.status === 'draft_keputusan') {
      ev(p.id, 1, 'wakil_dekan', `Menyimpan draft keputusan ${p.kode}`, 'Validasi', p.draft_saved_at);
    }
    if (p.status === 'disetujui') ev(p.id, 1, 'wakil_dekan', `Menyetujui proposal ${p.kode}`, 'Validasi', p.finalized_at);
    if (p.status === 'disetujui_sebagian') ev(p.id, 1, 'wakil_dekan', `Menyetujui sebagian proposal ${p.kode}`, 'Validasi', p.finalized_at);
    if (p.status === 'ditolak') ev(p.id, 1, 'wakil_dekan', `Menolak proposal ${p.kode}`, 'Validasi', p.finalized_at);
  }
  const notaByProposal = new Map();
  for (const n of notaBelanja) {
    if (!notaByProposal.has(n.proposal_id)) notaByProposal.set(n.proposal_id, []);
    notaByProposal.get(n.proposal_id).push(n);
  }
  for (const [pid, list] of notaByProposal) {
    const p = proposals.find((x) => x.id === pid);
    const first = list[0];
    ev(pid, p.pengaju_id, 'ormawa', `Mengunggah nota belanja ${p.kode} (${list.length} dokumen)`, 'Nota', first.uploaded_at);
    if (first.status === 'terverifikasi') {
      ev(pid, 2, 'staff_keuangan', `Memverifikasi nota belanja ${p.kode}`, 'Nota', first.verified_at, first.catatan_staff);
    } else if (first.status === 'revisi') {
      ev(pid, 2, 'staff_keuangan', `Meminta revisi nota belanja ${p.kode}`, 'Nota', first.verified_at, first.catatan_staff);
    }
  }
  ev(null, 3, 'admin', 'Sistem DanaOrmawa diinisialisasi dengan data awal', 'Sistem', '2026-01-05T08:00:00');

  events.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  const auditLogs = events.map((e, i) => ({ id: i + 1, ...e }));

  // ---- Notifikasi (terarah: per user atau per ormawa)
  const nts = [];
  const nt = (user_id, role_target, ormawa_id, proposal_id, pesan, is_read, created_at) =>
    nts.push({ user_id, role_target, ormawa_id, proposal_id, pesan, is_read, created_at });
  const kodeOf = (id) => proposals.find((p) => p.id === id).kode;
  const singkatanOf = (oid) => ormawa.find((o) => o.id === oid).singkatan;

  nt(1, 'wakil_dekan', null, 1, `Proposal ${kodeOf(1)} dari ${singkatanOf(1)} telah diverifikasi Staff Keuangan dan menunggu validasi Anda.`, 0, '2026-11-22T15:30:00');
  nt(1, 'wakil_dekan', null, 2, `Proposal ${kodeOf(2)} dari ${singkatanOf(2)} selesai diverifikasi dan siap divalidasi.`, 0, '2026-11-22T14:15:00');
  nt(1, 'wakil_dekan', null, 5, `Pengingat: Draft keputusan ${kodeOf(5)} belum difinalkan.`, 0, '2026-11-21T17:00:00');
  nt(null, 'staff_keuangan', null, 15, `Proposal ${kodeOf(15)} dari ${singkatanOf(2)} menunggu verifikasi Anda.`, 0, '2026-11-23T09:00:00');
  nt(null, 'staff_keuangan', null, 8, `Nota belanja ${kodeOf(8)} dari ${singkatanOf(4)} menunggu verifikasi Anda.`, 0, '2026-12-07T15:00:00');
  nt(null, 'ormawa', 1, 16, `Proposal ${kodeOf(16)} perlu direvisi: Lampiran surat izin tempat belum ditandatangani.`, 0, '2026-11-21T13:45:00');
  nt(null, 'ormawa', 4, 6, `Proposal ${kodeOf(6)} telah disetujui oleh Wakil Dekan (Total disetujui: Rp. 6.200.000).`, 1, '2026-11-20T11:30:00');
  nt(null, 'ormawa', 5, 12, `Nota belanja ${kodeOf(12)} perlu direvisi: Nota honorarium trainer belum bertanda tangan. Mohon unggah ulang.`, 0, '2026-05-15T11:30:00');
  nt(null, 'ormawa', 3, 10, `Pengingat: nota belanja ${kodeOf(10)} belum diunggah. Batas waktu unggah sudah terlewat.`, 0, '2026-12-01T08:00:00');
  nts.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  const notifications = nts.map((n, i) => ({ id: i + 1, ...n }));

  const settings = {
    nota_deadline_days: '14',
    auto_reminder_enabled: 'true',
    last_reminder_run_at: '',
  };

  return { ormawa, users, proposals, rabItems, notaBelanja, auditLogs, notifications, settings };
}

// Seed bawaan: HANYA 4 akun (satu per role) + satu ormawa (dibutuhkan akun ormawa).
// Proposal, RAB, nota, audit log, dan notifikasi dikosongkan. Semua kata sandi: password123.
async function createMinimalSeedData() {
  const passwordHash = await bcrypt.hash('password123', 10);
  const mk = (id, nama, email, identifier, role, ormawa_id, avatar_initials) => ({
    id, nama, email, identifier, password_hash: passwordHash, role, ormawa_id, avatar_initials, is_active: 1,
  });
  return {
    ormawa: [{ id: 1, singkatan: 'BEM FTI', nama: 'BEM Fakultas Teknologi Informasi' }],
    users: [
      mk(1, 'Dr. Hendra Wijaya, M.T.', 'wakildekan@dua.ac.id', '197804152005011001', 'wakil_dekan', null, 'WD'),
      mk(2, 'Siti Rahmawati, S.E.', 'keuangan@staff.ac.id', '198906202014022003', 'staff_keuangan', null, 'SK'),
      mk(3, 'Ahmad Fauzan', 'bemfti@ormawa.ac.id', '2111521001', 'ormawa', 1, 'AF'),
      mk(4, 'Administrator', 'admin@danaormawa.ac.id', '199201152018011001', 'admin', null, 'AD'),
    ],
    proposals: [],
    rabItems: [],
    notaBelanja: [],
    auditLogs: [],
    notifications: [],
    settings: { nota_deadline_days: '14', auto_reminder_enabled: 'true', last_reminder_run_at: '' },
  };
}

// SEED_PROFILE=demo memuat data dummy lengkap (dipakai tes otomatis & `npm run reseed:demo`).
async function createInitialSeedData() {
  return process.env.SEED_PROFILE === 'demo' ? createDemoSeedData() : createMinimalSeedData();
}

module.exports = { createInitialSeedData, createDemoSeedData, createMinimalSeedData };
