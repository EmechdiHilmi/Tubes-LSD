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

    if (payload) {
      req.push(payload);
    }
    req.push(null);
  });
}

async function run() {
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
    assert(badLogin.body.includes('Kata sandi yang Anda masukkan salah'));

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
    assert.strictEqual(ormawaLogin.headers.location, '/role-info');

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
    assert(dash.body.includes('[LKMM-TD]'));
    assert(dash.body.includes('Proposal Perlu Validasi'));

    const listAll = await request(app, wdJar, 'GET', '/wakil-dekan/proposals?periode=all');
    assert.strictEqual(listAll.status, 200);
    assert(listAll.body.includes('Menampilkan 1–6 dari 14 proposal'));
    assert(!listAll.body.includes('[Pekan Ilmiah]'), 'Unverified proposal must not appear');
    assert(!listAll.body.includes('[Expo Ormawa]'), 'Revisi staff proposal must not appear');

    const unverifiedDetail = await request(app, wdJar, 'GET', '/wakil-dekan/proposals/15/validasi');
    assert.strictEqual(unverifiedDetail.status, 404);

    // Filter test
    const filteredList = await request(app, wdJar, 'GET', '/wakil-dekan/proposals?search=LKMM');
    assert.strictEqual(filteredList.status, 200);
    assert(filteredList.body.includes('Menampilkan 1–1 dari 1 proposal'));

    // 3. FR-13, FR-14, FR-17: Save draft on Proposal 1 ([LKMM-TD])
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

    // Verify missing note rejected on finalize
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

    // 4. FR-15, FR-16, FR-18: Laporan Serapan + PDF + Excel export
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
    assert.strictEqual(xlsxResp.buffer[0], 0x50); // 'P'
    assert.strictEqual(xlsxResp.buffer[1], 0x4b); // 'K'
    assert(xlsxResp.buffer.toString('latin1').includes('xl/workbook.xml'));

    // 5. FR-19 & FR-20: Audit Log & Notifications + Sample Proposal PDF
    const auditPage = await request(app, wdJar, 'GET', '/wakil-dekan/audit-log?tahap=Validasi');
    assert.strictEqual(auditPage.status, 200);
    assert(auditPage.body.includes('Menyetujui sebagian proposal [LKMM-TD]'));

    const notifResp = await request(app, wdJar, 'POST', '/wakil-dekan/notifications/read-all');
    assert.strictEqual(notifResp.status, 200);

    const samplePdf = await request(app, wdJar, 'GET', '/uploads/proposals/proposal_lkmm-td.pdf');
    assert.strictEqual(samplePdf.status, 200);
    assert(samplePdf.buffer.slice(0, 5).toString('latin1') === '%PDF-');

    console.log('SEMUA TES INTEGRASI WAKIL DEKAN BERHASIL (100% PASS)!');
  } finally {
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
