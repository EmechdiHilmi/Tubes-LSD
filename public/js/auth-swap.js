// Transisi halaman Masuk <-> Lupa Kata Sandi.
// Panel form bergeser ke kiri dan panel DanaOrmawa ke kanan (dan sebaliknya saat kembali).
// Tiap halaman tetap halaman sendiri; skrip ini hanya menganimasikan perpindahannya.
(function () {
  var page = document.querySelector('.login-page');
  if (!page) return;

  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var isNarrow = function () { return window.matchMedia('(max-width: 900px)').matches; };
  var layout = page.getAttribute('data-auth-layout') || 'normal';
  var STORE = 'danaormawa.authLayout';
  var DONE = 'danaormawa.authSwapped';
  var DURATION = 700;

  function read(key) { try { return sessionStorage.getItem(key); } catch (e) { return null; } }
  function write(key, val) { try { sessionStorage.setItem(key, val); } catch (e) { /* abaikan */ } }
  function clear(key) { try { sessionStorage.removeItem(key); } catch (e) { /* abaikan */ } }

  var previous = read(STORE);
  var swappedAway = read(DONE) === '1';
  clear(DONE);
  write(STORE, layout);

  // Datang dari halaman auth lain lewat tautan yang sudah dianimasikan: panel brand identik,
  // jadi lewati animasi masuk agar terlihat menyambung.
  if (swappedAway) page.classList.add('from-swap');

  // Datang lewat redirect (mis. selesai reset sandi -> /login) dengan tata letak berbeda: animasikan geserannya.
  if (!swappedAway && previous && previous !== layout && !reduceMotion && !isNarrow() && page.animate) {
    var brand = page.querySelector('.login-brand');
    var form = page.querySelector('.login-form-panel');
    var toNormal = layout === 'normal';
    var opts = { duration: DURATION, easing: 'cubic-bezier(.77,0,.18,1)' };
    brand.animate([{ transform: 'translateX(' + (toNormal ? '100%' : '-100%') + ')' }, { transform: 'none' }], opts);
    form.animate([{ transform: 'translateX(' + (toNormal ? '-100%' : '100%') + ')' }, { transform: 'none' }], opts);
    page.classList.add('from-swap');
  }

  if (reduceMotion) {
    var art = document.querySelector('.brand-art');
    if (art && art.pauseAnimations) art.pauseAnimations();
  }

  // Tautan yang berpindah antar halaman auth.
  var links = document.querySelectorAll('a[data-swap]');
  Array.prototype.forEach.call(links, function (link) {
    link.addEventListener('click', function (ev) {
      if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
      var href = link.getAttribute('href');
      if (!href || page.classList.contains('swapping')) return;
      ev.preventDefault();
      write(DONE, '1');
      if (reduceMotion) { window.location.href = href; return; }
      page.classList.add('swapping', link.getAttribute('data-swap') === 'reverse' ? 'swap-to-reverse' : 'swap-to-normal');
      window.setTimeout(function () { window.location.href = href; }, isNarrow() ? 280 : DURATION + 30);
    });
  });

  // Kembali lewat tombol Back (bfcache): pastikan tampilan tidak tertinggal di tengah animasi.
  window.addEventListener('pageshow', function (ev) {
    if (ev.persisted) page.classList.remove('swapping', 'swap-to-reverse', 'swap-to-normal');
  });
})();
