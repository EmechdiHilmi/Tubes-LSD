// Route bersama untuk fitur yang memang dipakai lebih dari satu role:
//  - Laporan serapan anggaran + ekspor PDF/Excel (FR-15, FR-16): Staff Keuangan & Wakil Dekan
//  - Audit log per tahap (FR-19): Staff Keuangan, Wakil Dekan, Sistem
// Sebelumnya blok ini disalin-tempel di tiap file route. Sekarang satu sumber kebenaran.
const {
  getLaporanSerapan,
  listAuditLogs,
} = require('../../lib/store');
const { buildLaporanPdf, buildLaporanExcel } = require('../../lib/exportReport');

const ALL_TAHAP = ['Pengajuan', 'Verifikasi', 'Validasi', 'Nota', 'Sistem'];

// Pembagian tanggung jawab audit log:
//  - Staff Keuangan : tahap yang ia tangani (Pengajuan masuk, Verifikasi proposal, Nota)
//  - Wakil Dekan    : tahap Verifikasi (konteks) dan Validasi miliknya
//  - Sistem         : seluruh tahap (pengawas), termasuk aktivitas otomatis Sistem
const AUDIT_SCOPE = {
  staff_keuangan: ['Pengajuan', 'Verifikasi', 'Nota'],
  wakil_dekan: ['Verifikasi', 'Validasi'],
  admin: ALL_TAHAP,
};

const DEFAULT_PERIODE = 'Semester Ganjil 2026';

function safePeriodeSlug(periode) {
  return String(periode).toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

function mountLaporanRoutes(router, { basePath, viewPath }) {
  router.get('/laporan', async (req, res, next) => {
    try {
      const periode = req.query.periode || DEFAULT_PERIODE;
      const laporan = await getLaporanSerapan({ periode });
      res.render(viewPath, {
        pageTitle: 'Laporan Serapan',
        activeNav: 'laporan',
        basePath,
        laporan,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/laporan/export/pdf', async (req, res, next) => {
    try {
      const periode = req.query.periode || DEFAULT_PERIODE;
      const laporan = await getLaporanSerapan({ periode });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="laporan-serapan-${safePeriodeSlug(periode)}.pdf"`);
      res.send(buildLaporanPdf(laporan));
    } catch (err) {
      next(err);
    }
  });

  router.get('/laporan/export/excel', async (req, res, next) => {
    try {
      const periode = req.query.periode || DEFAULT_PERIODE;
      const laporan = await getLaporanSerapan({ periode });
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader('Content-Disposition', `attachment; filename="laporan-serapan-${safePeriodeSlug(periode)}.xlsx"`);
      res.send(buildLaporanExcel(laporan));
    } catch (err) {
      next(err);
    }
  });
}

function mountAuditRoute(router, { basePath, viewPath, role, pageTitle = 'Audit Log' }) {
  const tahapIn = AUDIT_SCOPE[role] || ALL_TAHAP;

  router.get('/audit-log', async (req, res, next) => {
    try {
      const { search = '', role: roleFilter = 'all', tahap = 'all', periode = 'all', page = 1 } = req.query;
      const result = await listAuditLogs({
        search,
        role: roleFilter,
        tahap,
        periode,
        tahapIn,
        includePasswordAudit: role === 'admin',
        limit: 8,
        page,
      });
      res.render(viewPath, {
        pageTitle,
        activeNav: 'audit',
        basePath,
        tahapOptions: tahapIn,
        result,
        filters: { search, role: roleFilter, tahap, periode },
      });
    } catch (err) {
      next(err);
    }
  });
}

module.exports = { AUDIT_SCOPE, mountLaporanRoutes, mountAuditRoute };
