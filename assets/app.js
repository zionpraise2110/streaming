/* StreamPulse — free live TV browser. Data: iptv-org public API. */
(() => {
  'use strict';

  const PINNED = ['US', 'UK', 'CA'];
  const PAGE_SIZE = 60;
  const DIRECT_TIMEOUT_MS = 9000; // per-attempt watchdog; channels can have up to 6 attempts
  const SLOW_TIMEOUT_MS = 25000;  // extended budget once a source proves it is delivering data

  const $ = (id) => document.getElementById(id);
  const els = {
    search: $('search'), rows: $('rows'), grid: $('grid'), gridHead: $('grid-head'),
    gridTitle: $('grid-title'), gridCount: $('grid-count'), empty: $('empty'),
    sentinel: $('sentinel'), countryList: $('country-list'), categoryList: $('category-list'),
    countrySearch: $('country-search'), activeFilters: $('active-filters'),
    modal: $('player-modal'), video: $('video'), playerTitle: $('player-title'),
    playerSub: $('player-sub'), playerLogo: $('player-logo'), playerStatus: $('player-status'),
    btnFav: $('btn-fav'), btnClose: $('btn-close'), btnSurprise: $('btn-surprise'),
    favCount: $('fav-count'),
  };

  const store = {
    get favs() { try { return new Set(JSON.parse(localStorage.sp_favs || '[]')); } catch { return new Set(); } },
    set favs(s) { localStorage.sp_favs = JSON.stringify([...s]); },
    get recents() { try { return JSON.parse(localStorage.sp_recents || '[]'); } catch { return []; } },
    set recents(a) { localStorage.sp_recents = JSON.stringify(a.slice(0, 30)); },
    get hideOffline() { return localStorage.sp_hide_offline !== '0'; },
    set hideOffline(v) { localStorage.sp_hide_offline = v ? '1' : '0'; },
  };

  const state = {
    data: null,
    byId: new Map(),
    countryName: new Map(),
    catName: new Map(),
    cable: new Map(),      // id -> {brand, group} for official US cable channels
    view: 'home',          // home | favorites | recent | cable | browse
    query: '',
    country: null,
    category: null,
    filtered: [],
    rendered: 0,
    current: null,         // channel playing
    hls: null,
    playToken: 0,
  };

  /* ---------------- data ---------------- */

  async function loadData() {
    const res = await fetch('data/channels.json');
    if (!res.ok) throw new Error('Could not load channel catalog. Run: node scripts/update-channels.mjs');
    state.data = await res.json();
    for (const c of state.data.channels) state.byId.set(c.id, c);
    for (const c of state.data.countries) state.countryName.set(c.code, c);
    for (const c of state.data.categories) state.catName.set(c.id, c.name);
    // Optional US Cable overlay (scripts/extract-us-cable.mjs). Only channels
    // flagged official (network-run FAST/OTA/public feeds) power the section.
    try {
      const cres = await fetch('data/us-cable.json');
      if (cres.ok) {
        const cable = await cres.json();
        for (const c of cable.channels) {
          if (c.official && state.byId.has(c.id)) state.cable.set(c.id, c);
        }
      }
    } catch { /* section simply stays hidden */ }
  }

  /* ---------------- filtering ---------------- */

  const hasHealth = () => !!state.data.healthChecked;

  // The working set: everything, minus dead channels when the toggle is on.
  // Favorites/recents are exempt so a temporarily-down favorite doesn't vanish.
  // `live: false` marks streams that respond fine but serve looping recordings
  // (see scripts/check-live.mjs) — always hidden, since showing a 10-minute
  // reel as a live channel is worse than not listing it at all.
  function pool() {
    const real = state.data.channels.filter((c) => c.live !== false);
    if (!hasHealth() || !store.hideOffline) return real;
    const favs = store.favs;
    return real.filter((c) => c.ok !== false || favs.has(c.id));
  }

  function applyFilters() {
    const q = state.query.trim().toLowerCase();
    let list = pool();
    if (state.view === 'favorites') {
      const favs = store.favs;
      list = list.filter((c) => favs.has(c.id));
    } else if (state.view === 'recent') {
      const order = new Map(store.recents.map((id, i) => [id, i]));
      list = list.filter((c) => order.has(c.id)).sort((a, b) => order.get(a.id) - order.get(b.id));
    } else if (state.view === 'cable') {
      const GROUP_ORDER = ['News', 'Sports', 'Entertainment', 'Movies', 'Kids', 'Lifestyle', 'Music', 'Diginets', 'Religious', 'Shopping', 'Spanish'];
      list = list.filter((c) => state.cable.has(c.id)).sort((a, b) => {
        const ca = state.cable.get(a.id), cb = state.cable.get(b.id);
        return GROUP_ORDER.indexOf(ca.group) - GROUP_ORDER.indexOf(cb.group)
          || ca.brand.localeCompare(cb.brand)
          || a.name.localeCompare(b.name);
      });
    }
    if (state.country) list = list.filter((c) => c.country === state.country);
    if (state.category) list = list.filter((c) => c.categories.includes(state.category));
    if (q) list = list.filter((c) => c.name.toLowerCase().includes(q) || (c.network || '').toLowerCase().includes(q));
    // Verified-online channels first, dead ones last (stable within groups).
    if (hasHealth() && state.view !== 'recent' && state.view !== 'cable') {
      const rank = (c) => (c.ok === true ? 0 : c.ok === false ? 2 : 1);
      list = list.map((c, i) => [rank(c), i, c])
        .sort((a, b) => a[0] - b[0] || a[1] - b[1])
        .map((e) => e[2]);
    }
    state.filtered = list;
  }

  const isBrowsing = () =>
    state.view !== 'home' || state.query.trim() || state.country || state.category;

  /* ---------------- rendering ---------------- */

  function flagOf(code) { return state.countryName.get(code)?.flag || '🌐'; }

  function cardHtml(c) {
    const fav = store.favs.has(c.id) ? '<span class="fav-flag">♥</span>' : '';
    const logo = c.logo
      ? `<img loading="lazy" src="${c.logo}" alt="" onerror="this.outerHTML='<span class=placeholder>📺</span>'">`
      : '<span class="placeholder">📺</span>';
    const q = c.quality ? `<span class="badge q">${c.quality}</span>` : '';
    const live = c.ok === true ? '<span class="badge live"><span class="dot"></span>live</span>' : '';
    const off = c.ok === false ? '<span class="badge off-badge">offline</span>' : '';
    return `<div class="card${c.ok === false ? ' off' : ''}" data-id="${c.id}" title="${escapeAttr(c.name)}">
      <div class="card-logo">${logo}</div>
      <div class="card-body">
        <div class="card-name">${escapeHtml(c.name)} ${fav}</div>
        <div class="card-tags"><span>${flagOf(c.country)}</span>${live}${off}${q}<span>${escapeHtml(firstCat(c))}</span></div>
      </div>
    </div>`;
  }

  function firstCat(c) { return c.categories.length ? (state.catName.get(c.categories[0]) || c.categories[0]) : ''; }
  function escapeHtml(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function escapeAttr(s) { return escapeHtml(s).replace(/"/g, '&quot;'); }

  function renderMore() {
    const next = state.filtered.slice(state.rendered, state.rendered + PAGE_SIZE);
    if (!next.length) return;
    els.grid.insertAdjacentHTML('beforeend', next.map(cardHtml).join(''));
    state.rendered += next.length;
  }

  function renderGrid() {
    els.rows.innerHTML = '';
    els.grid.innerHTML = '';
    state.rendered = 0;
    els.gridHead.classList.remove('hidden');
    const parts = [];
    if (state.view === 'favorites') parts.push('Favorites');
    else if (state.view === 'recent') parts.push('Recently watched');
    else if (state.view === 'cable') parts.push('📺 US Cable');
    if (state.country) parts.push(`${flagOf(state.country)} ${state.countryName.get(state.country)?.name || state.country}`);
    if (state.category) parts.push(state.catName.get(state.category) || state.category);
    if (state.query.trim()) parts.push(`“${state.query.trim()}”`);
    els.gridTitle.textContent = parts.join(' · ') || 'All channels';
    els.gridCount.textContent = `${state.filtered.length.toLocaleString()} channels`;
    els.empty.classList.toggle('hidden', state.filtered.length > 0);
    renderMore();
  }

  function rowHtml(title, channels, filters) {
    if (!channels.length) return '';
    const cards = channels.slice(0, 25).map(cardHtml).join('');
    return `<section class="row-section">
      <div class="row-head"><h2>${title}</h2>
        <button class="see-all" data-filters='${JSON.stringify(filters)}'>See all →</button>
      </div>
      <div class="row-scroll">${cards}</div>
    </section>`;
  }

  function renderHome() {
    els.gridHead.classList.add('hidden');
    els.grid.innerHTML = '';
    els.empty.classList.add('hidden');
    state.rendered = 0;
    const chans = pool();
    const favs = store.favs;
    const recentOrder = new Map(store.recents.map((id, i) => [id, i]));
    const byCountry = (cc) => chans.filter((c) => c.country === cc);
    const byCat = (cat, cc) => chans.filter((c) => c.categories.includes(cat) && (!cc || c.country === cc));

    const rows = [
      rowHtml('❤️ Your favorites', chans.filter((c) => favs.has(c.id)), { view: 'favorites' }),
      rowHtml('🕘 Recently watched',
        chans.filter((c) => recentOrder.has(c.id)).sort((a, b) => recentOrder.get(a.id) - recentOrder.get(b.id)),
        { view: 'recent' }),
      rowHtml('📺 US Cable', shuffle(chans.filter((c) => state.cable.has(c.id) && c.ok !== false)), { view: 'cable' }),
      rowHtml('🇺🇸 United States', shuffle(byCountry('US')), { country: 'US' }),
      rowHtml('🇬🇧 United Kingdom', shuffle(byCountry('UK')), { country: 'UK' }),
      rowHtml('🇨🇦 Canada', shuffle(byCountry('CA')), { country: 'CA' }),
      rowHtml('📰 News', shuffle(byCat('news')), { category: 'news' }),
      rowHtml('⚽ Sports', shuffle(byCat('sports')), { category: 'sports' }),
      rowHtml('🎬 Movies', shuffle(byCat('movies')), { category: 'movies' }),
      rowHtml('🧒 Kids', shuffle(byCat('kids')), { category: 'kids' }),
      rowHtml('🎵 Music', shuffle(byCat('music')), { category: 'music' }),
      rowHtml('🌍 Around the world', shuffle(chans), {}),
    ];
    els.rows.innerHTML = rows.join('');
  }

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function renderActiveFilters() {
    const chips = [];
    if (state.country) chips.push({ k: 'country', label: `${flagOf(state.country)} ${state.countryName.get(state.country)?.name || state.country}` });
    if (state.category) chips.push({ k: 'category', label: state.catName.get(state.category) || state.category });
    if (state.view === 'favorites' || state.view === 'recent' || state.view === 'cable') {
      const labels = { favorites: '❤️ Favorites', recent: '🕘 Recent', cable: '📺 US Cable' };
      chips.push({ k: 'view', label: labels[state.view] });
    }
    els.activeFilters.classList.toggle('hidden', !chips.length);
    els.activeFilters.innerHTML = chips
      .map((c) => `<button class="filter-chip" data-clear="${c.k}">${c.label} ✕</button>`)
      .join('');
  }

  function render() {
    applyFilters();
    renderActiveFilters();
    updateSidebarActive();
    els.favCount.textContent = store.favs.size || '';
    if (isBrowsing()) renderGrid();
    else renderHome();
  }

  /* ---------------- sidebar ---------------- */

  function buildSidebar() {
    renderCategoryList();
    renderCountryList('');
    els.countrySearch.addEventListener('input', () => renderCountryList(els.countrySearch.value));

    const toggleWrap = $('offline-toggle-wrap');
    if (hasHealth()) {
      toggleWrap.classList.remove('hidden');
      const box = $('offline-toggle');
      box.checked = store.hideOffline;
      box.addEventListener('change', () => {
        store.hideOffline = box.checked;
        renderCategoryList();
        renderCountryList(els.countrySearch.value);
        render();
      });
    }
  }

  function renderCategoryList() {
    const catCounts = {};
    for (const c of pool())
      for (const cat of c.categories) catCounts[cat] = (catCounts[cat] || 0) + 1;
    const cats = state.data.categories
      .filter((c) => catCounts[c.id])
      .sort((a, b) => catCounts[b.id] - catCounts[a.id]);
    els.categoryList.innerHTML = cats
      .map((c) => `<button class="side-link" data-category="${c.id}">${c.name}<span class="count">${catCounts[c.id]}</span></button>`)
      .join('');
    updateSidebarActive();
  }

  function renderCountryList(filter) {
    const counts = {};
    for (const c of pool()) counts[c.country] = (counts[c.country] || 0) + 1;
    const f = filter.trim().toLowerCase();
    const all = state.data.countries
      .filter((c) => counts[c.code] && (!f || c.name.toLowerCase().includes(f)))
      .sort((a, b) => a.name.localeCompare(b.name));
    const pinned = PINNED.map((code) => all.find((c) => c.code === code)).filter(Boolean);
    const rest = all.filter((c) => !PINNED.includes(c.code));
    const link = (c, cls = '') =>
      `<button class="side-link ${cls}" data-country="${c.code}">${c.flag} ${escapeHtml(c.name)}<span class="count">${counts[c.code]}</span></button>`;
    els.countryList.innerHTML =
      pinned.map((c) => link(c, 'pinned')).join('') +
      (pinned.length && rest.length ? '<div class="chip-divider"></div>' : '') +
      rest.map((c) => link(c)).join('');
    updateSidebarActive();
  }

  function updateSidebarActive() {
    document.querySelectorAll('.side-link').forEach((el) => {
      const active =
        (el.dataset.view && el.dataset.view === state.view && !state.country && !state.category) ||
        (el.dataset.view === state.view && (state.view === 'favorites' || state.view === 'recent')) ||
        (el.dataset.country && el.dataset.country === state.country) ||
        (el.dataset.category && el.dataset.category === state.category);
      el.classList.toggle('active', !!active);
    });
  }

  /* ---------------- player ---------------- */

  // Hosts that never send Access-Control-Allow-Origin, so a direct browser
  // fetch is guaranteed to fail. Going straight to the proxy saves ~10s of
  // hls.js retries per attempt.
  const PROXY_ONLY_HOSTS = /(^|\.)(pluto\.tv|plutotv\.net|jmp2\.uk|warnermediacdn\.com|turnerlive\.[^/]*|akamaized\.net)$/i;

  function needsProxy(url) {
    try { return PROXY_ONLY_HOSTS.test(new URL(url).hostname); } catch { return false; }
  }

  function proxied(ch) {
    let u = `/proxy?url=${encodeURIComponent(ch.url)}`;
    if (ch.ua) u += `&ua=${encodeURIComponent(ch.ua)}`;
    if (ch.ref) u += `&ref=${encodeURIComponent(ch.ref)}`;
    return u;
  }

  function setStatus(msg) {
    els.playerStatus.classList.toggle('hidden', !msg);
    els.playerStatus.innerHTML = msg || '';
  }

  function stopPlayback() {
    state.playToken++;
    if (state.hls) { state.hls.destroy(); state.hls = null; }
    els.video.pause();
    els.video.removeAttribute('src');
    els.video.load();
  }

  function openPlayer(ch) {
    state.current = ch;
    els.modal.classList.remove('hidden');
    els.playerTitle.textContent = ch.name;
    const country = state.countryName.get(ch.country);
    const cats = ch.categories.map((c) => state.catName.get(c) || c).join(', ');
    els.playerSub.textContent = [
      `${country?.flag || ''} ${country?.name || ch.country}`.trim(),
      cats, ch.quality, ch.network,
    ].filter(Boolean).join(' · ');
    els.playerLogo.src = ch.logo || '';
    els.playerLogo.style.display = ch.logo ? '' : 'none';
    updateFavButton();

    const recents = store.recents.filter((id) => id !== ch.id);
    recents.unshift(ch.id);
    store.recents = recents;

    // Try every known source for the channel: direct first (when the stream
    // doesn't demand custom headers), then through the compatibility proxy.
    // Hosts known to omit CORS headers skip straight to the proxy so we don't
    // burn seconds on an attempt that can never succeed.
    const sources = [{ url: ch.url, ua: ch.ua, ref: ch.ref }, ...(ch.alts || [])];
    const attempts = [];
    for (const s of sources) {
      if (!s.ua && !s.ref && !needsProxy(s.url)) attempts.push(s.url);
      attempts.push(proxied(s));
    }
    tryPlay(ch, attempts, 0);
  }

  function tryPlay(ch, attempts, i) {
    const token = ++state.playToken;
    if (state.hls) { state.hls.destroy(); state.hls = null; }
    if (i >= attempts.length) {
      setStatus(`⚠️ <strong>${escapeHtml(ch.name)}</strong> isn't responding right now.<br>
        Free streams come and go — the broadcaster may be offline or geo-blocking this region.<br>
        Try another channel, or refresh the catalog with <code>node scripts/update-channels.mjs</code>.`);
      return;
    }
    setStatus(i === 0 ? '📡 Tuning in…' : `🔁 Trying another source (${i + 1}/${attempts.length})…`);
    const src = attempts[i];
    // Watchdog: abandon a source that shows no sign of life. If it *is*
    // delivering data (common on distant, high-latency servers), grant more
    // time rather than dropping a stream that would have played.
    let giveUp = setTimeout(fail, DIRECT_TIMEOUT_MS);
    let extended = false;
    function fail() {
      if (token === state.playToken) tryPlay(ch, attempts, i + 1);
    }
    function extendOnce() {
      if (extended || token !== state.playToken) return;
      extended = true;
      clearTimeout(giveUp);
      giveUp = setTimeout(fail, SLOW_TIMEOUT_MS);
      setStatus('📡 Buffering… (slow connection to this broadcaster)');
    }

    const onPlaying = () => { if (token === state.playToken) { clearTimeout(giveUp); setStatus(null); } };
    els.video.addEventListener('playing', onPlaying, { once: true });

    if (window.Hls && Hls.isSupported()) {
      const hls = new Hls({
        maxBufferLength: 20,
        manifestLoadingTimeOut: DIRECT_TIMEOUT_MS - 2000,
        levelLoadingTimeOut: DIRECT_TIMEOUT_MS - 2000,
        // Fail over to the next source immediately instead of retrying a
        // source that is down or CORS-blocked.
        manifestLoadingMaxRetry: 0,
        levelLoadingMaxRetry: 1,
      });
      state.hls = hls;
      hls.on(Hls.Events.FRAG_LOADED, extendOnce);
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (!data.fatal || token !== state.playToken) return;
        clearTimeout(giveUp);
        tryPlay(ch, attempts, i + 1);
      });
      hls.loadSource(src);
      hls.attachMedia(els.video);
    } else if (els.video.canPlayType('application/vnd.apple.mpegurl')) {
      els.video.src = src;
      els.video.addEventListener('error', () => {
        if (token === state.playToken) { clearTimeout(giveUp); tryPlay(ch, attempts, i + 1); }
      }, { once: true });
      els.video.play().catch(() => {});
    } else {
      clearTimeout(giveUp);
      setStatus('This browser cannot play HLS streams.');
    }
  }

  function closePlayer() {
    stopPlayback();
    setStatus(null);
    els.modal.classList.add('hidden');
    state.current = null;
    render(); // refresh recents / fav hearts
  }

  function updateFavButton() {
    const faved = state.current && store.favs.has(state.current.id);
    els.btnFav.textContent = faved ? '♥ Favorited' : '♡ Favorite';
    els.btnFav.classList.toggle('faved', !!faved);
  }

  /* ---------------- events ---------------- */

  function wireEvents() {
    els.search.addEventListener('input', () => { state.query = els.search.value; render(); });

    document.addEventListener('click', (e) => {
      const card = e.target.closest('.card');
      if (card) { const ch = state.byId.get(card.dataset.id); if (ch) openPlayer(ch); return; }

      const seeAll = e.target.closest('.see-all');
      if (seeAll) {
        const f = JSON.parse(seeAll.dataset.filters);
        state.view = f.view || 'browse';
        state.country = f.country || null;
        state.category = f.category || null;
        if (!f.view && !f.country && !f.category) state.view = 'browse';
        render(); window.scrollTo(0, 0); return;
      }

      const chip = e.target.closest('.filter-chip');
      if (chip) {
        const k = chip.dataset.clear;
        if (k === 'country') state.country = null;
        if (k === 'category') state.category = null;
        if (k === 'view') state.view = 'home';
        if (!state.country && !state.category && state.view === 'browse') state.view = 'home';
        render(); return;
      }

      const side = e.target.closest('.side-link');
      if (side) {
        if (side.dataset.view) { state.view = side.dataset.view; state.country = null; state.category = null; state.query = ''; els.search.value = ''; }
        if (side.dataset.country) { state.country = state.country === side.dataset.country ? null : side.dataset.country; if (state.view === 'home' && !state.country) {} }
        if (side.dataset.category) { state.category = state.category === side.dataset.category ? null : side.dataset.category; }
        render(); window.scrollTo(0, 0);
      }
    });

    $('brand').addEventListener('click', (e) => {
      e.preventDefault();
      state.view = 'home'; state.country = null; state.category = null; state.query = '';
      els.search.value = '';
      render(); window.scrollTo(0, 0);
    });

    els.btnClose.addEventListener('click', closePlayer);
    $('modal-backdrop').addEventListener('click', closePlayer);
    els.btnFav.addEventListener('click', () => {
      if (!state.current) return;
      const favs = store.favs;
      favs.has(state.current.id) ? favs.delete(state.current.id) : favs.add(state.current.id);
      store.favs = favs;
      updateFavButton();
      els.favCount.textContent = favs.size || '';
    });

    els.btnSurprise.addEventListener('click', () => {
      const candidates = state.filtered.length ? state.filtered : pool();
      const playable = candidates.filter((c) => c.ok !== false);
      const from = playable.length ? playable : candidates;
      openPlayer(from[Math.floor(Math.random() * from.length)]);
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !els.modal.classList.contains('hidden')) closePlayer();
      if (e.key === '/' && document.activeElement !== els.search && els.modal.classList.contains('hidden')) {
        e.preventDefault(); els.search.focus();
      }
    });

    new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting && isBrowsing()) renderMore();
    }, { rootMargin: '600px' }).observe(els.sentinel);
  }

  /* ---------------- boot ---------------- */

  loadData()
    .then(() => {
      if (state.cable.size) {
        $('cable-link').classList.remove('hidden');
        $('cable-count').textContent = state.cable.size;
      }
      buildSidebar(); wireEvents(); render();
    })
    .catch((err) => {
      els.rows.innerHTML = `<div class="empty"><p>⚠️ ${escapeHtml(err.message)}</p></div>`;
    });
})();
