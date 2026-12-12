// Perpindahan halaman Masuk <-> Lupa Kata Sandi tanpa muat ulang halaman.
// Urutan: isi form keluar -> panel DanaOrmawa dan panel form bertukar posisi (dengan efek tertinggal pada isi panel)
// -> isi form baru masuk satu per satu. Bila gagal (jaringan, dll.) otomatis jatuh ke perpindahan halaman biasa.
(function () {
  var page = document.querySelector('.login-page');
  if (!page) return;

  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var isNarrow = function () { return window.matchMedia('(max-width: 900px)').matches; };
  var STORE = 'danaormawa.authLayout';
  var EASE = 'cubic-bezier(.65,0,.15,1)';
  var SLIDE = 950;
  var busy = false;

  function read(key) { try { return sessionStorage.getItem(key); } catch (e) { return null; } }
  function write(key, val) { try { sessionStorage.setItem(key, val); } catch (e) { /* abaikan */ } }

  function panels() {
    return {
      brand: page.querySelector('.login-brand'),
      inner: page.querySelector('.brand-inner'),
      form: page.querySelector('.login-form-panel')
    };
  }

  // Geser kedua panel dari posisi lama ke posisi barunya (teknik FLIP: kelas tata letak sudah diganti lebih dulu).
  function slidePanels(toNormal) {
    var p = panels();
    var dir = toNormal ? 1 : -1;
    var opts = { duration: SLIDE, easing: EASE };
    p.brand.animate([{ transform: 'translateX(' + dir * 100 + '%)' }, { transform: 'none' }], opts);
    p.form.animate([{ transform: 'translateX(' + -dir * 100 + '%)' }, { transform: 'none' }], opts);
    // Isi panel DanaOrmawa sedikit tertinggal lalu menyusul: memberi kesan bobot dan kedalaman.
    p.inner.animate([{ transform: 'translateX(' + dir * 120 + 'px)' }, { transform: 'none' }], { duration: SLIDE + 250, easing: EASE });
  }

  function bind() {
    var pr = page.querySelector('.brand-art');
    if (pr && reduceMotion && pr.pauseAnimations) pr.pauseAnimations();
  }

  var layout = page.getAttribute('data-auth-layout') || 'normal';
  var previous = read(STORE);
  write(STORE, layout);

  // Tiba lewat redirect biasa (mis. selesai reset sandi -> /login) dengan tata letak berbeda: tetap digeser halus.
  if (previous && previous !== layout && !reduceMotion && !isNarrow() && page.animate) {
    slidePanels(layout === 'normal');
    page.classList.add('from-swap');
  }
  bind();

  function setLayout(newLayout) {
    page.classList.toggle('is-reverse', newLayout === 'reverse');
    page.setAttribute('data-auth-layout', newLayout);
    layout = newLayout;
    write(STORE, newLayout);
  }

  function morphTo(url, push) {
    if (busy) return;
    busy = true;
    var panel = panels().form;
    var card = panel.querySelector('.login-card');

    var leave = card && card.animate
      ? card.animate(
          [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(12px) scale(.985)' }],
          { duration: 280, easing: 'ease-in', fill: 'forwards' }
        ).finished
      : Promise.resolve();

    var load = fetch(url, { credentials: 'same-origin', headers: { 'X-Requested-With': 'auth-swap' } }).then(function (r) {
      if (!r.ok || r.redirected) throw new Error('tidak bisa ditukar');
      return r.text();
    }).then(function (html) {
      var doc = new DOMParser().parseFromString(html, 'text/html');
      var np = doc.querySelector('.login-page');
      var nf = doc.querySelector('.login-form-panel');
      if (!np || !nf) throw new Error('struktur tidak cocok');
      return { layout: np.getAttribute('data-auth-layout') || 'normal', html: nf.innerHTML, title: doc.title };
    });

    Promise.all([leave, load]).then(function (res) {
      var data = res[1];
      var changes = data.layout !== layout;
      var slide = changes && !isNarrow() && !reduceMotion && page.animate;

      panel.innerHTML = data.html;
      panel.style.setProperty('--base', slide ? '.62s' : '.12s');
      var newCard = panel.querySelector('.login-card');
      if (newCard) newCard.style.setProperty('--d', slide ? '.5s' : '.05s');
      if (data.title) document.title = data.title;
      if (push) window.history.pushState({ authSwap: true }, '', url);

      if (changes) setLayout(data.layout);
      if (slide) slidePanels(data.layout === 'normal');

      var focusEl = panel.querySelector('[autofocus]');
      if (focusEl) window.setTimeout(function () { try { focusEl.focus({ preventScroll: true }); } catch (e) { /* abaikan */ } }, slide ? SLIDE : 400);
      busy = false;
    }).catch(function () {
      window.location.href = url;
    });
  }

  document.addEventListener('click', function (ev) {
    var link = ev.target.closest ? ev.target.closest('a[data-swap]') : null;
    if (!link || ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    var href = link.getAttribute('href');
    if (!href || reduceMotion || !window.fetch || !window.history.pushState) return; // biarkan tautan biasa
    ev.preventDefault();
    morphTo(href, true);
  });

  window.addEventListener('popstate', function () {
    if (reduceMotion || !window.fetch) { window.location.reload(); return; }
    morphTo(window.location.href, false);
  });
})();
