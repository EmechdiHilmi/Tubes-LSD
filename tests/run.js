process.env.SEED_PROFILE = 'demo';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { Duplex } = require('stream');

process.env.DB_MODE = 'json';

const DB_PATH = path.join(__dirname, '..', 'data', 'db.json');
const { createApp } = require('../server');

class CookieJar {
  constructor() {
    this.cookies = new Map();
  }
  update(headers) {
    const setCookie = headers['set-cookie'];
    if (!setCookie) return;
    const list = Array.isArray(setCookie) ? setCookie : [setCookie];
    for (const raw of list) {
      const first = raw.split(';')[0];
      const idx = first.indexOf('=');
      if (idx > 0) {
        this.cookies.set(first.slice(0, idx).trim(), first.slice(idx + 1).trim());
      }
    }
  }
  header() {
    if (this.cookies.size === 0) return '';
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }
}

class MockSocket extends Duplex {
  constructor() {
    super();
    this.remoteAddress = '127.0.0.1';
    this.writable = true;
    this.readable = true;
  }
  _read() {}
  _write(_chunk, _encoding, callback) {
    callback();
  }
  setTimeout() {}
  setNoDelay() {}
  setKeepAlive() {}
}

function request(app, jar, method, reqPath, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const socket = new MockSocket();
    const req = new http.IncomingMessage(socket);
    req.method = method;
    req.url = reqPath;

    const reqHeaders = {};
    for (const [k, v] of Object.entries(headers)) {
      reqHeaders[k.toLowerCase()] = v;
    }
    const cookieStr = jar.header();
    if (cookieStr) reqHeaders.cookie = cookieStr;

    let payload = null;
    if (body !== null) {
      if (typeof body === 'string') {
        payload = Buffer.from(body, 'utf8');
      } else {
        payload = Buffer.from(JSON.stringify(body), 'utf8');
        reqHeaders['content-type'] = 'application/json';
        reqHeaders['accept'] = 'application/json';
      }
      reqHeaders['content-length'] = String(payload.length);
    }
    req.headers = reqHeaders;

    const res = new http.ServerResponse(req);
    const bodyChunks = [];

    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    res.write = function (chunk, encoding, cb) {
      if (chunk) {
        bodyChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding || 'utf8'));
      }
      if (typeof encoding === 'function') encoding();
      else if (typeof cb === 'function') cb();
      return true;
    };

    res.end = function (chunk, encoding, cb) {
      if (chunk && typeof chunk !== 'function') {
        bodyChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding || 'utf8'));
      }
      if (typeof chunk === 'function') chunk();
      else if (typeof encoding === 'function') encoding();
      else if (typeof cb === 'function') cb();

      const outHeaders = res.getHeaders();
      jar.update(outHeaders);
      const fullBuf = Buffer.concat(bodyChunks);

      setImmediate(() => {
        resolve({
          status: res.statusCode,
          headers: outHeaders,
          body: fullBuf.toString('utf8'),
          buffer: fullBuf,
        });
      });
      return res;
    };

    res.on('error', reject);
    app.handle(req, res);

    setImmediate(() => {
      if (payload) {
        req.push(payload);
      }
      req.push(null);
      req.complete = true;
    });
  });
}

const UPLOAD_DIRS = ['proposals', 'nota'].map((d) => path.join(__dirname, '..', 'public', 'uploads', d));
const listUploads = () => UPLOAD_DIRS.flatMap((d) => (fs.existsSync(d) ? fs.readdirSync(d).map((f) => path.join(d, f)) : []));

async function run() {
  const uploadsBefore = new Set(listUploads());
  const backupExists = fs.existsSync(DB_PATH);
  const backupContent = backupExists ? fs.readFileSync(DB_PATH, 'utf8') : null;

  try {
    if (backupExists) fs.unlinkSync(DB_PATH);

    const app = await createApp();

    // 1. FR-01: Unauthenticated redirect + invalid login + valid NIP login + role guard
    const anonJar = new CookieJar();
    const unauth = await request(app, anonJar, 'GET', '/wakil-dekan/dashboard');
    assert.strictEqual(unauth.status, 302);
    assert.strictEqual(unauth.headers.location, '/login');

    const badLogin = await request(
      app,
      anonJar,
      'POST',
      '/login',
      'identifier=wakildekan@kampus.ac.id&password=wrongpassword',
      { 'Content-Type': 'application/x-www-form-urlencoded' }
    );
    assert.strictEqual(badLogin.status, 401);
    assert(badLogin.body.includes('Email/NIP/NIM atau kata sandi tidak sesuai'));
    assert(!badLogin.body.includes('tidak ditemukan')); 

    // Login as Ormawa and verify 403 on Wakil Dekan route
    const ormawaJar = new CookieJar();
    const ormawaLogin = await request(
      app,
      ormawaJar,
      'POST',
      '/login',
      'identifier=2111521001&password=password123',
      { 'Content-Type': 'application/x-www-form-urlencoded' }
    );
    assert.strictEqual(ormawaLogin.status, 302);
    assert.strictEqual(ormawaLogin.headers.location, '/ormawa/dashboard');

    const forbidden = await request(app, ormawaJar, 'GET', '/wakil-dekan/dashboard');
    assert.strictEqual(forbidden.status, 403);

    // Login as Wakil Dekan via NIP
    const wdJar = new CookieJar();
    const wdLogin = await request(
      app,
      wdJar,
      'POST',
      '/login',
      'identifier=197804152005011001&password=password123&remember=1',
      { 'Content-Type': 'application/x-www-form-urlencoded' }
    );
    assert.strictEqual(wdLogin.status, 302);
    assert.strictEqual(wdLogin.headers.location, '/wakil-dekan/dashboard');

    // 2. Dashboard & FR-12: Only verified proposals shown
    const dash = await request(app, wdJar, 'GET', '/wakil-dekan/dashboard');
    assert.strictEqual(dash.status, 200);
    assert(dash.body.includes('LKMM-TD'));
    assert(dash.body.includes('Proposal Perlu Validasi'));

    const listAll = await request(app, wdJar, 'GET', '/wakil-dekan/proposals?periode=all');
    assert.strictEqual(listAll.status, 200);
    assert(listAll.body.includes('Menampilkan 1–6 dari 14 proposal'));
    assert(!listAll.body.includes('Pekan-Ilmiah'), 'Unverified proposal must not appear');
    assert(!listAll.body.includes('Expo-Ormawa'), 'Revisi staff proposal must not appear');

    const unverifiedDetail = await request(app, wdJar, 'GET', '/wakil-dekan/proposals/15/validasi');
    assert.strictEqual(unverifiedDetail.status, 404);

    // Filter test
    const filteredList = await request(app, wdJar, 'GET', '/wakil-dekan/proposals?search=LKMM');
    assert.strictEqual(filteredList.status, 200);
    assert(filteredList.body.includes('Menampilkan 1–1 dari 1 proposal'));

    // 3. FR-13, FR-14, FR-17: Save draft on Proposal 1 (LKMM-TD)
    const draftResp = await request(app, wdJar, 'POST', '/wakil-dekan/proposals/1/draft', {
      items: [
        { id: 1, keputusan: 'setuju', nominal_disetujui: 2500000, catatan_wd: '' },
        { id: 2, keputusan: 'setuju', catatan_wd: '' },
        { id: 3, keputusan: 'tolak', nominal_disetujui: 0, catatan_wd: 'Gunakan fasilitas kampus' },
      ],
    });
    assert.strictEqual(draftResp.status, 200);
    const draftJson = JSON.parse(draftResp.body);
    assert.strictEqual(draftJson.ok, true);
    assert.strictEqual(draftJson.data.status, 'draft_keputusan');
    assert.strictEqual(draftJson.data.totalDisetujui, 3000000); // nominal mengikuti rekomendasi Staff (tanpa input nominal WD)

    // Verify missing note rejected on finalize
    const badFinal = await request(app, wdJar, 'POST', '/wakil-dekan/proposals/1/finalkan', {
      items: [
        { id: 1, keputusan: 'setuju', nominal_disetujui: 2500000, catatan_wd: '' },
        { id: 2, keputusan: 'setuju', catatan_wd: '' },
        { id: 3, keputusan: 'tolak', nominal_disetujui: 0, catatan_wd: '' },
      ],
    });
    assert.strictEqual(badFinal.status, 400);

    // Wakil Dekan tidak lagi dapat memilih "setuju sebagian" / memasukkan nominal sendiri
    const partialRejected = await request(app, wdJar, 'POST', '/wakil-dekan/proposals/1/finalkan', {
      items: [
        { id: 1, keputusan: 'setuju', catatan_wd: '' },
        { id: 2, keputusan: 'setuju_sebagian', nominal_disetujui: 300000, catatan_wd: 'x' },
        { id: 3, keputusan: 'tolak', catatan_wd: 'Gunakan fasilitas kampus' },
      ],
    });
    assert.strictEqual(partialRejected.status, 400);

    // Finalize Proposal 1
    const goodFinal = await request(app, wdJar, 'POST', '/wakil-dekan/proposals/1/finalkan', {
      items: [
        { id: 1, keputusan: 'setuju', nominal_disetujui: 2500000, catatan_wd: '' },
        { id: 2, keputusan: 'setuju', catatan_wd: '' },
        { id: 3, keputusan: 'tolak', nominal_disetujui: 0, catatan_wd: 'Gunakan fasilitas kampus' },
      ],
    });
    assert.strictEqual(goodFinal.status, 200);
    const finalJson = JSON.parse(goodFinal.body);
    assert.strictEqual(finalJson.ok, true);
    assert.strictEqual(finalJson.data.status, 'disetujui_sebagian');
    assert.strictEqual(finalJson.data.totalDisetujui, 3000000);

    // Locked after finalize
    const reFinal = await request(app, wdJar, 'POST', '/wakil-dekan/proposals/1/finalkan', {
      items: [
        { id: 1, keputusan: 'setuju', nominal_disetujui: 2500000, catatan_wd: '' },
        { id: 2, keputusan: 'setuju', nominal_disetujui: 500000, catatan_wd: '' },
        { id: 3, keputusan: 'setuju', nominal_disetujui: 1500000, catatan_wd: '' },
      ],
    });
    assert.strictEqual(reFinal.status, 400);

    // 4. FR-15, FR-16, FR-18: Laporan Serapan + PDF + Excel export
    const laporanPage = await request(app, wdJar, 'GET', '/wakil-dekan/laporan');
    assert.strictEqual(laporanPage.status, 200);
    assert(laporanPage.body.includes('Rincian per Ormawa'));
    assert(laporanPage.body.includes('LKMM-TD'));

    const pdfResp = await request(app, wdJar, 'GET', '/wakil-dekan/laporan/export/pdf?periode=Semester+Ganjil+2026');
    assert.strictEqual(pdfResp.status, 200);
    assert(pdfResp.headers['content-type'].includes('application/pdf'));
    assert(pdfResp.buffer.slice(0, 8).toString('latin1').startsWith('%PDF-1.4'));

    const xlsxResp = await request(app, wdJar, 'GET', '/wakil-dekan/laporan/export/excel?periode=Semester+Ganjil+2026');
    assert.strictEqual(xlsxResp.status, 200);
    assert(xlsxResp.headers['content-type'].includes('spreadsheetml.sheet'));
    assert.strictEqual(xlsxResp.buffer[0], 0x50); // 'P'
    assert.strictEqual(xlsxResp.buffer[1], 0x4b); // 'K'
    assert(xlsxResp.buffer.toString('latin1').includes('xl/workbook.xml'));

    // 5. FR-19 & FR-20: Audit Log & Notifications + Sample Proposal PDF
    const auditPage = await request(app, wdJar, 'GET', '/wakil-dekan/audit-log?tahap=Validasi');
    assert.strictEqual(auditPage.status, 200);
    assert(auditPage.body.includes('Menyetujui sebagian proposal LKMM-TD'));

    const notifResp = await request(app, wdJar, 'POST', '/wakil-dekan/notifications/read-all');
    assert.strictEqual(notifResp.status, 200);

    const samplePdf = await request(app, wdJar, 'GET', '/uploads/proposals/proposal_lkmm-td.pdf');
    assert.strictEqual(samplePdf.status, 200);
    assert(samplePdf.buffer.slice(0, 5).toString('latin1') === '%PDF-');

    // ===================== Modul Ormawa / Staff Keuangan / Admin =====================
    const FORM = { 'Content-Type': 'application/x-www-form-urlencoded' };
    const login = async (identifier) => {
      const jar = new CookieJar();
      const r = await request(app, jar, 'POST', '/login', `identifier=${identifier}&password=password123`, FORM);
      assert.strictEqual(r.status, 302, `login ${identifier}`);
      return { jar, location: r.headers.location };
    };
    // Request multipart lewat in-memory app.handle.
    const realPost = async (jar, urlPath, mp) => request(app, jar, 'POST', urlPath, mp.body, mp.headers);
    const multipart = (fields, file) => {
      const boundary = '----tubestest' + Date.now();
      let body = '';
      for (const [k, v] of fields) body += `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`;
      if (file) {
        body += `--${boundary}\r\nContent-Disposition: form-data; name="${file.name}"; filename="${file.filename}"\r\nContent-Type: application/pdf\r\n\r\n${file.content}\r\n`;
      }
      body += `--${boundary}--\r\n`;
      return { body, headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` } };
    };

    // 6. Login semua role -> dashboard masing-masing (bukan "sedang development")
    const bem = await login('2111521001');
    const hmti = await login('2111525005');
    const hmif = await login('2111524004');
    const ukm = await login('2111523003');
    const staff = await login('198906202014022003');
    const admin = await login('199201152018011001');
    assert.strictEqual(bem.location, '/ormawa/dashboard');
    assert.strictEqual(staff.location, '/staff-keuangan/dashboard');
    assert.strictEqual(admin.location, '/admin/dashboard');

    for (const [jar, paths] of [
      [bem.jar, ['/ormawa/dashboard', '/ormawa/proposals', '/ormawa/proposals/buat', '/ormawa/proposals/16/edit', '/ormawa/proposals/1', '/ormawa/laporan']],
      [staff.jar, ['/staff-keuangan/dashboard', '/staff-keuangan/proposals', '/staff-keuangan/proposals/15/verifikasi', '/staff-keuangan/nota', '/staff-keuangan/nota/8/verifikasi', '/staff-keuangan/laporan', '/staff-keuangan/audit-log']],
      [admin.jar, ['/admin/dashboard', '/admin/pengguna', '/admin/pengingat', '/admin/audit-log']],
    ]) {
      for (const pth of paths) {
        const r = await request(app, jar, 'GET', pth);
        assert.strictEqual(r.status, 200, `GET ${pth} -> ${r.status}`);
        assert(!r.body.includes('tahap pengembangan'));
      }
    }
    assert.strictEqual((await request(app, bem.jar, 'GET', '/admin/dashboard')).status, 403);

    // 2. Organisasi terkunci (tidak ada dropdown), 3. tanggal tidak reset, 5. kode tanpa kurung siku
    const formPage = await request(app, bem.jar, 'GET', '/ormawa/proposals/buat');
    assert(!formPage.body.includes('<select id="ormawa_id"'));
    assert(formPage.body.includes('readonly'));

    const fields = (action, extra = []) => [
      ['submitAction', action], ['nama_kegiatan', 'Uji Coba Kegiatan'], ['kode', '[UJI-1]'],
      ['tanggal_pelaksanaan', '2026-12-30'], ['periode', 'Semester Ganjil 2026'], ['deskripsi', 'x'],
      ['ormawa_id', '2'], // dicoba dipalsukan -> harus diabaikan
      ['komponen[]', 'Konsumsi'], ['biaya[]', '1.500.000'], ['keterangan[]', '30 x 50.000'], ...extra,
    ];

    // 4. Ajukan tanpa dokumen -> ditolak, form tetap menampilkan tanggal
    const noDoc = multipart(fields('submit'));
    const noDocResp = await realPost(bem.jar, '/ormawa/proposals/buat', noDoc);
    assert.strictEqual(noDocResp.status, 400);
    assert(noDocResp.body.includes('wajib diunggah'), noDocResp.body.match(/alert-error[^>]*>[^<]*/)?.[0]);
    assert(noDocResp.body.includes('value="2026-12-30"'));

    // Simpan draft tanpa dokumen boleh; organisasi dipaksa mengikuti akun, kode dibersihkan
    const draft = multipart(fields('draft'));
    const draftSaved = await realPost(bem.jar, '/ormawa/proposals/buat', draft);
    assert.strictEqual(draftSaved.status, 302);
    const newId = Number(draftSaved.headers.location.match(/proposals\/(\d+)/)[1]);
    const dbNow = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
    const created = dbNow.proposals.find((p) => p.id === newId);
    assert.strictEqual(created.ormawa_id, 1);
    assert.strictEqual(created.kode, 'UJI-1');
    assert.strictEqual(created.total_diajukan, 1500000);

    const editPage = await request(app, bem.jar, 'GET', `/ormawa/proposals/${newId}/edit`);
    assert(editPage.body.includes('value="2026-12-30"'), 'tanggal pelaksanaan harus tetap terisi saat form dibuka lagi');
    assert(editPage.body.includes('1.500.000'));

    // Ajukan dengan dokumen -> berhasil
    const withDoc = multipart(fields('submit'), { name: 'dokumen_pdf', filename: 'uji.pdf', content: '%PDF-1.4 test' });
    const submitted = await realPost(bem.jar, `/ormawa/proposals/${newId}/edit`, withDoc);
    assert.strictEqual(submitted.status, 302);
    assert.strictEqual(JSON.parse(fs.readFileSync(DB_PATH, 'utf8')).proposals.find((p) => p.id === newId).status, 'menunggu_verifikasi');

    // 7-8. Nota: hanya komponen yang disetujui; unggah ulang menggantikan nota yang direvisi (HMTI, proposal 12)
    const laporanHmti = await request(app, hmti.jar, 'GET', '/ormawa/laporan');
    assert(laporanHmti.body.includes('Sertifikasi &amp; Modul') || laporanHmti.body.includes('Sertifikasi &#38; Modul'));
    assert(laporanHmti.body.includes('btnAddNotaRow'));
    assert(laporanHmti.body.includes('id="notaModalSubtitle"'), 'Modal unggah nota harus memiliki elemen #notaModalSubtitle');
    assert.strictEqual((laporanHmti.body.match(/id="uploadNotaForm"/g) || []).length, 1, 'Hanya boleh ada 1 #uploadNotaForm');
    assert.strictEqual((laporanHmti.body.match(/id="notaRowsContainer"/g) || []).length, 1, 'Hanya boleh ada 1 #notaRowsContainer');

    // Uji unggah nota via multipart/form-data sungguhan seperti browser (UKM Seni, proposal 10: 2 komponen disetujui)
    const mpNotaBoundary = '----notaMP' + Date.now();
    const mpNotaBody =
      `--${mpNotaBoundary}\r\nContent-Disposition: form-data; name="nota_komponen"\r\n\r\nHadiah Lomba\r\n` +
      `--${mpNotaBoundary}\r\nContent-Disposition: form-data; name="nota_nominal"\r\n\r\n2.000.000\r\n` +
      `--${mpNotaBoundary}\r\nContent-Disposition: form-data; name="nota_files"; filename="nota1.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF-1.4 nota1\r\n` +
      `--${mpNotaBoundary}\r\nContent-Disposition: form-data; name="nota_komponen"\r\n\r\nCetak & Publikasi\r\n` +
      `--${mpNotaBoundary}\r\nContent-Disposition: form-data; name="nota_nominal"\r\n\r\n1.500.000\r\n` +
      `--${mpNotaBoundary}\r\nContent-Disposition: form-data; name="nota_files"; filename="nota2.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF-1.4 nota2\r\n` +
      `--${mpNotaBoundary}--\r\n`;
    const mpNotaResp = await realPost(ukm.jar, '/ormawa/laporan/10/nota', {
      body: mpNotaBody,
      headers: { 'Content-Type': `multipart/form-data; boundary=${mpNotaBoundary}` },
    });
    assert.strictEqual(mpNotaResp.status, 302);
    assert.strictEqual(mpNotaResp.headers.location, '/ormawa/laporan?uploaded=1');
    // Kembalikan proposal 10 tanpa nota agar uji pengingat tenggat di bawah tetap menemukan proposal 10
    const dbTmp10 = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
    dbTmp10.notaBelanja = dbTmp10.notaBelanja.filter((n) => n.proposal_id !== 10);
    fs.writeFileSync(DB_PATH, JSON.stringify(dbTmp10, null, 2), 'utf8');
    const badKomp = await request(app, hmti.jar, 'POST', '/ormawa/laporan/12/nota', {
      notaItems: [{ komponen: 'Komponen Karangan', nominal_nota: '1.000.000', file_pdf: '/uploads/nota/x.pdf' }],
    });
    assert.strictEqual(badKomp.status, 400);
    // Wajib minimal satu nota untuk SETIAP komponen yang disetujui (proposal 12 punya 2 komponen)
    const partialNota = await request(app, hmti.jar, 'POST', '/ormawa/laporan/12/nota', {
      notaItems: [{ komponen: 'Honorarium Trainer', nominal_nota: '1.450.000', file_pdf: '/uploads/nota/nota_pelatihan-lean_honorarium-trainer.pdf' }],
    });
    assert.strictEqual(partialNota.status, 400);
    assert(JSON.parse(partialNota.body).message.includes('Sertifikasi & Modul'));
    // Semua komponen terpenuhi + boleh menambah nota lain untuk komponen yang sama
    const okNota = await request(app, hmti.jar, 'POST', '/ormawa/laporan/12/nota', {
      notaItems: [
        { komponen: 'Honorarium Trainer', nominal_nota: '1.450.000', file_pdf: '/uploads/nota/nota_pelatihan-lean_honorarium-trainer.pdf' },
        { komponen: 'Sertifikasi & Modul', nominal_nota: '2.350.000', file_pdf: '/uploads/nota/nota_pelatihan-lean_sertifikasi-modul.pdf' },
        { komponen: 'Sertifikasi & Modul', nominal_nota: '100.000', file_pdf: '/uploads/nota/nota_tambahan.pdf' },
      ],
    });
    assert.strictEqual(okNota.status, 200);
    const notaAfter = JSON.parse(fs.readFileSync(DB_PATH, 'utf8')).notaBelanja.filter((n) => n.proposal_id === 12);
    assert.strictEqual(notaAfter.length, 3);
    assert(notaAfter.every((n) => n.status === 'menunggu'));
    assert.strictEqual(notaAfter[0].nominal_nota, 1450000);

    // Staff: label "Sesuai RAB" hanya jika total nota = total RAB disetujui (3.900.000); kurang/lebih ditandai
    const sesuai = await request(app, staff.jar, 'GET', '/staff-keuangan/nota/12/verifikasi');
    assert(sesuai.body.includes('Sesuai RAB'));
    const kurang = await request(app, staff.jar, 'GET', '/staff-keuangan/nota/11/verifikasi');
    assert(kurang.body.includes('Kurang dari RAB') && !kurang.body.includes('Sesuai RAB'));

    // Staff memverifikasi nota
    const verNota = await request(app, staff.jar, 'POST', '/staff-keuangan/nota/12/verifikasi', { keputusan: 'setuju', catatan: '' });
    assert.strictEqual(verNota.status, 200);

    // 6. Konfigurasi batas waktu nota: milik Staff Keuangan, bukan Admin
    const setResp = await request(app, staff.jar, 'POST', '/staff-keuangan/settings', 'nota_deadline_days=21&auto_reminder_enabled=1', FORM);
    assert.strictEqual(setResp.status, 302);
    assert((await request(app, staff.jar, 'GET', '/staff-keuangan/nota')).body.includes('value="21"'));
    assert.strictEqual((await request(app, admin.jar, 'POST', '/admin/settings', 'nota_deadline_days=5', FORM)).status, 404);
    assert.strictEqual((await request(app, admin.jar, 'POST', '/staff-keuangan/settings', 'nota_deadline_days=5', FORM)).status, 403);

    // 1. Pengingat hanya ke ormawa terkait (UKM Seni - proposal 10), bukan ke semua ormawa
    const remind = await request(app, staff.jar, 'POST', '/staff-keuangan/pengingat/jalankan', 'x=1', FORM);
    assert.strictEqual(remind.status, 302);
    assert((await request(app, ukm.jar, 'GET', '/ormawa/dashboard')).body.includes('Lomba-Desain'));
    assert(!(await request(app, hmif.jar, 'GET', '/ormawa/dashboard')).body.includes('Lomba-Desain'));
    assert(!(await request(app, hmti.jar, 'GET', '/ormawa/dashboard')).body.includes('Lomba-Desain'));

    // Pengumuman admin -> seluruh ormawa
    const ann = await request(app, admin.jar, 'POST', '/admin/pengumuman', 'pesan=Rapat+evaluasi+Jumat', FORM);
    assert.strictEqual(ann.status, 302);
    for (const u of [bem, hmif, hmti, ukm]) {
      assert((await request(app, u.jar, 'GET', '/ormawa/dashboard')).body.includes('Rapat evaluasi Jumat'));
    }
    assert(!(await request(app, staff.jar, 'GET', '/staff-keuangan/dashboard')).body.includes('Rapat evaluasi Jumat'));

    // Notifikasi: ormawa lain tidak bisa melihat notifikasi ormawa BEM FTI
    assert(!(await request(app, hmif.jar, 'GET', '/ormawa/dashboard')).body.includes('Expo-Ormawa'));
    assert((await request(app, bem.jar, 'GET', '/ormawa/dashboard')).body.includes('Expo-Ormawa'));

    // Akun nonaktif tidak bisa login
    await request(app, admin.jar, 'POST', '/admin/pengguna/8/toggle', 'x=1', FORM);
    const blocked = await request(app, new CookieJar(), 'POST', '/login', 'identifier=2111525005&password=password123', FORM);
    assert.strictEqual(blocked.status, 403);

    console.log('SEMUA TES INTEGRASI WAKIL DEKAN BERHASIL (100% PASS)!');
    // ===================== Halaman registrasi dihapus & lupa sandi =====================
    const anon = () => new CookieJar();
    assert.strictEqual((await request(app, anon(), 'GET', '/register')).status, 404);
    assert.strictEqual((await request(app, anon(), 'POST', '/register', 'nama=x', FORM)).status, 404);
    assert(!fs.existsSync(path.join(__dirname, '..', 'views', 'register.ejs')), 'file views/register.ejs harus sudah dihapus');

    // Wakil Dekan menampilkan status "Perlu validasi" / "Perlu Validasi" (bukan "Menunggu validasi")
    const wdProposalsCheck = await request(app, wdJar, 'GET', '/wakil-dekan/proposals?periode=all');
    assert(wdProposalsCheck.body.includes('Perlu Validasi') && wdProposalsCheck.body.includes('Perlu validasi'));
    assert(!wdProposalsCheck.body.includes('Menunggu validasi'));
    const wdValidasiCheck = await request(app, wdJar, 'GET', '/wakil-dekan/proposals/2/validasi');
    assert(wdValidasiCheck.body.includes('Perlu validasi'));

    // Detail Proposal Ormawa: tombol "Unggah Nota" hanya 1 (di header atas), bagian bawah sudah dihapus
    const ukmDetailApproved = await request(app, ukm.jar, 'GET', '/ormawa/proposals/10');
    const unggahNotaMatches = ukmDetailApproved.body.match(/>Unggah Nota<\/a>/g) || [];
    assert.strictEqual(unggahNotaMatches.length, 1, 'Tombol Unggah Nota di detail proposal Ormawa hanya boleh ada 1 di bagian atas');
    assert.strictEqual((await request(app, anon(), 'GET', '/lupa-sandi')).status, 200);
    assert(!(await request(app, anon(), 'GET', '/login')).body.includes('password123'), 'login tidak boleh membocorkan sandi default');

    // Akun baru dibuat oleh Admin, bukan melalui registrasi mandiri.
    const addUser = await request(app, admin.jar, 'POST', '/admin/pengguna', new URLSearchParams({
      nama: 'Budi Santoso', identifier: '2111529999', email: 'budi@ormawa.ac.id', role: 'ormawa', ormawa_id: '2', password: 'password123'
    }).toString(), FORM);
    assert.strictEqual(addUser.status, 302);
    const budi = JSON.parse(fs.readFileSync(DB_PATH, 'utf8')).users.find((u) => u.identifier === '2111529999');
    assert.strictEqual(budi.role, 'ormawa');
    assert.strictEqual(budi.ormawa_id, 2);
    const budiJar = anon();
    const budiLogin = await request(app, budiJar, 'POST', '/login', 'identifier=2111529999&password=password123', FORM);
    assert.strictEqual(budiLogin.headers.location, '/ormawa/dashboard');
    const changePass = await request(app, budiJar, 'POST', '/ubah-sandi', 'current_password=password123&new_password=sandiBaru123&confirm_password=sandiBaru123', FORM);
    assert.strictEqual(changePass.status, 200);
    assert(changePass.body.includes('Kata sandi berhasil diubah'));
    // Ubah sandi Ormawa ada di Dashboard (halaman terpisah dialihkan)
    assert.strictEqual((await request(app, budiJar, 'GET', '/ubah-sandi')).headers.location, '/ormawa/dashboard');
    assert((await request(app, budiJar, 'GET', '/ormawa/dashboard')).body.includes('Ubah Kata Sandi'));
    assert((await request(app, admin.jar, 'GET', '/admin/audit-log')).body.includes('PASSWORD_AUDIT'));
    assert(!(await request(app, staff.jar, 'GET', '/staff-keuangan/audit-log')).body.includes('PASSWORD_AUDIT'));

    // Lupa sandi via OTP email: respons sama untuk akun ada / tidak ada; OTP salah ditolak; OTP benar mengganti sandi
    const mailer = require('../lib/mailer');
    const sentOtps = [];
    const originalSend = mailer.sendOtpEmail;
    mailer.sendOtpEmail = async (info) => { sentOtps.push(info); return { delivered: true }; };
    try {
      const jarOk = anon();
      const jarNo = anon();
      const fgOk = await request(app, jarOk, 'POST', '/lupa-sandi', 'identifier=2111529999', FORM);
      const fgNo = await request(app, jarNo, 'POST', '/lupa-sandi', 'identifier=tidak-ada', FORM);
      assert.strictEqual(fgOk.status, 302);
      assert.strictEqual(fgNo.status, 302);
      assert.strictEqual(fgOk.headers.location, fgNo.headers.location);
      assert.strictEqual(sentOtps.length, 1);
      assert.strictEqual(sentOtps[0].to, 'budi@ormawa.ac.id');
      assert(/^\d{6}$/.test(sentOtps[0].otp));
      // Admin melihat tanda merah pada akun yang meminta reset
      assert((await request(app, admin.jar, 'GET', '/admin/pengguna')).body.includes('class="reset-dot"'));

      const otpPage = await request(app, jarOk, 'GET', '/lupa-sandi/verifikasi');
      assert.strictEqual(otpPage.status, 200);
      assert((await request(app, anon(), 'GET', '/lupa-sandi/verifikasi')).status === 302, 'tanpa permintaan OTP harus kembali ke langkah 1');
      const wrongOtp = sentOtps[0].otp === '000000' ? '111111' : '000000';
      const badOtp = await request(app, jarOk, 'POST', '/lupa-sandi/verifikasi', `otp=${wrongOtp}&new_password=sandiOtp123&confirm_password=sandiOtp123`, FORM);
      assert.strictEqual(badOtp.status, 400);
      const noMatch = await request(app, jarOk, 'POST', '/lupa-sandi/verifikasi', `otp=${sentOtps[0].otp}&new_password=sandiOtp123&confirm_password=beda12345`, FORM);
      assert.strictEqual(noMatch.status, 400);
      const goodOtp = await request(app, jarOk, 'POST', '/lupa-sandi/verifikasi', `otp=${sentOtps[0].otp}&new_password=sandiOtp123&confirm_password=sandiOtp123`, FORM);
      assert.strictEqual(goodOtp.status, 302);
      assert.strictEqual((await request(app, anon(), 'POST', '/login', 'identifier=2111529999&password=sandiOtp123', FORM)).status, 302);
      assert.strictEqual((await request(app, anon(), 'POST', '/login', 'identifier=2111529999&password=sandiBaru123', FORM)).status, 401);
      // OTP tidak bisa dipakai dua kali; tanda merah hilang setelah reset selesai
      assert.strictEqual((await request(app, jarOk, 'POST', '/lupa-sandi/verifikasi', `otp=${sentOtps[0].otp}&new_password=lagi12345&confirm_password=lagi12345`, FORM)).status, 302);
      assert(!(await request(app, admin.jar, 'GET', '/admin/pengguna')).body.includes('class="reset-dot"'));
    } finally {
      mailer.sendOtpEmail = originalSend;
    }

    // Admin tetap dapat mereset sandi pengguna
    assert.strictEqual((await request(app, bem.jar, 'POST', `/admin/pengguna/${budi.id}/reset-password`, 'password=baru1234', FORM)).status, 403);
    const resetResp = await request(app, admin.jar, 'POST', `/admin/pengguna/${budi.id}/reset-password`, 'password=baru1234', FORM);
    assert.strictEqual(resetResp.status, 302);
    assert.strictEqual((await request(app, anon(), 'POST', '/login', 'identifier=2111529999&password=sandiOtp123', FORM)).status, 401);
    assert.strictEqual((await request(app, anon(), 'POST', '/login', 'identifier=2111529999&password=baru1234', FORM)).status, 302);
    assert(!fs.readFileSync(DB_PATH, 'utf8').includes('baru1234'), 'sandi tidak boleh tersimpan polos');
    assert(!fs.readFileSync(DB_PATH, 'utf8').includes('sandiOtp123'), 'sandi tidak boleh tersimpan polos');

    console.log('SEMUA TES MODUL ORMAWA, STAFF KEUANGAN, ADMIN BERHASIL (100% PASS)!');
  } finally {
    for (const f of listUploads()) if (!uploadsBefore.has(f) && /^\d+_/.test(path.basename(f))) fs.unlinkSync(f);
    if (backupExists) {
      fs.writeFileSync(DB_PATH, backupContent, 'utf8');
    } else if (fs.existsSync(DB_PATH)) {
      fs.unlinkSync(DB_PATH);
    }
  }
}

run().catch((err) => {
  console.error('TES GAGAL:', err);
  process.exit(1);
});
