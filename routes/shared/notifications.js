// Endpoint notifikasi (tandai dibaca) yang dipakai semua role.
// Setiap role memasangnya di bawah awalan URL-nya sendiri, mis. /ormawa/notifications/read-all.
const { markNotificationRead, markAllNotificationsRead } = require('../../lib/store');

function mountNotificationRoutes(router) {
  router.post('/notifications/read-all', async (req, res, next) => {
    try {
      const u = req.session.user;
      await markAllNotificationsRead(u.id, u.role, u.ormawa_id);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.post('/notifications/:id/read', async (req, res, next) => {
    try {
      const u = req.session.user;
      await markNotificationRead(req.params.id, u.id, u.role, u.ormawa_id);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });
}

module.exports = { mountNotificationRoutes };
