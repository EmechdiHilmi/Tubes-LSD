const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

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

const serverCache = new WeakMap();

function getServer(app) {
  if (!serverCache.has(app)) {
    const server = http.createServer(app);
    server.unref();
    serverCache.set(
      app,
      new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)))
    );
  }
  return serverCache.get(app);
}

// Memakai server HTTP sungguhan (bukan mock socket) agar parsing multipart (multer) identik dengan produksi.
async function request(app, jar, method, reqPath, body = null, headers = {}) {
  const port = await getServer(app);
  return new Promise((resolve, reject) => {
    const reqHeaders = {};
    for (const [k, v] of Object.entries(headers)) {
      reqHeaders[k.toLowerCase()] = v;
    }
    const cookieStr = jar.header();
    if (cookieStr) reqHeaders.cookie = cookieStr;

    let payload = null;
    if (body !== null) {
      if (Buffer.isBuffer(body)) {
        payload = body;
      } else if (typeof body === 'string') {
        payload = Buffer.from(body, 'utf8');
      } else {
        payload = Buffer.from(JSON.stringify(body), 'utf8');
        reqHeaders['content-type'] = 'application/json';
        reqHeaders['accept'] = 'application/json';
      }
      reqHeaders['content-length'] = String(payload.length);
    }

    const req = http.request(
      { host: '127.0.0.1', port, method, path: reqPath, headers: reqHeaders },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          jar.update(res.headers);
          const fullBuf = Buffer.concat(chunks);
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: fullBuf.toString('utf8'),
            buffer: fullBuf,
          });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function buildMultipart(fields = {}, files = []) {
  const boundary = '----DanaOrmawaTestBoundary7d9a';
  const chunks = [];
  for (const [key, val] of Object.entries(fields)) {
    const values = Array.isArray(val) ? val : [val];
    for (const v of values) {
      chunks.push(
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${String(v)}\r\n`,
          'utf8'
        )
      );
    }
  }
  for (const f of files) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${f.field}"; filename="${f.filename}"\r\nContent-Type: ${f.contentType}\r\n\r\n`,
        'utf8'
      )
    );
    chunks.push(Buffer.isBuffer(f.content) ? f.content : Buffer.from(f.content, 'utf8'));
    chunks.push(Buffer.from('\r\n', 'utf8'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
  return {
    body: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

async function run() {
  const backupExists = fs.existsSync(DB_PATH);
  const backupContent = backupExists ? fs.readFileSync(DB_PATH, 'utf8') : null;
  const createdFiles = [];

  try {
    if (backupExists) fs.unlinkSync(DB_PATH);

    const app = await createApp();

    // 1. FR-01: Unauthenticated redirect + invalid login + registration + 4-role login + RBAC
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
    assert(badLogin.body.includes('Kata sandi yang Anda masukkan salah'));

    // Register Ormawa account
    const regPage = await request(app, anonJar, 'GET', '/register');
    assert.strictEqual(regPage.status, 200);
    assert(regPage.body.includes('Daftar Akun'));

    const regPost = await request(
      app,
      anonJar,
      'POST',
      '/register',
      'nama=Budi+Santoso&identifier=2111521099&email=budi@ormawa.ac.id&ormawa_id=1&password=password123&confirm_password=password123',
      { 'Content-Type': 'application/x-www-form-urlencoded' }
    );
    assert.strictEqual(regPost.status, 302);
    assert.strictEqual(regPost.headers.location, '/login?registered=1');

    // Login as Ormawa and verify redirect + 403 on other role routes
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

    assert.strictEqual((await request(app, ormawaJar, 'GET', '/wakil-dekan/dashboard')).status, 403);
    assert.strictEqual((await request(app, ormawaJar, 'GET', '/staff-keuangan/dashboard')).status, 403);
    assert.strictEqual((await request(app, ormawaJar, 'GET', '/sistem/dashboard')).status, 403);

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
    assert.strictEqual((await request(app, wdJar, 'GET', '/ormawa/dashboard')).status, 403);
    assert.strictEqual((await request(app, wdJar, 'GET', '/staff-keuangan/dashboard')).status, 403);

    // Login as Staff Keuangan via NIP
    const skJar = new CookieJar();
    const skLogin = await request(
      app,
      skJar,
      'POST',
      '/login',
      'identifier=198906202014022003&password=password123',
      { 'Content-Type': 'application/x-www-form-urlencoded' }
    );
    assert.strictEqual(skLogin.status, 302);
    assert.strictEqual(skLogin.headers.location, '/staff-keuangan/dashboard');
    assert.strictEqual((await request(app, skJar, 'GET', '/wakil-dekan/dashboard')).status, 403);
    assert.strictEqual((await request(app, skJar, 'GET', '/ormawa/dashboard')).status, 403);

    // Login as Sistem via NIP
    const sysJar = new CookieJar();
    const sysLogin = await request(
      app,
      sysJar,
      'POST',
      '/login',
      'identifier=199001012020011001&password=password123',
      { 'Content-Type': 'application/x-www-form-urlencoded' }
    );
    assert.strictEqual(sysLogin.status, 302);
    assert.strictEqual(sysLogin.headers.location, '/sistem/dashboard');
    assert.strictEqual((await request(app, sysJar, 'GET', '/wakil-dekan/dashboard')).status, 403);
    assert.strictEqual((await request(app, sysJar, 'GET', '/staff-keuangan/dashboard')).status, 403);

    // 2. Wakil Dekan existing baseline checks (FR-12, FR-13, FR-14, FR-15, FR-16, FR-18, FR-19, FR-20)
    const dash = await request(app, wdJar, 'GET', '/wakil-dekan/dashboard');
    assert.strictEqual(dash.status, 200);
    assert(dash.body.includes('[LKMM-TD]'));
    assert(dash.body.includes('Proposal Perlu Validasi'));

    const listAll = await request(app, wdJar, 'GET', '/wakil-dekan/proposals?periode=all');
    assert.strictEqual(listAll.status, 200);
    assert(listAll.body.includes('Menampilkan 1–6 dari 14 proposal'));
    assert(!listAll.body.includes('[Pekan Ilmiah]'), 'Unverified proposal must not appear');
    assert(!listAll.body.includes('[Expo Ormawa]'), 'Revisi staff proposal must not appear');

    const unverifiedDetail = await request(app, wdJar, 'GET', '/wakil-dekan/proposals/15/validasi');
    assert.strictEqual(unverifiedDetail.status, 404);

    const filteredList = await request(app, wdJar, 'GET', '/wakil-dekan/proposals?search=LKMM');
    assert.strictEqual(filteredList.status, 200);
    assert(filteredList.body.includes('Menampilkan 1–1 dari 1 proposal'));

    // Save draft on Proposal 1 ([LKMM-TD])
    const draftResp = await request(app, wdJar, 'POST', '/wakil-dekan/proposals/1/draft', {
      items: [
        { id: 1, keputusan: 'setuju', nominal_disetujui: 2500000, catatan_wd: '' },
        { id: 2, keputusan: 'setuju_sebagian', nominal_disetujui: 300000, catatan_wd: 'Sesuaikan harga sewa standar' },
        { id: 3, keputusan: 'tolak', nominal_disetujui: 0, catatan_wd: 'Gunakan fasilitas kampus' },
      ],
    });
    assert.strictEqual(draftResp.status, 200);
    const draftJson = JSON.parse(draftResp.body);
    assert.strictEqual(draftJson.ok, true);
    assert.strictEqual(draftJson.data.status, 'draft_keputusan');
    assert.strictEqual(draftJson.data.totalDisetujui, 2800000);

    // Reject missing note on finalize
    const badFinal = await request(app, wdJar, 'POST', '/wakil-dekan/proposals/1/finalkan', {
      items: [
        { id: 1, keputusan: 'setuju', nominal_disetujui: 2500000, catatan_wd: '' },
        { id: 2, keputusan: 'setuju_sebagian', nominal_disetujui: 300000, catatan_wd: '' },
        { id: 3, keputusan: 'tolak', nominal_disetujui: 0, catatan_wd: 'Gunakan fasilitas kampus' },
      ],
    });
    assert.strictEqual(badFinal.status, 400);

    // Finalize Proposal 1
    const goodFinal = await request(app, wdJar, 'POST', '/wakil-dekan/proposals/1/finalkan', {
      items: [
        { id: 1, keputusan: 'setuju', nominal_disetujui: 2500000, catatan_wd: '' },
        { id: 2, keputusan: 'setuju_sebagian', nominal_disetujui: 300000, catatan_wd: 'Sesuaikan harga sewa standar' },
        { id: 3, keputusan: 'tolak', nominal_disetujui: 0, catatan_wd: 'Gunakan fasilitas kampus' },
      ],
    });
    assert.strictEqual(goodFinal.status, 200);
    const finalJson = JSON.parse(goodFinal.body);
    assert.strictEqual(finalJson.ok, true);
    assert.strictEqual(finalJson.data.status, 'disetujui_sebagian');
    assert.strictEqual(finalJson.data.totalDisetujui, 2800000);

    // Locked after finalize
    const reFinal = await request(app, wdJar, 'POST', '/wakil-dekan/proposals/1/finalkan', {
      items: [
        { id: 1, keputusan: 'setuju', nominal_disetujui: 2500000, catatan_wd: '' },
        { id: 2, keputusan: 'setuju', nominal_disetujui: 500000, catatan_wd: '' },
        { id: 3, keputusan: 'setuju', nominal_disetujui: 1500000, catatan_wd: '' },
      ],
    });
    assert.strictEqual(reFinal.status, 400);

    // Laporan Serapan + PDF + Excel export
    const laporanPage = await request(app, wdJar, 'GET', '/wakil-dekan/laporan');
    assert.strictEqual(laporanPage.status, 200);
    assert(laporanPage.body.includes('Rincian per Ormawa'));
    assert(laporanPage.body.includes('[LKMM-TD]'));

    const pdfResp = await request(app, wdJar, 'GET', '/wakil-dekan/laporan/export/pdf?periode=Semester+Ganjil+2026');
    assert.strictEqual(pdfResp.status, 200);
    assert(pdfResp.headers['content-type'].includes('application/pdf'));
    assert(pdfResp.buffer.slice(0, 8).toString('latin1').startsWith('%PDF-1.4'));

    const xlsxResp = await request(app, wdJar, 'GET', '/wakil-dekan/laporan/export/excel?periode=Semester+Ganjil+2026');
    assert.strictEqual(xlsxResp.status, 200);
    assert(xlsxResp.headers['content-type'].includes('spreadsheetml.sheet'));
    assert.strictEqual(xlsxResp.buffer[0], 0x50);
    assert.strictEqual(xlsxResp.buffer[1], 0x4b);
    assert(xlsxResp.buffer.toString('latin1').includes('xl/workbook.xml'));

    const auditPage = await request(app, wdJar, 'GET', '/wakil-dekan/audit-log?tahap=Validasi');
    assert.strictEqual(auditPage.status, 200);
    assert(auditPage.body.includes('Menyetujui sebagian proposal [LKMM-TD]'));

    const notifResp = await request(app, wdJar, 'POST', '/notifications/read-all');
    assert.strictEqual(notifResp.status, 200);

    const samplePdf = await request(app, wdJar, 'GET', '/uploads/proposals/proposal_lkmm-td.pdf');
    assert.strictEqual(samplePdf.status, 200);
    assert(samplePdf.buffer.slice(0, 5).toString('latin1') === '%PDF-');

    // 3. Cross-Role Flow: Ormawa Buat Draft -> Submit -> Staff Keuangan Minta Revisi -> Ormawa Detail (4A & 4B) -> Resubmit -> Staff Keuangan Setuju -> WD Validasi -> Ormawa Unggah Nota -> Staff Keuangan Verifikasi Nota
    const ormawaDash = await request(app, ormawaJar, 'GET', '/ormawa/dashboard');
    assert.strictEqual(ormawaDash.status, 200);
    assert(ormawaDash.body.includes('Aktivitas Terbaru'));

    const dummyPdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'latin1');
    const mpCreate = buildMultipart(
      {
        nama_kegiatan: 'Pelatihan Kepemimpinan FTI',
        kode: '[PK-FTI]',
        tanggal_pelaksanaan: '2026-12-29',
        ormawa_id: '1',
        periode: 'Semester Ganjil 2026',
        deskripsi: 'Pelatihan kepemimpinan pengurus baru BEM FTI.',
        submitAction: 'draft',
        'komponen[]': ['Konsumsi', 'Modul'],
        'biaya[]': ['1500000', '500000'],
        'keterangan[]': ['60 orang', '60 paket'],
      },
      [{ field: 'dokumen_pdf', filename: 'pk-fti.pdf', contentType: 'application/pdf', content: dummyPdf }]
    );

    const createDraftResp = await request(app, ormawaJar, 'POST', '/ormawa/proposals/buat', mpCreate.body, {
      'Content-Type': mpCreate.contentType,
      Accept: 'application/json',
    });
    assert.strictEqual(createDraftResp.status, 200);
    const createdProp = JSON.parse(createDraftResp.body).data;
    assert.strictEqual(createdProp.status, 'draft_ormawa');
    assert.strictEqual(createdProp.total_diajukan, 2000000);

    // Submit the draft (FR-05)
    const mpSubmit = buildMultipart({
      nama_kegiatan: 'Pelatihan Kepemimpinan FTI',
      kode: '[PK-FTI]',
      tanggal_pelaksanaan: '2026-12-29',
      ormawa_id: '1',
      periode: 'Semester Ganjil 2026',
      deskripsi: 'Pelatihan kepemimpinan pengurus baru BEM FTI.',
      submitAction: 'submit',
      'komponen[]': ['Konsumsi', 'Modul'],
      'biaya[]': ['1500000', '500000'],
      'keterangan[]': ['60 orang', '60 paket'],
    });
    const submitResp = await request(app, ormawaJar, 'POST', `/ormawa/proposals/${createdProp.id}/edit`, mpSubmit.body, {
      'Content-Type': mpSubmit.contentType,
      Accept: 'application/json',
    });
    assert.strictEqual(submitResp.status, 200);
    assert.strictEqual(JSON.parse(submitResp.body).data.status, 'menunggu_verifikasi');

    // Staff Keuangan views and requests revision (FR-11)
    const skList = await request(app, skJar, 'GET', '/staff-keuangan/proposals');
    assert.strictEqual(skList.status, 200);
    assert(skList.body.includes('[PK-FTI]'));

    const skRev = await request(app, skJar, 'POST', `/staff-keuangan/proposals/${createdProp.id}/verifikasi`, {
      keputusan: 'revisi',
      catatan: 'Lampirkan daftar hadir panitia pada dokumen proposal.',
    });
    assert.strictEqual(skRev.status, 200);

    // Ormawa inspects Detail Proposal -> verifies Status (4B) and Staff Keuangan Riwayat Pengajuan (4A)
    const ormawaDetailRev = await request(app, ormawaJar, 'GET', `/ormawa/proposals/${createdProp.id}`);
    assert.strictEqual(ormawaDetailRev.status, 200);
    assert(ormawaDetailRev.body.includes('Status Proposal Saat Ini: Perlu Revisi'));
    assert(ormawaDetailRev.body.includes('Meminta revisi proposal [PK-FTI]'));
    assert(ormawaDetailRev.body.includes('Lampirkan daftar hadir panitia pada dokumen proposal.'));
    assert(ormawaDetailRev.body.includes('Siti Rahmawati, S.E. (Staff Keuangan)'));

    // Riwayat Pengajuan (4A) hanya memuat aktivitas Staff Keuangan; aksi Ormawa sendiri tidak ikut tampil
    const riwayatStart = ormawaDetailRev.body.indexOf('Riwayat Pengajuan');
    const riwayatEnd = ormawaDetailRev.body.indexOf('Dokumen Proposal', riwayatStart);
    const riwayatHtml = ormawaDetailRev.body.slice(riwayatStart, riwayatEnd);
    assert(riwayatHtml.includes('Staff Keuangan'));
    assert(!riwayatHtml.includes('Pengurus Ormawa'));

    // Cakupan audit log per role: Wakil Dekan tidak melihat tahap Pengajuan/Nota, Staff Keuangan tidak melihat Validasi
    const wdAuditScoped = await request(app, wdJar, 'GET', '/wakil-dekan/audit-log?tahap=Pengajuan');
    assert.strictEqual(wdAuditScoped.status, 200);
    assert(!wdAuditScoped.body.includes('Meminta revisi proposal [PK-FTI]'));
    const skAuditScoped = await request(app, skJar, 'GET', '/staff-keuangan/audit-log?tahap=Validasi');
    assert.strictEqual(skAuditScoped.status, 200);
    assert(!skAuditScoped.body.includes('Menyetujui sebagian proposal [LKMM-TD]'));

    // Ormawa resubmits revised proposal (FR-06)
    const resubmitResp = await request(app, ormawaJar, 'POST', `/ormawa/proposals/${createdProp.id}/edit`, mpSubmit.body, {
      'Content-Type': mpSubmit.contentType,
      Accept: 'application/json',
    });
    assert.strictEqual(resubmitResp.status, 200);
    assert.strictEqual(JSON.parse(resubmitResp.body).data.status, 'menunggu_verifikasi');

    // Staff Keuangan approves proposal -> moves to Wakil Dekan
    const skApprove = await request(app, skJar, 'POST', `/staff-keuangan/proposals/${createdProp.id}/verifikasi`, {
      keputusan: 'setuju',
      catatan: 'Revisi daftar panitia sudah lengkap.',
    });
    assert.strictEqual(skApprove.status, 200);

    // Ormawa sees updated status 'Menunggu validasi' and both Staff Keuangan logs chronologically
    const ormawaDetailWaitWd = await request(app, ormawaJar, 'GET', `/ormawa/proposals/${createdProp.id}`);
    assert.strictEqual(ormawaDetailWaitWd.status, 200);
    assert(ormawaDetailWaitWd.body.includes('Status Proposal Saat Ini: Menunggu validasi'));
    assert(ormawaDetailWaitWd.body.includes('Menyetujui verifikasi proposal [PK-FTI]'));
    assert(ormawaDetailWaitWd.body.includes('Revisi daftar panitia sudah lengkap.'));

    // Wakil Dekan validates and approves [PK-FTI]
    const dbAfterSk = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
    const pkProp = dbAfterSk.proposals.find((p) => p.id === createdProp.id);
    if (pkProp && pkProp.dokumen_pdf) {
      createdFiles.push(path.join(__dirname, '..', 'public', pkProp.dokumen_pdf));
    }
    const pkRabItems = dbAfterSk.rabItems.filter((r) => r.proposal_id === createdProp.id);
    assert.strictEqual(pkRabItems.length, 2);

    const wdApprovePk = await request(app, wdJar, 'POST', `/wakil-dekan/proposals/${createdProp.id}/finalkan`, {
      items: pkRabItems.map((r) => ({ id: r.id, keputusan: 'setuju', nominal_disetujui: r.biaya_diajukan, catatan_wd: '' })),
    });
    assert.strictEqual(wdApprovePk.status, 200);
    assert.strictEqual(JSON.parse(wdApprovePk.body).data.status, 'disetujui');

    // Ormawa uploads Nota Belanja (FR-08)
    const mpNota = buildMultipart(
      {
        nota_komponen: 'Konsumsi & Modul',
        nota_nominal: '1950000',
      },
      [{ field: 'nota_files', filename: 'nota-pk-fti.pdf', contentType: 'application/pdf', content: dummyPdf }]
    );
    const uploadNotaResp = await request(app, ormawaJar, 'POST', `/ormawa/laporan/${createdProp.id}/nota`, mpNota.body, {
      'Content-Type': mpNota.contentType,
      Accept: 'application/json',
    });
    assert.strictEqual(uploadNotaResp.status, 200);

    const dbAfterNota = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
    for (const n of dbAfterNota.notaBelanja) {
      if (n.proposal_id === createdProp.id) {
        createdFiles.push(path.join(__dirname, '..', 'public', n.file_pdf));
      }
    }

    // Staff Keuangan opens Split View (FR-22) and approves Nota
    const splitView = await request(app, skJar, 'GET', `/staff-keuangan/nota/${createdProp.id}/verifikasi`);
    assert.strictEqual(splitView.status, 200);
    assert(splitView.body.includes('Proposal &amp; RAB'));
    assert(splitView.body.includes('Nota Belanja'));
    assert(splitView.body.includes('Sesuai RAB'));

    const skVerifyNota = await request(app, skJar, 'POST', `/staff-keuangan/nota/${createdProp.id}/verifikasi`, {
      keputusan: 'setuju',
      catatan: 'Semua kuitansi valid.',
    });
    assert.strictEqual(skVerifyNota.status, 200);

    // Staff Keuangan Laporan Serapan & Export (FR-15, FR-16, FR-18)
    const skLaporan = await request(app, skJar, 'GET', '/staff-keuangan/laporan');
    assert.strictEqual(skLaporan.status, 200);
    assert(skLaporan.body.includes('[PK-FTI]'));
    assert.strictEqual((await request(app, skJar, 'GET', '/staff-keuangan/laporan/export/pdf')).status, 200);
    assert.strictEqual((await request(app, skJar, 'GET', '/staff-keuangan/laporan/export/excel')).status, 200);

    // 4. Role Sistem (FR-19, FR-21, Pengelolaan Sistem)
    const sysDash = await request(app, sysJar, 'GET', '/sistem/dashboard');
    assert.strictEqual(sysDash.status, 200);
    assert(sysDash.body.includes('Fungsi Otomasi Sistem'));

    const sysReminderPage = await request(app, sysJar, 'GET', '/sistem/pengingat');
    assert.strictEqual(sysReminderPage.status, 200);
    assert(sysReminderPage.body.includes('[Dies Natalis]'));

    const runRemResp = await request(app, sysJar, 'POST', '/sistem/pengingat/jalankan', {});
    assert.strictEqual(runRemResp.status, 200);
    const remJson = JSON.parse(runRemResp.body);
    assert(remJson.data.sentCount >= 1, 'Expected at least 1 reminder notification for un-submitted nota');

    const sysAudit = await request(app, sysJar, 'GET', '/sistem/audit-log?tahap=Sistem');
    assert.strictEqual(sysAudit.status, 200);
    assert(sysAudit.body.includes('Mengirim pengingat batas waktu nota [Dies Natalis]'));

    const sysUsersPage = await request(app, sysJar, 'GET', '/sistem/pengguna');
    assert.strictEqual(sysUsersPage.status, 200);
    assert(sysUsersPage.body.includes('Administrator Sistem'));

    console.log('SEMUA TES INTEGRASI 4-ROLE DANAORMAWA BERHASIL (100% PASS)!');
  } finally {
    for (const f of createdFiles) {
      if (fs.existsSync(f)) {
        try {
          fs.unlinkSync(f);
        } catch (_e) {}
      }
    }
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
