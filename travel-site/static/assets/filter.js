/* ==========================================================================
   목록 필터 (검색 · 지역 칩 · 지역페이지 탭) + 모바일 메뉴
   --------------------------------------------------------------------------
   카드는 빌드할 때 이미 HTML 로 만들어져 있습니다 (검색엔진이 그대로 읽습니다).
   이 스크립트는 만들어진 카드를 보여주거나 숨길 뿐입니다.
   ========================================================================== */

(function () {
  'use strict';

  document.querySelectorAll('.grid[id]').forEach(setupGrid);

  function setupGrid(grid) {
    const cards = Array.from(grid.querySelectorAll('.card'));
    if (!cards.length) return;

    const section  = grid.closest('.section') || document;
    const emptyMsg = section.querySelector('.empty');
    // 검색 중에 제목·개수를 바꿀 요소들 (없는 페이지도 있어서 전부 선택적입니다)
    const titleEl  = section.querySelector('.section-head h2[data-search]');
    const countEl  = section.querySelector('.search-count');
    const noteEl   = document.querySelector(`.search-note[data-target="${grid.id}"]`);
    const input    = document.querySelector(`input[data-target="${grid.id}"]`);
    const chipBox  = document.querySelector(`.chips[data-target="${grid.id}"]`);
    const tabBox   = document.querySelector(`.rtabs[data-target="${grid.id}"]`);
    const pickBox  = document.querySelector(`.picks[data-target="${grid.id}"]`);
    const genreBox = document.querySelector(`.gchips[data-target="${grid.id}"]`);
    const flagBox  = document.querySelector(`.flags[data-target="${grid.id}"]`);

    if (!input && !chipBox && !tabBox && !pickBox && !genreBox && !flagBox) return;   // 관련 글 목록 등은 그대로 둡니다

    // 검색어 · 지역 · 카테고리 · 장르 · 소문난/끌리는 을 함께 기억합니다 (하나를 바꿔도 나머지가 풀리지 않음)
    const state = { keyword: '', region: 'all', area: 'all', cat: 'all', genre: 'all', pick: 'all', flag: 'all' };
    const hasLimit = grid.classList.contains('limit-4');
    let sorted = false;   // 검색 관련도 순으로 재정렬한 상태인지

    /* 검색어 점수. 이름·태그·장소는 부분일치(가중치 큼), 본문(excerpt)은 토큰 완전일치(가중치 1)만.
       그래야 본문의 "처음이라면"·"한식이 안 맞으면" 같은 표현이 "라면"·"한식" 검색에 안 걸립니다.
       단어를 여러 개 넣으면 모든 단어가 어딘가에서는 걸려야 합니다(AND). */
    function tokenize(s) { return (s || '').split(/[\s·・.,()[\]"'!?:;~–—\/]+/); }
    function wholeToken(hay, term) {
      const tk = tokenize(hay);
      for (let i = 0; i < tk.length; i++) if (tk[i] === term) return true;
      return false;
    }
    function kwScore(card, terms) {
      if (!terms.length) return 1;
      const nm = card.dataset.sName || '', tg = card.dataset.sTag || '',
            pl = card.dataset.sPlace || '', tx = card.dataset.sText || '';
      let total = 0;
      for (let i = 0; i < terms.length; i++) {
        const term = terms[i];
        let s = 0;
        if (nm.indexOf(term) !== -1) s += 10;
        if (tg.indexOf(term) !== -1) s += 8;
        if (pl.indexOf(term) !== -1) s += 5;
        if (s === 0 && wholeToken(tx, term)) s += 1;
        if (s === 0) return 0;                 // 이 단어가 아무 데도 안 걸리면 탈락
        total += s;
      }
      return total;
    }

    function apply() {
      const kw = state.keyword.trim().toLowerCase();
      const terms = kw ? kw.split(/\s+/).filter(Boolean) : [];
      const filtering = !!kw || state.region !== 'all' || state.area !== 'all' || state.cat !== 'all' || state.genre !== 'all' || state.pick !== 'all' || state.flag !== 'all';
      let shown = 0;
      const hits = [];

      cards.forEach(card => {
        const okRegion = state.region === 'all' || card.dataset.region === state.region;
        const okArea   = state.area   === 'all' || card.dataset.area   === state.area;
        const okCat    = state.cat    === 'all' || card.dataset.cat    === state.cat;
        const okGenre  = state.genre  === 'all' || card.dataset.genre  === state.genre;
        const okPick   = state.pick   === 'all' || card.dataset.pick   === state.pick;
        const okFlag   = state.flag === 'all' || (' ' + (card.dataset.flags || '') + ' ').indexOf(' ' + state.flag + ' ') !== -1;
        const sc       = (okRegion && okArea && okCat && okGenre && okPick && okFlag) ? kwScore(card, terms) : 0;
        card.hidden = !(sc > 0);
        if (sc > 0) { shown++; if (kw) hits.push({ c: card, s: sc }); }
      });

      /* 검색 중이면 관련도 순으로 다시 정렬. 검색이 끝나면 원래(날짜) 순으로 되돌립니다. */
      if (kw && hits.length > 1) {
        hits.sort((a, b) => b.s - a.s);
        hits.forEach(h => grid.appendChild(h.c));
        sorted = true;
      } else if (sorted && !kw) {
        cards.forEach(c => grid.appendChild(c));
        sorted = false;
      }

      // 홈 목록은 평소 한 행(4개)만 보이지만, 검색 중에는 전체를 대상으로 합니다
      if (hasLimit) grid.classList.toggle('limit-4', !filtering);
      if (emptyMsg) emptyMsg.hidden = shown > 0;

      /* 검색 중인데 제목이 "최근 올라온 글" 로 남아 있으면 화면과 말이 안 맞습니다.
         제목을 "검색 결과" 로 바꾸고 개수를 붙입니다. 그리고 검색창 바로 아래에
         "N개가 검색되었습니다" 를 띄워서, 결과가 화면 아래에 있다는 것을 알립니다. */
      if (titleEl) {
        const def = titleEl.getAttribute('data-default') || '';
        const alt = titleEl.getAttribute('data-search') || def;
        if (def) titleEl.textContent = filtering ? alt : def;
      }
      if (countEl) {
        const tpl = noteEl ? (noteEl.getAttribute('data-tpl') || '') : '';
        countEl.hidden = !filtering || shown === 0;
        countEl.textContent = filtering && tpl ? tpl.replace('{n}', String(shown)) : '';
      }
      if (noteEl) {
        noteEl.hidden = !filtering;
        if (filtering) {
          noteEl.innerHTML = '';
          if (shown > 0) {
            const tpl = noteEl.getAttribute('data-tpl') || '';
            noteEl.append(tpl.replace('{n}', String(shown)) + ' ');
            const a = document.createElement('a');
            a.href = '#' + grid.id;
            a.className = 'search-jump';
            a.textContent = (noteEl.getAttribute('data-jump') || '') + ' \u2193';
            noteEl.appendChild(a);
          } else {
            noteEl.textContent = noteEl.getAttribute('data-none') || '';
          }
        }
      }
    }

    if (input) {
      input.addEventListener('input', () => { state.keyword = input.value; apply(); });

      /* 주소에 ?q= 가 있으면 그것으로 시작합니다.
         글 하단 태그 칩이 /?q=노포 로 보내는데, 태그별 페이지를 따로 만들지
         않고도 눌렀을 때 결과가 나오게 하는 방법입니다. */
      try {
        const q = new URLSearchParams(location.search).get('q');
        if (q) {
          input.value = q;
          state.keyword = q;
          apply();
          // 결과가 화면 아래에 있어 못 찾는 일이 있었습니다. 목록으로 옮겨 줍니다.
          if (grid.scrollIntoView) {
            setTimeout(() => grid.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120);
          }
        }
      } catch (e) { /* 구형 브라우저는 그냥 넘어갑니다 */ }
    }

    if (chipBox) {
      chipBox.addEventListener('click', e => {
        const btn = e.target.closest('.chip');
        if (!btn) return;
        chipBox.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
        btn.classList.add('active');
        state.region = btn.dataset.region;
        apply();
      });
    }

    // 동네 칩은 이제 필터가 아니라 동네 페이지(/en/seoul/myeongdong)로 가는 링크입니다.

    // 카테고리 탭(여행지/맛집)과 장르 칩(국밥·냉면…)은 목록을 나누는 두 방식이라
    // 서로를 풉니다. 하나를 누르면 다른 쪽은 "전체" 로 되돌립니다.

    // 장르 칩을 고르면 위 "음식 종류로 좁히기" 버튼에도 고른 값을 그대로 보여줍니다
    // (filterBarHTML 이 만든 .fbtn-label/.fbtn-value 를 켜고 끕니다).
    const genreFbtn = document.querySelector('.fbtn[data-panel="fp-genre"]');
    function paintGenreBtn(activeChip) {
      if (!genreFbtn) return;
      const label = genreFbtn.querySelector('.fbtn-label');
      const value = genreFbtn.querySelector('.fbtn-value');
      if (!label || !value) return;
      const isAll = !activeChip || activeChip.dataset.genre === 'all';
      label.hidden = !isAll;
      value.hidden = isAll;
      value.textContent = isAll ? '' : (activeChip.dataset.label || '');
      genreFbtn.classList.toggle('is-set', !isAll);
    }

    function resetGenre() {
      if (!genreBox) return;
      genreBox.querySelectorAll('.gchip').forEach(b => b.classList.remove('on'));
      const first = genreBox.querySelector('.gchip[data-genre="all"]') || genreBox.querySelector('.gchip');
      if (first) first.classList.add('on');
      state.genre = 'all';
      paintGenreBtn(first);
    }
    function resetCat() {
      if (!tabBox) return;
      tabBox.querySelectorAll('.rtab').forEach(b => b.classList.remove('on'));
      const first = tabBox.querySelector('.rtab[data-cat="all"]') || tabBox.querySelector('.rtab');
      if (first) first.classList.add('on');
      state.cat = 'all';
    }

    if (tabBox) {
      tabBox.addEventListener('click', e => {
        const btn = e.target.closest('.rtab');
        if (!btn) return;
        tabBox.querySelectorAll('.rtab').forEach(b => b.classList.remove('on'));
        btn.classList.add('on');
        state.cat = btn.dataset.cat;
        if (state.cat !== 'all') resetGenre();
        apply();
      });
    }

    if (genreBox) {
      genreBox.addEventListener('click', e => {
        const btn = e.target.closest('.gchip');
        if (!btn) return;
        genreBox.querySelectorAll('.gchip').forEach(b => b.classList.remove('on'));
        btn.classList.add('on');
        state.genre = btn.dataset.genre;
        if (state.genre !== 'all') resetCat();
        paintGenreBtn(btn);
        apply();
      });
    }

    /* 홈 상단 "이런 곳만 보기" 칩 — 한 번에 하나, 다시 누르면 해제. 결과는 아래 목록에 나오므로 목록으로 옮겨 줍니다. */
    if (flagBox) {
      flagBox.addEventListener('click', e => {
        const btn = e.target.closest('.flag');
        if (!btn) return;
        const on = !btn.classList.contains('on');
        flagBox.querySelectorAll('.flag').forEach(b => { b.classList.remove('on'); b.setAttribute('aria-pressed', 'false'); });
        if (on) { btn.classList.add('on'); btn.setAttribute('aria-pressed', 'true'); }
        state.flag = on ? btn.dataset.flag : 'all';
        apply();
        if (on && grid.scrollIntoView) grid.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }

    if (pickBox) {
      pickBox.addEventListener('click', e => {
        const btn = e.target.closest('.pick');
        if (!btn) return;
        pickBox.querySelectorAll('.pick').forEach(b => b.classList.remove('on'));
        btn.classList.add('on');
        state.pick = btn.dataset.pick;
        apply();
      });
    }
  }

  /* ---------------------------------------------------------------------
     지역 페이지 필터 바 — "동네" · "음식 종류" 버튼을 누르면 그 아래 패널이
     펼쳐집니다 (build.js 의 filterBarHTML). 한 번에 하나만 열어 둡니다.
     --------------------------------------------------------------------- */
  document.querySelectorAll('.fbar').forEach(bar => {
    const buttons = Array.from(bar.querySelectorAll('.fbtn'));
    buttons.forEach(btn => {
      btn.addEventListener('click', () => {
        const panel = document.getElementById(btn.getAttribute('data-panel'));
        if (!panel) return;
        const willOpen = panel.hidden;
        buttons.forEach(b => {
          const p = document.getElementById(b.getAttribute('data-panel'));
          if (p && p !== panel) { p.hidden = true; b.classList.remove('open'); b.setAttribute('aria-expanded', 'false'); }
        });
        panel.hidden = !willOpen;
        btn.classList.toggle('open', willOpen);
        btn.setAttribute('aria-expanded', String(willOpen));
      });
    });
  });

  /* ---------------------------------------------------------------------
     모바일 햄버거 메뉴
     --------------------------------------------------------------------- */
  const toggle = document.querySelector('.nav-toggle');
  const nav    = document.querySelector('.nav');

  if (toggle && nav) {
    const openLabel  = toggle.getAttribute('aria-label') || 'Open menu';

    toggle.addEventListener('click', () => {
      const open = nav.classList.toggle('open');
      toggle.setAttribute('aria-expanded', String(open));
    });

    document.addEventListener('click', e => {
      if (!nav.classList.contains('open')) return;
      if (nav.contains(e.target) || toggle.contains(e.target)) return;
      nav.classList.remove('open');
      toggle.setAttribute('aria-expanded', 'false');
      toggle.setAttribute('aria-label', openLabel);
    });

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && nav.classList.contains('open')) {
        nav.classList.remove('open');
        toggle.setAttribute('aria-expanded', 'false');
        toggle.focus();
      }
    });
  }
})();

/* ==========================================================================
   언어 제안 배너
   --------------------------------------------------------------------------
   방문자 브라우저 언어가 현재 페이지와 다르면 얇은 띠로 알려줍니다.

   ★ 자동 이동이 아닙니다. 구글 크롤러는 미국에서 접속하므로 국가·언어로
     강제 이동시키면 한국어·일본어·중국어 페이지가 색인되지 않을 수 있습니다.
     그래서 안내만 하고, 이동은 방문자가 누를 때만 합니다.
   ========================================================================== */

(function () {
  'use strict';

  var bar = document.querySelector('.lang-suggest');
  if (!bar) return;

  // 한 번 닫으면 다시 띄우지 않습니다
  try { if (localStorage.getItem('langSuggestClosed') === '1') return; } catch (e) {}

  var opts;
  try { opts = JSON.parse(bar.getAttribute('data-locales') || '{}'); } catch (e) { return; }

  var current = document.documentElement.lang || '';

  // 브라우저가 선호하는 언어 순서대로 훑어서 우리가 가진 언어를 찾습니다
  var prefs = (navigator.languages && navigator.languages.length)
    ? navigator.languages : [navigator.language || ''];

  var pick = null;
  for (var i = 0; i < prefs.length; i++) {
    var primary = String(prefs[i]).toLowerCase().split('-')[0];   // 'ja-JP' → 'ja'
    if (primary && primary === current.toLowerCase().split('-')[0]) break;  // 이미 맞는 언어
    if (primary && opts[primary]) { pick = opts[primary]; break; }
  }
  if (!pick) return;

  bar.querySelector('.ls-msg').textContent = pick.msg;
  var go = bar.querySelector('.ls-go');
  go.textContent = pick.go;
  go.setAttribute('href', pick.href);
  bar.hidden = false;

  bar.querySelector('.ls-close').addEventListener('click', function () {
    bar.hidden = true;
    try { localStorage.setItem('langSuggestClosed', '1'); } catch (e) {}
  });
})();


/* ==========================================================================
   내 근처 — 이미 한국에 도착해 서 있는 사람을 위한 기능
   --------------------------------------------------------------------------
   거리 숫자만 나열하면 "4.1km" 가 어느 방향인지 몰라 쓸모가 없습니다.
   그래서 모달을 띄우고 지도에 내 위치와 반경 안의 가게를 함께 찍습니다.

   확대·축소·이동에 대하여
     구글 지도 임베드 위에 좌표를 계산해 핀을 얹는 방식입니다.
     그래서 사용자가 임베드를 직접 확대하면 핀이 따라가지 못해 어긋납니다.
     그 대신 우리가 만든 +/- 버튼으로 확대 단계를 바꾸고, 바꿀 때마다
     지도와 핀을 함께 다시 그립니다. 어긋날 여지가 없습니다.
     끌어서 이동할 때는 지도와 핀이 같은 상자에 담겨 통째로 움직이므로
     끌는 중에도 정렬이 유지되고, 손을 떼면 새 중심으로 다시 그립니다.

   위치는 브라우저 안에서만 쓰고 어디에도 보내지 않습니다.
   ========================================================================== */
(function () {
  'use strict';
  var box = document.querySelector('.near');
  var modal = document.querySelector('.nearmodal');
  if (!box || !modal) return;
  var btn = box.querySelector('.near-btn');
  var msg = document.querySelector('.near-msg');
  var grid = document.getElementById(box.getAttribute('data-target') || '');
  if (!btn || !grid) return;

  var elMap   = modal.querySelector('.nm-map');
  var elLayer = null;                       // 지도+핀을 함께 담는 상자 (끌기용)
  var elList  = modal.querySelector('.nm-list');
  var elMsg   = modal.querySelector('.nm-msg');
  var elClose = modal.querySelector('.nm-close');
  var elIn    = modal.querySelector('.nm-in');
  var elOut   = modal.querySelector('.nm-out');
  var chips   = modal.querySelectorAll('.nm-radius button');
  if (!elMap || !elList) return;

  var T = {
    busy:  box.getAttribute('data-t-busy')  || '',
    deny:  box.getAttribute('data-t-deny')  || '',
    far:   box.getAttribute('data-t-far')   || '',
    none:  box.getAttribute('data-t-none')  || '',
    me:    box.getAttribute('data-t-me')    || '',
    empty: box.getAttribute('data-t-empty') || '',
    count: box.getAttribute('data-t-count') || ''
  };
  var HL = box.getAttribute('data-hl') || 'ko';

  var me = null;        // { lat, lng }
  var radiusKm = 3;     // 기본 반경. 0 이면 전체
  var zoom = null;      // null 이면 반경에 맞춰 자동 계산
  var center = null;    // { lat, lng } — 끌어서 옮기면 바뀝니다
  var shown = [];

  /* ---- 계산 ---- */
  function km(la1, ln1, la2, ln2) {
    var R = 6371, d = Math.PI / 180;
    var dLa = (la2 - la1) * d, dLn = (ln2 - ln1) * d;
    var h = Math.sin(dLa / 2) * Math.sin(dLa / 2) +
      Math.cos(la1 * d) * Math.cos(la2 * d) * Math.sin(dLn / 2) * Math.sin(dLn / 2);
    return R * 2 * Math.asin(Math.sqrt(h));
  }
  function fmt(k) { return k < 1 ? Math.round(k * 1000) + 'm' : (k < 10 ? k.toFixed(1) : Math.round(k)) + 'km'; }
  function esc(x) {
    return String(x == null ? '' : x).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function shortName(s) {
    s = String(s || '').split(' — ')[0].split(' - ')[0];
    return s.length > 14 ? s.slice(0, 13) + '…' : s;
  }
  function merX(lng) { return (lng + 180) / 360; }
  function merY(lat) {
    var s = Math.sin(lat * Math.PI / 180);
    return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
  }
  function latOfMerY(y) {
    var n = Math.PI - 2 * Math.PI * y;
    return 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  }

  /* ---- 카드에서 좌표를 모읍니다 ---- */
  function collect() {
    var cards = grid.querySelectorAll('.card[data-lat]');
    var rows = [], i;
    for (i = 0; i < cards.length; i++) {
      var c = cards[i];
      var la = parseFloat(c.getAttribute('data-lat'));
      var ln = parseFloat(c.getAttribute('data-lng'));
      if (!isFinite(la) || !isFinite(ln)) continue;
      var a = c.querySelector('a[href]');
      var h3 = c.querySelector('h3');
      rows.push({
        lat: la, lng: ln,
        name: h3 ? h3.textContent : '',
        href: a ? a.getAttribute('href') : '',
        d: km(me.lat, me.lng, la, ln)
      });
    }
    rows.sort(function (a, b) { return a.d - b.d; });
    return rows;
  }

  /* 반경에 맞는 확대 단계를 고릅니다. 반경 원이 지도에 들어오게 잡습니다. */
  function autoZoom(W, H, spanX, spanY) {
    var availW = W - 68, availH = H - 78;
    for (var t = 17; t >= 4; t--) {
      var world = 256 * Math.pow(2, t);
      if (spanX * world <= availW && spanY * world <= availH) return t;
    }
    return 4;
  }

  function draw() {
    if (!me) return;
    var all = collect();
    var rows = radiusKm > 0 ? all.filter(function (r) { return r.d <= radiusKm; }) : all;
    shown = rows;

    var W = Math.round(elMap.clientWidth) || 600;
    var H = Math.round(elMap.clientHeight) || 360;

    // 지도에 담을 범위 — 내 위치 + 보이는 가게들
    var pts = [{ me: 1, lat: me.lat, lng: me.lng }];
    for (var i = 0; i < rows.length; i++) {
      pts.push({ n: i + 1, lat: rows[i].lat, lng: rows[i].lng, d: rows[i].d, name: rows[i].name, href: rows[i].href });
    }
    var minX = 1, maxX = 0, minY = 1, maxY = 0, k;
    for (k = 0; k < pts.length; k++) {
      var mx = merX(pts[k].lng), my = merY(pts[k].lat);
      pts[k].mx = mx; pts[k].my = my;
      if (mx < minX) minX = mx;
      if (mx > maxX) maxX = mx;
      if (my < minY) minY = my;
      if (my > maxY) maxY = my;
    }
    var spanX = Math.max(maxX - minX, 1e-9), spanY = Math.max(maxY - minY, 1e-9);
    if (zoom === null) zoom = autoZoom(W, H, spanX, spanY);
    if (zoom > 18) zoom = 18;
    if (zoom < 4) zoom = 4;
    var worldPx = 256 * Math.pow(2, zoom);

    if (!center) center = { lat: (latOfMerY((minY + maxY) / 2)), lng: ((minX + maxX) / 2) * 360 - 180 };
    var cX = merX(center.lng), cY = merY(center.lat);

    var dots = '', labels = '';
    for (k = 0; k < pts.length; k++) {
      var p = pts[k];
      var x = W / 2 + (p.mx - cX) * worldPx;
      var y = H / 2 + (p.my - cY) * worldPx;
      // 화면 밖 핀은 그리지 않습니다 (넉넉히 여유를 둡니다)
      if (x < -60 || x > W + 60 || y < -60 || y > H + 60) continue;
      var open = p.href ? '<a href="' + esc(p.href) + '">' : '';
      var close = p.href ? '</a>' : '';
      dots += open
           + '<circle class="nm-ring" cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="14.5"/>'
           + '<circle class="' + (p.me ? 'nm-me' : 'nm-dot') + '" cx="' + x.toFixed(1)
           + '" cy="' + y.toFixed(1) + '" r="12.5"/>'
           + '<text class="nm-num" x="' + x.toFixed(1) + '" y="' + y.toFixed(1)
           + '" dy="0.35em">' + (p.me ? '●' : p.n) + '</text>'
           + close;
      var anchor = x < 82 ? 'start' : (x > W - 82 ? 'end' : 'middle');
      var lx = Math.max(8, Math.min(W - 8, x));
      var ly = Math.max(15, y - 19);
      var text = p.me ? T.me : (shortName(p.name) + ' ' + fmt(p.d));
      labels += '<text class="nm-label' + (p.me ? ' nm-label-me' : '') + '" x="' + lx.toFixed(1) + '" y="' + ly.toFixed(1)
             + '" text-anchor="' + anchor + '">' + esc(text) + '</text>';
    }

    var src = 'https://maps.google.com/maps?ll=' + center.lat.toFixed(6) + ',' + center.lng.toFixed(6)
            + '&z=' + zoom + '&output=embed&hl=' + encodeURIComponent(HL);

    /* 지도와 핀을 한 상자(.nm-layer)에 담습니다.
       끌 때 이 상자를 통째로 움직이므로 둘이 어긋나지 않습니다. */
    elMap.innerHTML =
        '<div class="nm-layer">'
      + '<iframe class="nm-frame" src="' + esc(src) + '" width="' + W + '" height="' + H + '"'
      + ' loading="lazy" referrerpolicy="no-referrer-when-downgrade" title="' + esc(T.me) + '"></iframe>'
      + '<svg class="nm-over" viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '">'
      + dots + labels + '</svg>'
      + '</div>';
    elLayer = elMap.querySelector('.nm-layer');

    // 목록
    var html = '';
    for (var j = 0; j < rows.length; j++) {
      html += '<li><a href="' + esc(rows[j].href) + '">'
           + '<span class="nm-i">' + (j + 1) + '</span>'
           + '<span class="nm-n">' + esc(rows[j].name) + '</span>'
           + '<span class="nm-d">' + fmt(rows[j].d) + '</span></a></li>';
    }
    elList.innerHTML = html;
    if (elMsg) {
      elMsg.textContent = rows.length
        ? (T.count ? T.count.replace('{n}', rows.length) : '')
        : (T.empty ? T.empty.replace('{n}', radiusKm + 'km') : '');
    }
  }

  /* ---- 한 손가락: 끌어서 이동 · 두 손가락: 벌려/모아서 확대·축소 ----
     확대는 +/- 버튼·휠과 같은 zoomAt() 을 쓰므로 핀이 어긋나지 않습니다. */
  function bindDrag() {
    var sx = 0, sy = 0, dx = 0, dy = 0, on = false;
    var pinch = false, pd0 = 1, pcx = 0, pcy = 0, pStep = 0, pPrev = 1;
    function gap(a, b) {
      var x = a.clientX - b.clientX, y = a.clientY - b.clientY;
      return Math.sqrt(x * x + y * y) || 1;
    }
    function down(e) {
      if (!elLayer) return;
      if (e.touches && e.touches.length >= 2) {
        on = false; pinch = true;
        var a = e.touches[0], b = e.touches[1], r = elMap.getBoundingClientRect();
        pd0 = gap(a, b);
        pcx = (a.clientX + b.clientX) / 2 - r.left;
        pcy = (a.clientY + b.clientY) / 2 - r.top;
        pStep = 0; pPrev = 1;
        elMap.classList.add('is-drag');
        return;
      }
      var t = e.touches ? e.touches[0] : e;
      on = true; pinch = false; sx = t.clientX; sy = t.clientY; dx = 0; dy = 0;
      elMap.classList.add('is-drag');
    }
    function move(e) {
      if (pinch) {
        if (!e.touches || e.touches.length < 2) return;
        if (e.cancelable) e.preventDefault();
        // 손가락 간격이 1.6배 될 때마다 확대 한 단계
        var step = Math.round(Math.log(gap(e.touches[0], e.touches[1]) / pd0) / Math.log(1.6));
        if (step !== pStep && zoomAt(pcx, pcy, step - pStep)) {
          pPrev *= Math.pow(2, step - pStep);
          pStep = step;
          elLayer.style.transformOrigin = pcx + 'px ' + pcy + 'px';
          elLayer.style.transform = 'scale(' + pPrev + ')';
        }
        return;
      }
      if (!on || !elLayer) return;
      var t = e.touches ? e.touches[0] : e;
      dx = t.clientX - sx; dy = t.clientY - sy;
      elLayer.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
      if (e.cancelable) e.preventDefault();
    }
    function up(e) {
      if (pinch) {
        if (e && e.touches && e.touches.length >= 2) return;   // 아직 두 손가락
        pinch = false;
        elMap.classList.remove('is-drag');
        if (elLayer) { elLayer.style.transform = ''; elLayer.style.transformOrigin = ''; }
        if (pStep !== 0) draw();
        pStep = 0; pPrev = 1;
        return;
      }
      if (!on) return;
      on = false;
      elMap.classList.remove('is-drag');
      if (Math.abs(dx) < 3 && Math.abs(dy) < 3) {
        if (elLayer) elLayer.style.transform = '';
        return;
      }
      // 끈 만큼 중심을 옮깁니다 (픽셀 → 좌표)
      var worldPx = 256 * Math.pow(2, zoom);
      var cX = merX(center.lng) - dx / worldPx;
      var cY = merY(center.lat) - dy / worldPx;
      center = { lat: latOfMerY(cY), lng: cX * 360 - 180 };
      draw();
    }
    elMap.addEventListener('mousedown', down);
    elMap.addEventListener('touchstart', down, { passive: true });
    window.addEventListener('mousemove', move);
    elMap.addEventListener('touchmove', move, { passive: false });
    window.addEventListener('mouseup', up);
    elMap.addEventListener('touchend', up);
    elMap.addEventListener('touchcancel', up);
  }

  /* ---- 열기 / 닫기 ---- */
  function open() {
    modal.hidden = false;
    document.body.classList.add('nm-open');
    // 상자 크기가 정해진 다음에 그려야 폭·높이가 맞습니다
    requestAnimationFrame(function () { draw(); });
  }
  function close() {
    modal.hidden = true;
    document.body.classList.remove('nm-open');
    elMap.innerHTML = '';
  }

  btn.addEventListener('click', function () {
    if (!navigator.geolocation) { if (msg) msg.textContent = T.none; return; }
    if (msg) msg.textContent = T.busy;
    btn.disabled = true;
    navigator.geolocation.getCurrentPosition(function (pos) {
      btn.disabled = false;
      if (msg) msg.textContent = '';
      var la = pos.coords.latitude, ln = pos.coords.longitude;
      // 한국 밖에서 누르면 "가장 가까운 곳 900km" 같은 결과가 나와 쓸모가 없습니다
      if (km(la, ln, 36.5, 127.9) > 700) { if (msg) msg.textContent = T.far; return; }
      me = { lat: la, lng: ln };
      zoom = null; center = null;          // 다시 열면 반경에 맞춰 자동으로 잡습니다
      open();
    }, function () {
      btn.disabled = false;
      if (msg) msg.textContent = T.deny;
    }, {
      // enableHighAccuracy: true — GPS/Wi-Fi 로 잡습니다. false 면 한국 모바일 데이터에서
      //   IP 위치(통신사 게이트웨이 = 대부분 서울)로 떨어져, 제주에 있어도 서울로 잡힙니다.
      // maximumAge: 0 — "지금 어디" 를 묻는 기능이라 캐시된 위치는 받지 않습니다.
      enableHighAccuracy: true,
      timeout: 12000,
      maximumAge: 0
    });
  });

  if (elClose) elClose.addEventListener('click', close);
  modal.addEventListener('click', function (e) { if (e.target === modal) close(); });
  document.addEventListener('keydown', function (e) {
    if (!modal.hidden && (e.key === 'Escape' || e.keyCode === 27)) close();
  });

  if (elIn)  elIn.addEventListener('click',  function () { zoom = (zoom || 14) + 1; draw(); });
  if (elOut) elOut.addEventListener('click', function () { zoom = (zoom || 14) - 1; draw(); });

  for (var ci = 0; ci < chips.length; ci++) {
    chips[ci].addEventListener('click', function (e) {
      for (var q = 0; q < chips.length; q++) chips[q].classList.remove('on');
      e.currentTarget.classList.add('on');
      radiusKm = parseFloat(e.currentTarget.getAttribute('data-km')) || 0;
      zoom = null; center = null;         // 반경이 바뀌면 다시 맞춥니다
      draw();
    });
  }

  /* ---- 마우스 휠 / 트랙패드로 확대·축소 ----------------------------------
     주의: draw() 는 구글 지도 iframe 을 새로 만듭니다. 휠이 굴러가는 대로
     그리면 네트워크 요청이 쏟아지고 지도가 계속 깜빡입니다.
     그래서 이렇게 나눴습니다.
       1) 휠은 즉시 확대 단계만 바꾸고, 화면에는 CSS 확대(scale)로 미리 보여줍니다
       2) 손을 멈춘 뒤(140ms) 한 번만 실제로 다시 그립니다
     또 마우스 아래 지점을 기준으로 확대해야 지도답게 느껴집니다.
     그래서 커서 밑의 좌표가 제자리에 남도록 중심을 함께 옮깁니다. */
  function zoomAt(px, py, dir) {
    if (!me || !center) return;
    var W = Math.round(elMap.clientWidth) || 600;
    var H = Math.round(elMap.clientHeight) || 360;
    var z0 = zoom || 14;
    var z1 = z0 + dir;
    if (z1 > 18) z1 = 18;
    if (z1 < 4) z1 = 4;
    if (z1 === z0) return false;

    var w0 = 256 * Math.pow(2, z0), w1 = 256 * Math.pow(2, z1);
    // 커서 밑의 좌표 (메르카토르)
    var mx = merX(center.lng) + (px - W / 2) / w0;
    var my = merY(center.lat) + (py - H / 2) / w0;
    // 확대 후에도 그 좌표가 같은 화면 위치에 오도록 중심을 옮깁니다
    var cX = mx - (px - W / 2) / w1;
    var cY = my - (py - H / 2) / w1;
    center = { lat: latOfMerY(cY), lng: cX * 360 - 180 };
    zoom = z1;
    return true;
  }

  function bindWheel() {
    var acc = 0, timer = null, preview = 1, ox = 0, oy = 0;
    elMap.addEventListener('wheel', function (e) {
      if (modal.hidden) return;
      // 지도 위에서는 페이지가 스크롤되지 않게 막습니다
      e.preventDefault();
      var r = elMap.getBoundingClientRect();
      ox = e.clientX - r.left;
      oy = e.clientY - r.top;

      // 트랙패드는 조금씩 여러 번 옵니다. 휠 한 칸(120)이면 한 단계, 트랙패드는 모여서 한 단계 움직입니다.
      var step = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      acc += step;
      var moved = 0;
      while (acc <= -100) { acc += 100; moved += 1; }
      while (acc >= 100)  { acc -= 100; moved -= 1; }
      if (!moved) return;

      if (zoomAt(ox, oy, moved)) {
        // 실제로 다시 그리기 전에 눈에 보이는 반응을 먼저 줍니다
        preview *= Math.pow(2, moved);
        if (elLayer) {
          elLayer.style.transformOrigin = ox + 'px ' + oy + 'px';
          elLayer.style.transform = 'scale(' + preview + ')';
        }
      }
      clearTimeout(timer);
      timer = setTimeout(function () {
        preview = 1;
        if (elLayer) { elLayer.style.transform = ''; elLayer.style.transformOrigin = ''; }
        draw();
      }, 140);
    }, { passive: false });
  }

  bindDrag();
  bindWheel();

  var rz = null;
  window.addEventListener('resize', function () {
    if (modal.hidden) return;
    clearTimeout(rz);
    rz = setTimeout(draw, 260);
  });
})();

/* ==========================================================================
   제철 확인 — 빌드 결과는 캐시되므로 "지금"을 방문자 브라우저가 판단합니다
   ========================================================================== */
(function () {
  'use strict';
  var el = document.querySelector('.season[data-months]');
  if (!el) return;
  var months = (el.getAttribute('data-months') || '').split(',').map(Number);
  var now = new Date().getMonth() + 1;
  var inSeason = months.indexOf(now) !== -1;
  var slot = el.querySelector('.season-now');
  if (!slot) return;
  if (inSeason) {
    slot.textContent = el.getAttribute('data-t-now') || '';
    slot.className = 'season-now is-now';
    slot.hidden = false;
    return;
  }
  // 제철이 아닐 때, 경고는 only 인 글에만 붙입니다.
  // best 인 글(예: 벚꽃 카페)은 다른 철에도 정상 영업하므로 경고하면 오해가 됩니다.
  if (el.getAttribute('data-mode') === 'only') {
    slot.textContent = el.getAttribute('data-t-off') || '';
    slot.className = 'season-now is-off';
    slot.hidden = false;
  }
})();


/* ==========================================================================
   테마 전환 (☀ / 🌙)
   --------------------------------------------------------------------------
   기본은 기기 설정을 따릅니다. 버튼을 누른 뒤부터는 고른 값을 기억합니다.
   첫 그림이 그려지기 전의 처리는 base.html 의 인라인 스크립트가 합니다.
   ========================================================================== */
(function () {
  'use strict';
  var btn = document.querySelector('.theme-btn');
  if (!btn) return;

  function current() {
    var set = document.documentElement.getAttribute('data-theme');
    if (set === 'dark' || set === 'light') return set;
    // 아직 고른 적이 없으면 기기 설정이 지금 무엇인지 봅니다
    return (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches)
      ? 'dark' : 'light';
  }

  function paint() {
    var dark = current() === 'dark';
    // 버튼에는 "지금 상태"가 아니라 "누르면 될 상태"를 보여줍니다
    btn.classList.toggle('is-dark', dark);
    btn.setAttribute('aria-pressed', dark ? 'true' : 'false');
  }

  btn.addEventListener('click', function () {
    var next = current() === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('kfoodtrip.theme', next); } catch (e) {}
    paint();
  });

  // 아직 고른 적이 없는 방문자는 기기 설정이 바뀌면 따라갑니다
  if (window.matchMedia) {
    var mq = window.matchMedia('(prefers-color-scheme: dark)');
    var onChange = function () {
      var saved = null;
      try { saved = localStorage.getItem('kfoodtrip.theme'); } catch (e) {}
      if (!saved) paint();
    };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }

  paint();
})();


/* ==========================================================================
   주문 문장 듣기 — 브라우저 내장 음성합성(Web Speech API)
   --------------------------------------------------------------------------
   글 상세의 주문 카드(.order-say)에서만 씁니다. 지원하지 않는 브라우저에서는
   버튼을 숨긴 채로 둡니다. 목소리·오디오는 방문자 기기 것만 쓰고 아무것도 보내지 않습니다.
   ========================================================================== */
(function () {
  'use strict';
  var btn = document.querySelector('.order-say');
  if (!btn) return;

  var synth = window.speechSynthesis;
  if (!synth || typeof window.SpeechSynthesisUtterance === 'undefined') return;

  btn.hidden = false;

  var speaking = false;
  function stop() {
    speaking = false;
    btn.classList.remove('is-speaking');
  }

  btn.addEventListener('click', function () {
    var text = btn.getAttribute('data-say') || '';
    if (!text) return;
    // 읽는 중에 다시 누르면 멈춥니다
    synth.cancel();
    if (speaking) { stop(); return; }

    var u = new window.SpeechSynthesisUtterance(text);
    u.lang = 'ko-KR';
    u.rate = 0.9;
    var voices = synth.getVoices() || [];
    for (var i = 0; i < voices.length; i++) {
      if (/^ko(-|_|$)/i.test(voices[i].lang || '')) { u.voice = voices[i]; break; }
    }
    u.onend = stop;
    u.onerror = stop;
    speaking = true;
    btn.classList.add('is-speaking');
    synth.speak(u);
  });

  // 페이지를 떠날 때 읽던 것을 멈춥니다
  window.addEventListener('pagehide', function () {
    try { synth.cancel(); } catch (e) {}
  });
})();


/* ==========================================================================
   홈 히어로 — 지역별 / 내 주변 탭 전환 (Sep 2026)
   --------------------------------------------------------------------------
   "내 주변 맛집 찾기"를 지도 카드 안의 두 번째 뷰로 합쳤습니다. 여기서는
   .hero-map-pane 에 hidden 속성만 붙였다 뗍니다 — 내 주변 버튼을 누른 뒤
   모달을 여는 실제 동작은 위쪽의 "내 근처" 스크립트(.near-btn)가 그대로 맡습니다.
   ========================================================================== */
(function () {
  'use strict';
  var tabs = document.querySelectorAll('.hero-map-tab');
  if (!tabs.length) return;

  // .nearmodal 은 position:fixed 전체화면 오버레이라 어디 있든 화면엔 똑같이 뜨지만,
  // nearWidgetHTML() 이 .nearbar 바로 뒤에 형제로 내보내서 지금은 "내 주변" 탭 안에
  // 같이 들어 있습니다. 그 탭에서 모달을 연 채로 "지역별" 탭으로 바꾸면, 탭이 꺼지며
  // hidden 이 부모(.hero-map-pane)에 걸려 모달까지 함께 사라져 버립니다(그런데 내부
  // 상태는 "열림"으로 남아 body 스크롤 잠금 등이 꼬입니다). 그래서 페이지가 뜨자마자
  // body 로 한 번 옮겨 탭 전환과 완전히 분리해 둡니다.
  var modal = document.querySelector('.hero-map-pane .nearmodal');
  if (modal) document.body.appendChild(modal);

  tabs.forEach(function (btn) {
    btn.addEventListener('click', function () {
      var card = btn.closest('.hero-map-card');
      if (!card) return;
      var pane = btn.getAttribute('data-pane');
      card.querySelectorAll('.hero-map-tab').forEach(function (b) {
        var on = b === btn;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-selected', String(on));
      });
      card.querySelectorAll('.hero-map-pane').forEach(function (p) {
        p.hidden = p.getAttribute('data-pane') !== pane;
      });
    });
  });
})();


/* ==========================================================================
   홈 히어로 검색 — 결과 미리보기 드롭다운 (Sep 2026)
   --------------------------------------------------------------------------
   타이핑하는 즉시 카드 몇 개를 사진과 함께 검색창 바로 아래에 보여줍니다.
   새로 검색하지 않고, 이미 만들어진 카드의 data-s-* 값(위 setupGrid 가 읽는
   것과 같은 필드)을 그대로 읽어 점수를 매깁니다 — 두 로직이 갈라지지 않게
   가중치(이름10·태그8·장소5·본문 토큰완전일치1)를 그대로 맞췄습니다.
   전체 목록 필터링(아래로 스크롤하면 보이는 #latest-grid)은 위 setupGrid 가
   같은 입력창의 input 이벤트로 이미 따로 처리합니다 — 이 스크립트는 그 위에
   얹는 미리보기일 뿐, 필터링 자체를 대신하지 않습니다. */
(function () {
  'use strict';
  var drop = document.querySelector('.search-drop');
  if (!drop) return;

  var targetId = drop.getAttribute('data-target') || '';
  var grid  = document.getElementById(targetId);
  var input = document.querySelector('input[data-target="' + targetId + '"]');
  var goBtn = document.querySelector('.search-go[data-target="' + targetId + '"]');
  if (!grid || !input) return;

  var cards = Array.prototype.slice.call(grid.querySelectorAll('.card'));
  if (!cards.length) return;

  // 결과 개수·"검색 결과 없음" 문구는 이미 .search-note 에 다국어로 준비돼 있어 그걸 그대로 읽습니다
  var note = document.querySelector('.search-note[data-target="' + targetId + '"]');
  var countTpl = note ? (note.getAttribute('data-tpl')  || '') : '';
  var jumpTxt  = note ? (note.getAttribute('data-jump') || '') : '';
  var noneTxt  = note ? (note.getAttribute('data-none') || '') : '';

  function tokenize(s) { return (s || '').split(/[\s·・.,()[\]"'!?:;~–—\/]+/); }
  function wholeToken(hay, term) {
    var tk = tokenize(hay);
    for (var i = 0; i < tk.length; i++) if (tk[i] === term) return true;
    return false;
  }
  function score(card, terms) {
    var nm = card.dataset.sName || '', tg = card.dataset.sTag || '',
        pl = card.dataset.sPlace || '', tx = card.dataset.sText || '';
    var total = 0;
    for (var i = 0; i < terms.length; i++) {
      var term = terms[i], s = 0;
      if (nm.indexOf(term) !== -1) s += 10;
      if (tg.indexOf(term) !== -1) s += 8;
      if (pl.indexOf(term) !== -1) s += 5;
      if (s === 0 && wholeToken(tx, term)) s += 1;
      if (s === 0) return 0;
      total += s;
    }
    return total;
  }
  function esc(x) {
    return String(x == null ? '' : x).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function cardInfo(card) {
    var a = card.querySelector('a[href]');
    var img = card.querySelector('img');
    // h3 는 "이름" + "설명" 두 span 이 띄어쓰기 없이 붙어 있습니다(카드에서는 CSS 로
    // 줄을 나눠 보여줌). textContent 를 그대로 쓰면 "동막해수욕장강화도에서..."처럼
    // 붙어 버려서, 이름만 담은 .t-name 을 우선 찾습니다.
    var h3 = card.querySelector('h3 .t-name') || card.querySelector('h3');
    var genre = card.querySelector('.card-genre');
    var region = card.querySelector('.card-region');
    var area = card.querySelector('.card-area');
    var place = [];
    if (region) place.push(region.textContent.trim());
    if (area) place.push(area.textContent.trim());
    var meta = [];
    if (genre) meta.push(genre.textContent.trim());
    if (place.length) meta.push(place.join(' '));
    return {
      href: a ? a.getAttribute('href') : '#',
      thumb: img ? img.getAttribute('src') : '',
      name: h3 ? h3.textContent.trim() : '',
      meta: meta.join(' / ')
    };
  }

  var MAX_ROWS = 5;

  function render(kw) {
    var terms = kw ? kw.trim().toLowerCase().split(/\s+/).filter(Boolean) : [];
    if (!terms.length) { close(); return; }

    var hits = [];
    for (var i = 0; i < cards.length; i++) {
      var sc = score(cards[i], terms);
      if (sc > 0) hits.push({ c: cards[i], s: sc });
    }
    hits.sort(function (a, b) { return b.s - a.s; });

    if (!hits.length) {
      drop.innerHTML = '<div class="search-drop-empty">' + esc(noneTxt) + '</div>';
      drop.hidden = false;
      return;
    }

    var top = hits.slice(0, MAX_ROWS);
    var html = '';
    for (var j = 0; j < top.length; j++) {
      var info = cardInfo(top[j].c);
      // 썸네일 없는 카드(이모지만 쓰는 글)는 빈 src 로 <img> 를 만들면 브로큰 아이콘이
      // 뜹니다 — 사진이 있을 때만 <img>, 없으면 배경색만 있는 빈 박스로 둡니다.
      var thumbHTML = info.thumb
        ? '<img class="search-drop-thumb" src="' + esc(info.thumb) + '" alt="" loading="lazy">'
        : '<span class="search-drop-thumb"></span>';
      html += '<a class="search-drop-row" href="' + esc(info.href) + '">'
        + thumbHTML
        + '<span class="search-drop-body">'
        + '<span class="search-drop-name">' + esc(info.name) + '</span>'
        + '<span class="search-drop-meta">' + esc(info.meta) + '</span>'
        + '</span>'
        + '<span class="search-drop-arrow" aria-hidden="true">→</span>'
        + '</a>';
    }
    var countTxt = countTpl ? countTpl.replace('{n}', String(hits.length)) : String(hits.length);
    html += '<div class="search-drop-foot">'
      + '<span class="search-drop-foot-count">' + esc(countTxt) + '</span>'
      + '<button type="button" class="search-drop-foot-jump">' + esc(jumpTxt) + ' ↓</button>'
      + '</div>';
    drop.innerHTML = html;
    drop.hidden = false;
  }

  function close() {
    drop.hidden = true;
    drop.innerHTML = '';
  }

  function jumpToGrid() {
    close();
    if (grid.scrollIntoView) grid.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  input.addEventListener('input', function () { render(input.value); });
  input.addEventListener('focus', function () { if (input.value.trim()) render(input.value); });
  input.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); jumpToGrid(); }
    if (e.key === 'Escape') close();
  });
  // "결과 보기 ↓" 버튼은 매번 innerHTML 로 새로 그려지므로, 매번 다시 붙이지 않도록
  // drop 컨테이너 하나에만 위임해서 듣습니다.
  drop.addEventListener('click', function (e) {
    if (e.target.closest('.search-drop-foot-jump')) jumpToGrid();
  });

  document.addEventListener('click', function (e) {
    if (drop.hidden) return;
    if (drop.contains(e.target) || input.contains(e.target)) return;
    close();
  });

  if (goBtn) goBtn.addEventListener('click', jumpToGrid);
})();
