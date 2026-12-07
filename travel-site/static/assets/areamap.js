/* 서울 일러스트 지도 — "도심 확대 / 전체 보기" 버튼.
   viewBox 를 부드럽게 바꾸고, 핀 크기(--ps)를 확대 배율에 맞춰 줄여서 핀이 지나치게 커지지 않게 합니다. */
(function () {
  'use strict';
  var box = document.querySelector('.areamap');
  if (!box) return;
  var svg = box.querySelector('.areamap-svg');
  var btn = box.querySelector('.am-zoom');
  if (!svg || !btn) return;
  var parse = function (s) { return s.split(' ').map(Number); };
  var full = parse(svg.getAttribute('data-full'));
  var zoom = parse(svg.getAttribute('data-zoom'));
  var factor = full[2] / zoom[2];
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var cur = full.slice();
  var raf = 0;

  function apply(v, ps) {
    svg.setAttribute('viewBox', v.map(function (n) { return Math.round(n * 10) / 10; }).join(' '));
    svg.style.setProperty('--ps', String(ps));
  }
  function go(to, psTo) {
    cancelAnimationFrame(raf);
    var from = cur.slice();
    var psFrom = parseFloat(svg.style.getPropertyValue('--ps')) || 1;
    if (reduce) { cur = to.slice(); apply(cur, psTo); return; }
    var t0 = null, dur = 380;
    (function step(ts) {
      if (t0 === null) t0 = ts;
      var k = Math.min(1, (ts - t0) / dur);
      k = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      cur = from.map(function (n, i) { return n + (to[i] - n) * k; });
      apply(cur, psFrom + (psTo - psFrom) * k);
      if (k < 1) raf = requestAnimationFrame(step);
    })(performance.now());
  }
  var zoomed = false;
  btn.addEventListener('click', function () {
    zoomed = !zoomed;
    btn.setAttribute('aria-pressed', zoomed ? 'true' : 'false');
    btn.textContent = btn.getAttribute(zoomed ? 'data-out' : 'data-in');
    go(zoomed ? zoom : full, zoomed ? 1 / factor * 1.25 : 1);
  });
})();
