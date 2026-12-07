require('dotenv').config();
const path = require('path');
const express = require('express');
const session = require('express-session');

const { initDatabase, getMode } = require('./lib/db');
const { attachUserContext } = require('./lib/authMiddleware');
const authRoutes = require('./routes/auth');
const wakilDekanRoutes = require('./routes/wakilDekan');

async function createApp() {
  await initDatabase();

  const app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, 'views'));

  app.use(express.urlencoded({ extended: true }));
  app.use(express.json());
  app.use(express.static(path.join(__dirname, 'public')));

  app.use(
    session({
      secret: process.env.SESSION_SECRET || 'danaormawa_dev_secret_key_2026',
      resave: false,
      saveUninitialized: false,
      cookie: {
        httpOnly: true,
        sameSite: 'lax',
      },
    })
  );

  app.use(attachUserContext);

  app.use('/', authRoutes);
  app.use('/wakil-dekan', wakilDekanRoutes);

  app.use((req, res) => {
    res.status(404).render('error', {
      title: 'Halaman Tidak Ditemukan',
      statusCode: 404,
      message: 'Halaman yang Anda cari tidak tersedia.',
      backUrl: '/',
    });
  });

  app.use((err, req, res, _next) => {
    console.error('[Server Error]', err);
    res.status(err.statusCode || 500).render('error', {
      title: 'Terjadi Kesalahan',
      statusCode: err.statusCode || 500,
      message: err.message || 'Terjadi kesalahan pada server.',
      backUrl: '/',
    });
  });

  return app;
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  createApp()
    .then((app) => {
      app.listen(port, () => {
        console.log(`DanaOrmawa berjalan di http://localhost:${port} (mode: ${getMode()})`);
      });
    })
    .catch((err) => {
      console.error('Gagal menjalankan server:', err);
      process.exit(1);
    });
}

module.exports = { createApp };
