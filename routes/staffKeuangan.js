const express = require('express');
const router = express.Router();

router.use((req, res, next) => {
    res.locals.basePath = '/staff-keuangan';
    res.locals.roleLabel = 'Staff Keuangan';
    next();
});

const page = (view) => (req, res) => res.render(`staff-keuangan/${view}`);

router.get('/dashboard', page('dashboard'));
router.get('/proposals', page('proposals'));
router.get('/proposals/:id/verifikasi', page('verifikasi'));
router.get('/nota', page('nota'));
router.get('/nota/:id/verifikasi', page('verifikasi-nota'));
router.get('/laporan', page('laporan'));
router.get('/audit-log', page('audit'));

module.exports = router;