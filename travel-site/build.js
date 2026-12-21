/* ==========================================================================
   빌드 스크립트 — Markdown 글을 다국어 정적 사이트로 만듭니다.
   --------------------------------------------------------------------------
   외부 라이브러리를 하나도 쓰지 않습니다.

   실행:  node build.js        결과: dist/
   Cloudflare Pages 가 dist 폴더를 배포합니다.

   폴더 규칙
     content/posts/<언어>/<슬러그>.md   글
     content/pages/<언어>/about.md      소개·문의·개인정보처리방침
     static/                            그대로 복사되는 파일

   주소 규칙
     한국어  /posts/<슬러그>.html      (접두어 없음 — 기존 주소 유지)
     그 외    /en/posts/<슬러그>.html

   ※ 평소에는 이 파일을 열 일이 없습니다.
      글 추가 → content/posts/<언어>/ 에 .md
      설정   → site.config.js
      문구   → content/i18n.js
      디자인 → templates/ 또는 static/assets/style.css
   ========================================================================== */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT      = __dirname;
const CONTENT   = path.join(ROOT, 'content');
const TEMPLATES = path.join(ROOT, 'templates');
const STATIC    = path.join(ROOT, 'static');
const DIST      = path.join(ROOT, 'dist');

const site = require('./site.config.js');
const I18N = require('./content/i18n.js');

const SITE_URL   = site.url.replace(/\/+$/, '');
const DEMO_POSTS = new Set(site.demoPosts || []);

/* CSS·JS 파일이 바뀌면 주소도 바뀌게 하는 짧은 해시.
   /assets/* 는 브라우저가 길게 캐시하므로, 주소가 그대로면
   글을 새로 올려도 방문자는 옛 CSS·옛 JS 를 계속 씁니다.
   (실제로 저장 기능을 올렸을 때 옛 CSS 가 걸려 스타일이 빠졌습니다) */
function assetVersion() {
  const files = ['assets/style.css', 'assets/filter.js', 'assets/reactions.js', 'assets/saved.js', 'assets/totop.js', 'assets/map.js'];
  const h = crypto.createHash('sha1');
  for (const f of files) {
    const p = path.join(STATIC, f);
    if (fs.existsSync(p)) h.update(fs.readFileSync(p));
  }
  return h.digest('hex').slice(0, 8);
}
const ASSET_V = assetVersion();

const LOCALES    = site.locales.filter(l => l.enabled);

/* 검색엔진에 올리지 않는 언어 (site.config.js 의 locales[].noindex).
   그 언어의 모든 페이지에 noindex 를 걸고, sitemap.xml 과 hreflang 에서도 뺍니다. */
const LOCALE_NOINDEX = new Set(LOCALES.filter(l => l.noindex).map(l => l.code));

/* 음식 장르 — 영어권 검색어 축 (Korean BBQ 등). site.config.js 의 genres 참고.
   글이 이 개수 이상인 장르만 검색에 노출되는 페이지로 만듭니다 (그 미만은 noindex). */
const GENRES = Array.isArray(site.genres) ? site.genres : [];
const GENRE_PAGE_MIN = Number.isInteger(site.genrePageMin) ? site.genrePageMin : 3;

/* 검색 보조어 (카드의 data-s-tag 에만 들어감, 화면에는 안 보임).
   - 한식 계열 장르는 "한식 / korean food" 로도 찾히게 합니다.
   - 아래 맵은 장르 이름과 실제로 다르게 검색하는 말만 (예: 라멘 ↔ 라면). */
const KR_CUISINE_GENRES = ['korean-bbq', 'korean-soup', 'korean-noodles', 'korean-seafood', 'bibimbap', 'korean-dumplings', 'bars-makgeolli',
  'korean-set-meals'];
const GENRE_SEARCH_SYN = {
  'japanese-in-korea': '라면 ramen',
  'chinese-korean':    '중국집 짜장면 짜장 짬뽕',
  'korean-soup':       '해장 해장국 국밥',
  'korean-bbq':        '고기 고깃집 삼겹살 구이',
  'cafe-dessert':      '커피 coffee 베이커리',
  'korean-seafood':    '회 해산물 seafood'
};

/* 여행 팁: 이 슬러그의 섹션만 개별 페이지를 검색에 노출합니다 (나머지는 noindex). */
const TIPS_PAGES = new Set(Array.isArray(site.tipsPages) ? site.tipsPages : []);

/* 동네 페이지: 글이 이 개수 이상인 동네만 색인에 노출합니다. */
const AREA_PAGE_MIN = Number.isInteger(site.areaPageMin) ? site.areaPageMin : 2;

/* 구조화 데이터의 Organization/publisher 이름 — 모든 언어 페이지에서 고정입니다.
   전에는 siteName(code)를 그대로 썼는데, 같은 @id(#org)를 언어마다 다른 name으로
   선언하는 꼴이라(ko="Davie's K-식도락" vs en/ja/zh="Davie's K-Food Trip") 구글이
   같은 실체를 놓고 모순된 사실을 보는 상태였습니다 — 실체는 언어별로 여러 개가
   아니라 하나이므로, 이름도 하나로 고정하고 한국어 이름은 alternateName 으로만 둡니다.
   (Sep 2026 — 9/7 리브랜딩 커밋에서 siteName(code)로 바뀌며 생긴 문제, 노출 crash 조사 중 발견) */
const ORG_NAME = (site.name && (site.name.en || site.name.ko)) || '';
const ORG_ALT_NAME = (site.name && site.name.ko && site.name.ko !== ORG_NAME) ? site.name.ko : null;

/* ==========================================================================
   1. 유틸
   ========================================================================== */

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** {{key}} 자리를 값으로 채웁니다 */
function fill(template, vars) {
  return template.replace(/\{\{(\w+)\}\}/g, (_, k) =>
    vars[k] === undefined || vars[k] === null ? '' : String(vars[k])
  );
}

/** 출력 경로에서 최상단으로 돌아가는 상대 경로를 계산 ('en/posts/x.html' → '../../') */
function baseOf(outPath) {
  return '../'.repeat(outPath.split('/').length - 1);
}

/* Cloudflare Pages 는 /foo.html 을 /foo 로 308 리다이렉트합니다.
   그래서 파일은 .html 로 만들지만, 링크·canonical·sitemap 은 확장자를 뗍니다.
   그러지 않으면 "정식 주소는 .html" 이라고 알리면서 실제로는 다른 주소로
   튕기게 되어 색인에 혼란을 줍니다. index.html 은 폴더 주소(/)로 바뀝니다. */
const cleanUrl = p => String(p).replace(/index[.]html$/, '').replace(/[.]html$/, '');


/* 빈 주소('')는 브라우저가 "현재 페이지"로 해석합니다.
   그래서 /travel 에서 로고나 '지역' 을 누르면 홈이 아니라 /travel 로 다시 갔습니다.
   (한국어는 접두어가 없어서 base 와 언어폴더가 둘 다 빈 문자열이 됩니다)
   빈 값은 './' 로 바꿔 그 폴더 = 사이트 최상단을 가리키게 합니다. */
const linkTo = p => (p === '' ? './' : p);
const localeDir = code => (site.locales.find(l => l.code === code) || {}).dir || '';

/** 사이트 이름 — site.config.js 에서 언어별 객체로 줄 수도, 문자열 하나로 줄 수도 있습니다 */
const siteName = code => (typeof site.name === 'object'
  ? (site.name[code] || site.name.en || Object.values(site.name)[0])
  : site.name);

const regionOf  = slug => site.regions.find(r => r.slug === slug);
const regionName = (slug, code) => {
  const r = regionOf(slug);
  return r ? (r.names[code] || r.names.en || r.slug) : slug;
};

/* 동네(구역) — 지역 안에서 한 번 더 나눈 단위입니다.
   서울처럼 범위가 넓은 곳은 "여의도 · 명동" 처럼 갈라야 찾기 쉽습니다.
   site.config.js 의 각 region 안 areas 에 정의합니다. */
const areasOf = slug => (regionOf(slug) || {}).areas || [];
const areaName = (regionSlug, areaSlug, code) => {
  const a = areasOf(regionSlug).find(x => x.slug === areaSlug);
  return a ? (a.names[code] || a.names.en || a.slug) : '';
};

/* 음식 장르 (Korean BBQ 등). 판정 키는 한국어 글의 tags 하나만 봅니다
   (applyGeo 가 모든 언어 글에 tagKeys 로 심어줍니다). config 의 나열 순서가
   우선순위입니다 — 한 글이 여러 장르에 걸리면 먼저 나오는 장르를 씁니다. */
const genreOfSlug = slug => GENRES.find(g => g.slug === slug);
const genreName = (g, code) => {
  const x = typeof g === 'string' ? genreOfSlug(g) : g;
  return x ? (x.names[code] || x.names.en || x.slug) : (typeof g === 'string' ? g : '');
};

/* 카드 검색용 장르 라벨 — genreName 과 다릅니다.
   "라멘·일식"처럼 복합 표시 이름은 화면(배지·제목)에는 맞지만, 검색 텍스트로
   그대로 쓰면 "일식" 태그만으로 묶인 글(히츠마부시·오코노미야끼 등)이
   "라멘" 검색에도 걸려버립니다 (Sep 2026, 제주나기/쯔루하시 후게츠가
   '라멘' 칩에 잡히는 것 발견). 장르에 searchNames 가 따로 있으면 그것만
   검색 텍스트로 쓰고(진짜 공통 상위어만, 없으면 빈 문자열), 없으면 기존대로
   genreName 을 씁니다. 화면 표시(genreName 의 다른 17곳 호출부)는 그대로 둡니다. */
const genreSearchLabel = (g, code) => {
  if (g && g.searchNames) return g.searchNames[code] || g.searchNames.ko || '';
  return genreName(g, code);
};
function genreOf(m) {
  if (m.cat !== 'food') return null;
  const keys = new Set((m.tagKeys || []).map(String));
  return GENRES.find(g => (g.tags || []).some(k => keys.has(String(k)))) || null;
}
/* 한 글이 걸리는 모든 장르 (태그처럼 여러 개). 배지·빵부스러기·"더 보기" 링크는 위의 genreOf(첫 번째)를 그대로 쓰고,
   장르 페이지의 글 목록과 개수만 이 목록을 씁니다 — 일식 이자카야가 "해산물"에 먼저 걸려도 "일식" 페이지에 같이 실립니다. */
function genresOf(m) {
  if (m.cat !== 'food') return [];
  const keys = new Set((m.tagKeys || []).map(String));
  return GENRES.filter(g => (g.tags || []).some(k => keys.has(String(k))));
}

/* ==========================================================================
   2. 프론트매터 파서
   ========================================================================== */

function parseFrontMatter(raw) {
  const text = raw.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!m) return { meta: {}, body: text };

  const meta = {};
  let currentKey = null;

  for (const line of m[1].split('\n')) {
    if (!line.trim() || /^\s*#/.test(line)) continue;

    const item = line.match(/^\s+-\s+(.*)$/);
    if (item && currentKey) {
      if (!Array.isArray(meta[currentKey])) meta[currentKey] = [];
      meta[currentKey].push(stripQuotes(item[1].trim()));
      continue;
    }

    const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!kv) continue;

    const key = kv[1], val = kv[2].trim();
    currentKey = key;

    if (val === '') meta[key] = '';
    else if (/^\[.*\]$/.test(val)) {
      meta[key] = val.slice(1, -1).split(',').map(s => stripQuotes(s.trim())).filter(Boolean);
    } else meta[key] = stripQuotes(val);
  }
  return { meta, body: text.slice(m[0].length) };
}

const stripQuotes = s => s.replace(/^['"](.*)['"]$/, '$1');

/* ==========================================================================
   3. 마크다운 → HTML
   ========================================================================== */

function inline(s) {
  return s
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => {
      const isLocal = /^\/?assets\/img\//.test(src);
      // width/height 를 넣어 레이아웃 이동(CLS)을 없앱니다 — Core Web Vitals 는 랭킹 요소입니다.
      let dim = '';
      if (isLocal) { const sz = jpegSize(src.replace(/^\//, '')); if (sz) dim = ` width="${sz.w}" height="${sz.h}"`; }
      return `<img src="${src}${isLocal ? imgVer(src) : ''}" alt="${alt}" loading="lazy" decoding="async"${dim}>`;
    })
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, txt, url) => {
      const ext = /^https?:/i.test(url);
      // 제휴(제휴 수수료) 링크는 구글 지침대로 rel="sponsored nofollow" 를 붙입니다 (affiliate.klook.com 등)
      const aff = /^https?:\/\/affiliate\.klook\.com\//i.test(url);
      if (aff) return `<a href="${url.replace(/&(?!amp;)/g, '&amp;')}" target="_blank" rel="sponsored nofollow noopener">${txt}</a>`;
      return `<a href="${url}"${ext ? ' target="_blank" rel="noopener"' : ''}>${txt}</a>`;
    })
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
}

function isBlockStart(line) {
  return /^\s*$/.test(line) || /^#{1,6}\s/.test(line)
      || /^\s*[-*]\s+/.test(line) || /^\s*\d+\.\s+/.test(line)
      || /^\s*>/.test(line) || /^\s*\|/.test(line)
      || /^\s*```/.test(line) || /^-{3,}\s*$/.test(line) || /^\s*</.test(line);
}

function markdown(src) {
  const lines = String(src).replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    if (/^\s*```/.test(line)) {
      const buf = []; i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) { buf.push(lines[i]); i++; }
      i++;
      out.push(`<pre><code>${escapeHtml(buf.join('\n'))}</code></pre>`);
      continue;
    }

    if (/^-{3,}\s*$/.test(line)) { out.push('<hr>'); i++; continue; }

    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      const lv = h[1].length;
      /* "## 제목 {#transport}" 처럼 쓰면 그 제목에 id 가 붙습니다 (앵커 링크·목차용).
         한국어·일본어 제목을 자동으로 슬러그로 만들면 읽을 수 없는 id 가 되므로
         필요한 곳에만 직접 적게 했습니다. 안 적으면 예전과 똑같이 동작합니다. */
      let text = h[2].trim(), id = '';
      const anchor = text.match(/\s*\{#([A-Za-z0-9_-]+)\}$/);
      if (anchor) { id = ` id="${anchor[1]}"`; text = text.slice(0, anchor.index).trim(); }
      /* 2026-12 개편: 소제목 맨 앞 이모지는 화면에서 뺍니다(원본 .md 는 그대로 — 글쓰기 규칙은 유지).
         이모지만 있는 제목이면 그대로 둡니다. */
      const noEmoji = text.replace(/^(?:[\p{Extended_Pictographic}\uFE0F\u200D\u20E3]|\p{Regional_Indicator})+\s*/u, '');
      if (noEmoji) text = noEmoji;
      out.push(`<h${lv}${id}>${inline(escapeHtml(text))}</h${lv}>`);
      i++; continue;
    }

    if (/^\s*\|/.test(line) && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1] || '')) {
      const rows = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) { rows.push(lines[i]); i++; }
      const cut = r => r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
      const head = cut(rows[0]), body = rows.slice(2).map(cut);
      out.push(
        '<div class="table-scroll"><table class="md-table"><thead><tr>' +
        head.map(c => `<th>${inline(escapeHtml(c))}</th>`).join('') +
        '</tr></thead><tbody>' +
        body.map(r => '<tr>' + r.map(c => `<td>${inline(escapeHtml(c))}</td>`).join('') + '</tr>').join('') +
        '</tbody></table></div>'
      );
      continue;
    }

    if (/^\s*>/.test(line)) {
      const buf = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) { buf.push(lines[i].replace(/^\s*>\s?/, '')); i++; }
      out.push(`<div class="callout">${inline(escapeHtml(buf.join(' ')))}</div>`);
      continue;
    }

    const bullet = /^\s*[-*]\s+/.test(line), number = /^\s*\d+\.\s+/.test(line);
    if (bullet || number) {
      const re = bullet ? /^\s*[-*]\s+/ : /^\s*\d+\.\s+/;
      const tag = bullet ? 'ul' : 'ol';
      const items = [];
      while (i < lines.length && re.test(lines[i])) { items.push(lines[i].replace(re, '').trim()); i++; }
      out.push(`<${tag}>` + items.map(t => `<li>${inline(escapeHtml(t))}</li>`).join('') + `</${tag}>`);
      continue;
    }

    if (/^\s*</.test(line)) {
      const buf = [];
      while (i < lines.length && lines[i].trim()) { buf.push(lines[i]); i++; }
      out.push(buf.join('\n'));
      continue;
    }

    const buf = [];
    while (i < lines.length && !isBlockStart(lines[i])) { buf.push(lines[i].trim()); i++; }
    out.push(`<p>${inline(escapeHtml(buf.join(' ')))}</p>`);
  }
  return out.join('\n');
}

/* ==========================================================================
   4. 파일 입출력
   ========================================================================== */

const readTemplate = n => fs.readFileSync(path.join(TEMPLATES, n), 'utf8');

function writeFile(relPath, content) {
  const full = path.join(DIST, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
}

function copyDir(from, to) {
  if (!fs.existsSync(from)) return;
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, e.name), dst = path.join(to, e.name);
    if (e.isDirectory()) copyDir(src, dst); else fs.copyFileSync(src, dst);
  }
}

function readMarkdownDir(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => f.endsWith('.md')).map(f => {
    const { meta, body } = parseFrontMatter(fs.readFileSync(path.join(dir, f), 'utf8'));
    return { slug: f.replace(/\.md$/, ''), meta, body };
  });
}

/* ==========================================================================
   5. 글 읽기 + 검사
   ========================================================================== */

const warnings = [];

/* 언어 폴더가 생기기 전에 만든 파일들(content/posts/*.md)도 계속 읽습니다.
   기본 언어(목록 첫 번째)로 취급하며, 같은 이름이 언어 폴더에도 있으면 그쪽이 이깁니다.
   → 예전 파일을 옮기지 않아도 사이트에서 사라지지 않습니다. */
const LEGACY_LOCALE = (LOCALES[0] || {}).code;

function readWithLegacy(kind, code) {
  const items = readMarkdownDir(path.join(CONTENT, kind, code));
  if (code !== LEGACY_LOCALE) return items;

  const seen = new Set(items.map(x => x.slug));
  for (const old of readMarkdownDir(path.join(CONTENT, kind))) {
    if (seen.has(old.slug)) continue;
    warnings.push(`content/${kind}/${old.slug}.md — 예전 위치입니다. content/${kind}/${code}/ 로 옮기는 것을 권합니다 (지금은 ${code} 로 처리했습니다)`);
    items.push(old);
  }
  return items;
}

function loadPosts(code) {
  return readWithLegacy('posts', code)
    .filter(p => {
      const where = `${code}/${p.slug}.md`;

      if (String(p.meta.draft) === 'true') return false;

      const missing = ['title', 'cat', 'region', 'date', 'excerpt'].filter(k => !p.meta[k]);
      if (missing.length) { warnings.push(`${where} — 빠진 항목: ${missing.join(', ')}`); return false; }

      // 파일명 규칙 (Supabase 리액션 제약과 동일)
      if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(p.slug)) {
        warnings.push(`${where} — 파일명은 영문 소문자·숫자·하이픈만, 80자 이내`); return false;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(p.meta.date))) {
        warnings.push(`${where} — date 는 YYYY-MM-DD 형식이어야 합니다 (현재 "${p.meta.date}")`); return false;
      }

      // 예전 표기 자동 변환: cat travel → places, region 서울 → seoul
      p.meta.cat    = site.categoryAliases[p.meta.cat] || p.meta.cat;
      p.meta.region = site.regionAliases[p.meta.region] || p.meta.region;

      if (!site.categories.some(c => c.slug === p.meta.cat)) {
        warnings.push(`${where} — cat 이 "${p.meta.cat}" 입니다. ${site.categories.map(c => c.slug).join(' / ')} 중 하나여야 합니다`);
        return false;
      }
      if (!regionOf(p.meta.region)) {
        warnings.push(`${where} — region 이 "${p.meta.region}" 입니다. ${site.regions.map(r => r.slug).join(' / ')} 중 하나여야 합니다`);
        return false;
      }
      return true;
    })
    // 예시글은 날짜와 상관없이 항상 뒤로, 나머지는 최신순
    .sort((a, b) => {
      const da = DEMO_POSTS.has(a.slug) ? 1 : 0, db = DEMO_POSTS.has(b.slug) ? 1 : 0;
      if (da !== db) return da - db;
      return a.meta.date < b.meta.date ? 1 : -1;
    });
}


/* ---- 위치 정보는 한국어 글에만 적습니다 -----------------------------------
   lat / lng / addr / closed 는 언어가 달라도 같은 값입니다. 주소도 그렇습니다 —
   구글 지도가 링크의 hl= 에 맞춰 "서울 마포구 독막로19길 43" 을
   "43 Dongmak-ro 19-gil, Mapo-gu, Seoul" 로 알아서 바꿔서 보여줍니다.
   4개 언어 파일에 나눠 적으면 한 곳만 고치고 나머지를 잊게 되므로,
   한국어 글을 원본으로 두고 여기서 나머지 언어로 복사합니다.          */
const GEO_KEYS = ['lat', 'lng', 'addr', 'closed', 'spicy', 'order', 'orderRoman', 'season', 'seasonMode', 'famous', 'pick', 'subway'];

/* 서울 지하철 노선색 (공식값). "한눈에 보기"의 '가까운 역' 줄에 실제 색 동그라미로 씁니다.
   프론트매터: subway: "2,6 합정 5"  (노선들, 역이름, 도보 분(선택)). 서울 글에만 씁니다. */
const SEOUL_LINES = {
  '1': '#0052A4', '2': '#00A84D', '3': '#EF7C1C', '4': '#00A5DE', '5': '#996CAC',
  '6': '#CD7C2F', '7': '#747F00', '8': '#E6186C', '9': '#BDB092',
  '경의중앙': '#77C4A3', '공항': '#0090D2', '공항철도': '#0090D2', '신분당': '#D31145',
  '수인분당': '#FABE00', '분당': '#FABE00', '우이신설': '#B0CE18', '서해': '#81A914',
  '경춘': '#178C72', '김포골드': '#A17800', '김포': '#A17800'
};
const SUBWAY_PALE = new Set(['9', '수인분당', '분당', '우이신설', '김포골드', '김포']);

/* 역 이름 현지어 표기 (서울교통공사 공식 역명 기준).
   다국어 페이지에서는 "현지어 역명 (한글역명)" 으로 보여줍니다 — 구글맵 검색은 현지어로,
   택시·카카오맵은 괄호 안 한글로. 여기 없는 역은 한글역명만 나옵니다. */
const STATION_NAMES = {
  '국회의사당': { en: 'National Assembly', ja: '国会議事堂',   zh: '國會議事堂' },
  '여의도':     { en: 'Yeouido',           ja: '汝矣島',       zh: '汝矣島' },
  '여의나루':   { en: 'Yeouinaru',         ja: '汝矣ナル',     zh: '汝矣渡口' },
  '명동':       { en: 'Myeong-dong',       ja: '明洞',         zh: '明洞' },
  '회현':       { en: 'Hoehyeon',          ja: '会賢',         zh: '會賢' },
  '을지로입구': { en: 'Euljiro 1-ga',      ja: '乙支路入口',   zh: '乙支路入口' },
  '을지로3가':  { en: 'Euljiro 3-ga',      ja: '乙支路3街',    zh: '乙支路3街' },
  '종각':       { en: 'Jonggak',           ja: '鍾閣',         zh: '鍾閣' },
  '종로3가':    { en: 'Jongno 3-ga',       ja: '鍾路3街',      zh: '鍾路3街' },
  '서대문':     { en: 'Seodaemun',         ja: '西大門',       zh: '西大門' },
  '북한산우이':   { en: 'Bukhansanui',       ja: '北漢山ウイ',   zh: '北漢山牛耳' },
  '서울':       { en: 'Seoul',             ja: 'ソウル',       zh: '首爾' },
  '시청':       { en: 'City Hall',         ja: '市庁',         zh: '市廳' },
  '광화문':     { en: 'Gwanghwamun',       ja: '光化門',       zh: '光化門' },
  '마포':       { en: 'Mapo',              ja: '麻浦',         zh: '麻浦' },
  '공덕':       { en: 'Gongdeok',          ja: '孔徳',         zh: '孔德' },
  '합정':       { en: 'Hapjeong',          ja: '合井',         zh: '合井' },
  '홍대입구':   { en: 'Hongik Univ.',      ja: '弘大入口',     zh: '弘大入口' },
  '상수':       { en: 'Sangsu',            ja: '上水',         zh: '上水' },
  '망원':       { en: 'Mangwon',           ja: '望遠',         zh: '望遠' },
  '대흥':       { en: 'Daeheung',          ja: '大興',         zh: '大興' },
  '문래':       { en: 'Mullae',            ja: '文来',         zh: '文來' },
  '영등포':     { en: 'Yeongdeungpo',      ja: '永登浦',       zh: '永登浦' },
  '영등포시장': { en: 'Yeongdeungpo Market', ja: '永登浦市場', zh: '永登浦市場' },
  '당산':       { en: 'Dangsan',           ja: '堂山',         zh: '堂山' },
  '신사':       { en: 'Sinsa',             ja: '新沙',         zh: '新沙' },
  '양재':       { en: 'Yangjae',           ja: '良才',         zh: '良才' },
  '사당':       { en: 'Sadang',            ja: '舎堂',         zh: '舍堂' },
  '한강진':     { en: 'Hangangjin',        ja: '漢江鎮',       zh: '漢江鎮' },
  '이태원':     { en: 'Itaewon',           ja: '梨泰院',       zh: '梨泰院' },
  '왕십리':     { en: 'Wangsimni',         ja: '往十里',       zh: '往十里' },
  '마곡나루':   { en: 'Magongnaru',        ja: '麻谷ナル',     zh: '麻谷渡口' },
  '역삼':       { en: 'Yeoksam',           ja: '駅三',         zh: '驛三' },
  '경복궁':     { en: 'Gyeongbokgung',     ja: '景福宮',       zh: '景福宮' }
};

function applyGeo(byLocale) {
  const base = {};
  for (const p of (byLocale.ko ? byLocale.ko.posts : [])) {
    const g = {};
    for (const k of GEO_KEYS) if (p.meta[k] !== undefined && p.meta[k] !== '') g[k] = p.meta[k];
    g.__tags = Array.isArray(p.meta.tags) ? p.meta.tags : [];   // 칩 분류 키 (한국어 기준)
    if (g.lat === undefined || g.lng === undefined) {
      warnings.push(`content/posts/ko/${p.slug}.md — lat / lng 가 없습니다 (동선 기능에서 빠집니다)`);
    }
    // 서울 맛집 글은 "한눈에 보기"에 가까운 역을 보여줍니다 — subway: 값을 넣어 주세요.
    if (p.meta.region === 'seoul' && p.meta.cat === 'food' && g.subway === undefined) {
      warnings.push(`content/posts/ko/${p.slug}.md — 서울 맛집인데 subway: 가 없습니다 (예: "2,6 합정 5")`);
    }
    base[p.slug] = g;
  }
  for (const code of Object.keys(byLocale)) {
    for (const p of byLocale[code].posts) {
      const g = base[p.slug];
      if (!g) {
        if (code !== 'ko') {
          warnings.push(`content/posts/${code}/${p.slug}.md — 같은 이름의 한국어 글이 없어 위치 정보를 가져올 수 없습니다`);
        }
        continue;
      }
      for (const k of GEO_KEYS) if (p.meta[k] === undefined && g[k] !== undefined) p.meta[k] = g[k];
      /* 태그 칩의 분류 키는 한국어 글의 tags 하나만 씁니다.
         번역본의 tags 는 그 언어 검색에 계속 쓰이므로 건드리지 않고,
         칩용으로만 tagKeys 를 따로 심습니다.
         이렇게 해야 같은 글의 칩이 언어마다 달라지는 일이 없습니다. */
      p.meta.tagKeys = g.__tags || [];
    }
  }
}
/* ==========================================================================
   6. 조각 HTML
   ========================================================================== */

/** 언어 전환 버튼 — 그 페이지가 실제로 존재하는 언어만 보여줍니다 */
function langSwitchHTML(base, current, availability, t) {
  // 한국어 홈의 경로는 빈 문자열('')입니다. 빈 문자열은 거짓으로 취급되므로
  // 값의 유무는 반드시 undefined 로 판별해야 합니다. (홈에서만 버튼이 사라지던 원인)
  const items = LOCALES.filter(l => availability[l.code] !== undefined);
  if (items.length < 2) return '';
  // 넓은 화면: 각 언어를 그 언어 문자로 (한국어 · English · 日本語 · 繁體中文) — "여러 언어를 한다"는 신호.
  // 좁은 화면: 자리 부족으로 약어(KO·EN…)만 보입니다. (CSS 가 .lang-full / .lang-abbr 를 전환)
  const inner = l => `<span class="lang-full">${escapeHtml(l.label)}</span>`
    + `<span class="lang-abbr">${escapeHtml(l.short)}</span>`;
  return `<div class="langs" role="group" aria-label="${escapeHtml(t.langLabel)}">
      <span class="langs-ico" aria-hidden="true">🌐</span>
      ${items.map(l => l.code === current
        ? `<span class="lang on" lang="${l.htmlLang}" aria-current="true">${inner(l)}</span>`
        : `<a class="lang" href="${linkTo(base + availability[l.code])}" hreflang="${l.hreflang}" lang="${l.htmlLang}">${inner(l)}</a>`
      ).join('\n      ')}
    </div>`;
}

/** 언어 제안 배너
 *  방문자 브라우저 언어가 현재 페이지와 다르면 얇은 띠로 알려줍니다.
 *  ★ 자동 리다이렉트가 아닙니다. 구글 크롤러는 미국에서 접속하므로
 *    강제 이동시키면 한국어·일본어·중국어 페이지가 색인되지 않을 수 있습니다.
 *    그래서 안내만 하고 이동은 방문자가 선택합니다. */
function langSuggestHTML(base, current, availability) {
  const opts = {};
  for (const l of LOCALES) {
    if (l.code === current || availability[l.code] === undefined) continue;
    const t2 = I18N[l.code];
    opts[l.code] = { href: base + availability[l.code], msg: t2.suggestMsg, go: t2.suggestGo };
  }
  if (!Object.keys(opts).length) return '';
  return `<div class="lang-suggest" hidden data-locales="${escapeHtml(JSON.stringify(opts))}">
    <div class="wrap ls-inner">
      <span class="ls-msg"></span>
      <a class="ls-go" href="#"></a>
      <button class="ls-close" type="button" aria-label="close">✕</button>
    </div>
  </div>`;
}

/** hreflang — 같은 글의 다른 언어판을 검색엔진에 알립니다 */
function hreflangHTML(availability) {
  // 위와 같은 이유로 undefined 로 판별합니다 (한국어 홈 경로 = '')
  const rows = LOCALES.filter(l => !l.noindex && availability[l.code] !== undefined).map(l =>
    `<link rel="alternate" hreflang="${l.hreflang}" href="${SITE_URL}/${availability[l.code]}">`
  );
  const def = availability[site.defaultLocale] !== undefined
    ? availability[site.defaultLocale]
    : availability[LOCALES[0] && LOCALES[0].code];
  if (def !== undefined && rows.length > 1) {
    rows.push(`<link rel="alternate" hreflang="x-default" href="${SITE_URL}/${def}">`);
  }
  return rows.join('\n');
}

function navHTML(current, base, code, t) {
  const d = localeDir(code);
  // 카테고리는 site.config.js 에서 그대로 가져옵니다 (한 곳만 고치면 메뉴도 따라옵니다)
  const items = [
    { href: '', label: t.nav.regions, key: 'home' },
    ...site.categories.map(c => ({ href: c.slug, label: t.category[c.slug], key: c.slug })),
    { href: 'tips',    label: t.nav.tips,    key: 'tips' },
    { href: 'about',   label: t.nav.about,   key: 'about' },
    { href: 'contact', label: t.nav.contact, key: 'contact' }
  ];
  return items.map(it =>
    `<a href="${linkTo(base + d + it.href)}"${it.key === current ? ' aria-current="page"' : ''}>${escapeHtml(it.label)}</a>`
  ).join('\n      ');
}

/** 지역 카드 (홈)
 *  카테고리 이름은 site.config.js 에서 그대로 가져옵니다.
 *  (전에 'places' 로 직접 적어두었다가 카테고리 이름을 바꾸면서
 *   화면에 undefined 가 찍혔습니다. 다시는 하드코딩하지 않습니다) */
/** 홈 "지역으로 찾기" — 지도 아래 이름 줄. 글 많은 순, 각 칩에 지역색 왼쪽 띠.
    지도(koreaMapHTML)와 같은 링크(/region/<slug>)로 보냅니다 — 지도는 그림,
    이 줄은 이름으로 고르는 방법입니다. 글이 없는 지역은 흐린 비링크로 둡니다. */
function regionChipRowHTML(totals, base, code, t) {
  const d = localeDir(code);
  return site.regions
    .slice()
    .sort((a, b) => (totals[b.slug] || 0) - (totals[a.slug] || 0))
    .map(r => {
      const n = totals[r.slug] || 0;
      const name = escapeHtml(regionName(r.slug, code));
      const style = ` style="--r:var(--region-${r.slug})"`;
      return n
        ? `        <a class="region-chip" href="${base}${d}region/${r.slug}"${style}>${name}<b>${n}</b></a>`
        : `        <span class="region-chip is-empty"${style}>${name}<b>0</b></span>`;
    })
    .join('\n');
}

/* ---- 대한민국 지도 -------------------------------------------------------
   해안선의 점은 실제 경도·위도를 옮긴 값입니다.
     x = (경도 - 125.9) x cos(36도) x 66 + 8      (경도 1도가 위도 1도보다
     y = (38.75 - 위도) x 66                       짧아서 x축을 압축합니다)
   그래서 태안 반도가 서쪽으로 튀고, 아산만이 안으로 파이고, 호미곶이
   동쪽으로 뾰족하고, 여수·고흥 반도가 남쪽으로 늘어집니다.

   다만 지역 경계는 직선으로 단순화한 그림입니다. 실측 행정 경계 데이터가
   아닙니다 (그 데이터는 수백 KB이고, 이 사이트는 의존성이 하나도 없습니다).
   핀 안의 숫자는 글 개수라 언어와 상관없이 읽힙니다.
   -------------------------------------------------------------------------- */

/* 남한 윤곽 — 바다 쪽 옅은 외곽선(halo)을 그리는 데만 씁니다 */
const KOREA_OUTLINE =
  'M50,61 L72,46 L99,30 L120,20 L139,9 ' +
  'L152,36 L168,66 L183,87 L195,116 L196,147 L204,176 L196,215 L178,241 ' +
  'L153,257 L143,259 L115,261 L106,265 L85,274 L61,287 L41,294 ' +
  'L34,261 L40,229 L51,183 L40,160 L29,135 L59,117 L51,106 L47,86 Z';

/* 지역 조각
   d      = 조각 모양
   label  = 글 개수 핀의 중심      r    = 핀 반지름 (도시는 조금 크게)
   name   = 지역 이름을 적을 자리   city = 서울·부산 — 도(道) 안의 도시라 나중에 그림
   isles  = 섬. ['c',cx,cy,r] 은 원, ['e',cx,cy,rx,ry] 은 타원.
            서해·남해의 섬을 넣지 않으면 한국 지도로 보이지 않습니다. */
const MAP_AREAS = {
  gyeonggi: {
    d: 'M50,61 L72,46 L99,30 L100,116 L59,117 L51,106 L47,86 Z',
    label: [90, 52], name: [93, 71],
    isles: [['e', 38, 68, 6, 7.5], ['c', 32, 85, 3]]          // 강화도, 인천 앞
  },
  gangwon: {
    d: 'M99,30 L120,20 L139,9 L152,36 L168,66 L183,87 L192,113 L137,112 L100,116 Z',
    label: [146, 54], name: [146, 74]
  },
  chungcheong: {
    d: 'M59,117 L100,116 L137,112 L130,150 L122,182 L51,183 L40,160 L29,135 Z',
    label: [85, 148], name: [85, 168],
    isles: [['e', 25, 150, 3.5, 8]]                            // 안면도
  },
  jeolla: {
    d: 'M51,183 L122,182 L112,215 L103,245 L108,262 L106,265 L85,274 L61,287 L41,294 L34,261 L40,229 Z',
    label: [68, 232], name: [68, 252],
    isles: [['c', 28, 250, 2.2], ['c', 19, 259, 3], ['c', 24, 271, 2.5],
            ['e', 26, 286, 5.5, 4], ['c', 46, 301, 4],         // 신안 군도, 진도, 완도
            ['c', 88, 287, 2.6], ['c', 99, 279, 2]]            // 고흥 앞
  },
  gyeongsang: {
    d: 'M137,112 L192,113 L195,116 L196,147 L204,176 L196,215 L178,241 L153,257 L143,259 L115,261 L108,262 L103,245 L112,215 L122,182 L130,150 Z',
    label: [158, 176], name: [158, 196],
    isles: [['e', 112, 268, 6, 4.5], ['e', 152, 265, 5.5, 5]]  // 남해도, 거제도
  },
  jeju: {
    d: 'M19,354 C19,346 30,341 43,341 C57,341 67,346 67,354 C67,362 56,367 43,367 C29,367 19,362 19,354 Z',
    label: [43, 354], name: [51, 348], shift: [8, -34]
  },
  seoul: {
    d: 'M55,80 C55,73 60,70 67,70 C76,70 79,75 79,84 C79,93 74,98 67,98 C58,98 55,89 55,80 Z',
    label: [67, 85], r: 10.5, name: [67, 112], city: true
  },
  busan: {
    d: 'M165,229 C165,223 170,221 176,221 C184,221 187,227 187,236 C187,245 181,249 175,249 C167,249 165,239 165,229 Z',
    label: [175, 236], r: 10, name: [175, 264], city: true
  }
};

function koreaMapHTML(base, code, countsByRegion, t) {
  const d = localeDir(code);

  const isleHTML = a => (a.isles || []).map(i => i[0] === 'c'
    ? `<circle class="map-shape" cx="${i[1]}" cy="${i[2]}" r="${i[3]}"/>`
    : `<ellipse class="map-shape" cx="${i[1]}" cy="${i[2]}" rx="${i[3]}" ry="${i[4]}"/>`
  ).join('');

  // 서울·부산(도시)을 마지막에 그려서 경기·경상에 덮이지 않게 합니다
  const ordered = site.regions
    .filter(r => MAP_AREAS[r.slug])
    .sort((x, y) => (MAP_AREAS[x.slug].city ? 1 : 0) - (MAP_AREAS[y.slug].city ? 1 : 0));

  const areas = ordered.map(r => {
    const a = MAP_AREAS[r.slug];
    const n = countsByRegion[r.slug] || 0;
    const name = regionName(r.slug, code);
    const cls = a.city ? ' is-city' : '';
    const tf = a.shift ? ` transform="translate(${a.shift[0]},${a.shift[1]})"` : '';

    // 조각 → 자기 경계선 → 섬 순서. 경계선은 배경색이라 바다 쪽에서는 안 보입니다.
    const body = `<path class="map-shape" d="${a.d}"/>`
      + `<path class="map-edge" d="${a.d}"/>`
      + isleHTML(a);

    // 글이 없는 지역도 자기 색을 옅게 유지합니다.
    // 전부 회색으로 칠하면 붙어 있는 빈 지역끼리 한 덩어리로 보입니다.
    if (!n) {
      return `      <g class="map-area is-empty${cls}"${tf} style="--r:var(--region-${r.slug})" role="img" aria-label="${escapeHtml(name)} 0">
        ${body}
      </g>`;
    }

    return `      <a class="map-area${cls}"${tf} href="${base}${d}region/${r.slug}" style="--r:var(--region-${r.slug})" aria-label="${escapeHtml(name)} ${n}">
        ${body}
        ${`<circle class="map-pin" cx="${a.label[0]}" cy="${a.label[1]}" r="${a.r || 9.5}"/>
        <text class="map-count" x="${a.label[0]}" y="${a.label[1]}" dy="0.35em">${n}</text>`}
      </a>`;
  }).join('\n');

  /* 지역 이름은 지도 맨 위에 한 겹으로 따로 그립니다.
     각 지역의 <a> 안에 두었더니, 나중에 그려지는 옆 지역의 색이 이름 뒷부분을
     덮었습니다 ("경기·인천" 이 강원 경계에서 "경기·인" 으로 잘려 보였습니다).
     여기로 빼면 어느 지역 위로 넘어가도 글자가 온전히 남습니다.
     읽히게 하는 것은 CSS 의 paint-order:stroke — 글자 뒤에 배경색 테두리를 깝니다. */
  const names = ordered.map(r => {
    const a = MAP_AREAS[r.slug];
    const dim = (countsByRegion[r.slug] || 0) ? '' : ' is-dim';
    return `        <text class="map-name${dim}" x="${a.name[0]}" y="${a.name[1]}">${escapeHtml(regionName(r.slug, code))}</text>`;
  }).join('\n');

  // 바다 쪽 옅은 외곽선 — 그라데이션 없이 지도처럼 보이게 하는 값싼 방법입니다
  const jt = ` transform="translate(${MAP_AREAS.jeju.shift[0]},${MAP_AREAS.jeju.shift[1]})"`;
  const halo = [[KOREA_OUTLINE, ''], [MAP_AREAS.jeju.d, jt]]
    .map(([p, tr]) => `      <path class="map-halo h1"${tr} d="${p}"/>${String.fromCharCode(10)}      <path class="map-halo h2"${tr} d="${p}"/>`)
    .join(String.fromCharCode(10));
  // 언어별 클래스 — 영어 지역명은 길어서(Gyeonggi & Incheon) CSS 로 조금 줄입니다
  return `<div class="hero-map">
    <svg class="map-lang-${code}" viewBox="12 0 200 354" role="img" aria-label="${escapeHtml(t.findByRegion)}" xmlns="http://www.w3.org/2000/svg">
${halo}
${areas}
      <g class="map-names">
${names}
      </g>
    </svg>
  </div>`;
}


/** 글 카드 */
/** 글쓴이 한 줄.
 *  site.config.js 의 author.mapsProfile 이 비어 있으면 아무것도 안 나옵니다.
 *  조회수는 언어별로 단위가 달라서(만 / 万 / thousand) 숫자를 그대로 쓰고
 *  "이상 / 以上 / +" 을 붙입니다. 부풀린 값으로 읽히지 않게 내림값만 씁니다. */
/** 매운맛 배지 — 고추 5개 중 spicy 개수만 켭니다.
    외국인 방문자가 글을 열자마자 판단할 수 있어야 해서 상세 맨 위에 둡니다.
    맛집(food) 글에만 나옵니다. spicy 값이 없으면 아무것도 그리지 않습니다.
    기준은 "나오는 그대로" 입니다 — 따로 나오는 다대기·청양고추는 세지 않습니다. */
function spicyHTML(m, t) {
  if (m.cat !== 'food') return '';
  // 카페·디저트·빵집 글에는 매운맛 칸을 그리지 않습니다 (2026-12, 애드센스 점검 1단계).
  // spicy 값은 그대로 두므로 '안 매운 집' 필터(mild)는 예전처럼 동작합니다.
  const g = genreOf(m);
  if (g && g.slug === 'cafe-dessert') return '';
  const n = Number(m.spicy);
  if (!Number.isInteger(n) || n < 0 || n > 5) return '';
  const name = (t.spicyNames || [])[n] || '';
  const peppers = Array.from({ length: 5 }, (_, i) =>
    `<b class="${i < n ? 'on' : 'off'}">🌶</b>`).join('');
  const aria = typeof t.spicyAria === 'function' ? t.spicyAria(n, name) : `${t.spicyLabel} ${n}/5`;
  return `      <p class="spicy spicy-${n}" role="img" aria-label="${escapeHtml(aria)}">` +
    `<span class="spicy-label">${escapeHtml(t.spicyLabel)}</span>` +
    `<span class="spicy-peppers" aria-hidden="true">${peppers}</span>` +
    `<span class="spicy-name">${escapeHtml(name)}</span></p>`;
}
/* ==========================================================================
   글 틀 정리 (2026-12, 애드센스 점검 1단계)
   .md 원본은 그대로 두고, 화면에 그릴 때만 반복되는 틀을 걷어냅니다.
   ① 사진이 없는 '사진으로 보면' 섹션은 그리지 않습니다.
   ② '가기 전에' 목록의 영업시간·가격·휴무 줄은 '한눈에 보기' 표와 겹치므로 뺍니다.
      그 줄에 시간·가격이 아닌 문장(대기, 추천 등)이 있으면 그 문장만 남깁니다.
   ③ 맺음말 상자의 "가격·영업시간은 ○○ 기준" 안내 문장을 빼고,
      같은 안내는 '한눈에 보기' 표 아래 한 줄로 한 번만 보여줍니다.
   ②는 표에 영업시간 줄이 있는 글에만 적용합니다 (정보가 사라지지 않게).
   (2026-12-21 사람 냄새 점검에서 추가)
   ④ 소제목 앞 이모지(🌐 👥 …)를 뺍니다.
   ⑤ 맺음말 상자를 통째로 걷어내고, 상자 안의 개인 문장만 마지막 문단으로 남깁니다 (모든 언어).
   ⑥ 주문 카드와 겹치는 "○○ 주세요라고 하면 된다" 문장을 본문 목록에서 뺍니다.
   ========================================================================== */
const TIDY = {
  photoHead: /^##\s+(?:\S+\s+)?(?:사진으로 보면|What it looks like|写真で見ると|看照片)/,
  beforeHead: {
    ko: /^##\s+(?:\S+\s+)?(?:가기 전|방문 전)/,
    en: /^##\s+(?:\S+\s+)?(?:Before you go|Practical notes|Good to know|Worth knowing)/i
  },
  hoursLabel: {
    ko: /^(?:영업\s?시간|가격|휴무일?|쉬는 날)(?:\s*(?:[·・,/]|과|와)\s*(?:영업\s?시간|가격|휴무일?|쉬는 날|시간))*$/,
    en: /^(?:(?:opening )?hours|prices?|clos(?:ed|ing)(?: days?)?)(?:\s*(?:[·&,/]|and)\s*(?:(?:opening )?hours|prices?|clos(?:ed|ing)(?: days?)?))*$/i
  },
  // 시간·가격·휴무·"다시 확인하세요" 문장 (이런 문장만 빼고 나머지는 남깁니다)
  hoursSentence: {
    ko: /\d{1,2}\s*[:시]|\d[\d,]*\s*원|만\s?원|휴무|쉬는|쉰다|브레이크|라스트\s?오더|연중무휴|24시간|영업|확인/,
    en: /\d{1,2}(?::\d{2})?\s*(?:am|pm)|\d{1,2}:\d{2}|₩|\bwon\b|KRW|closed|closing|break ?time|last order|open (?:daily|every|24)|24 hours|\bhours\b|check|confirm|verify/i
  },
  infoHours: /영업|시간|hours|open/i,
  // ④ 소제목 앞에 붙은 이모지 (🌐 외국인 방문자께, 👥 이런 분께 …)
  headEmoji: /^(#{2,3}\s+)(?:[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}][\u{FE0F}\u{200D}\u{20E3}\p{Extended_Pictographic}]*\s*)+/u,
  // ⑤ 맺음말 상자의 "직접 다녀온 기록 / 개인 취향 / ○○ 기준, 방문 전 확인" 문장
  closingBoiler: {
    ko: /직접|실제로|여러 번|이 글은|기록|경험|개인|취향|입맛|기준|확인|바뀔|바뀌|달라|변동|정리|사람마다|영업\s?시간|가격|요금|이용 시간/,
    en: /personal|first-hand|firsthand|in person|visit|record|written|write-up|based on|put together|taste|opinion|subjective|as of|check|change|confirm|verify|vary|varies|differ|shift|prices? and hours|hours and prices/i,
    ja: /実際|個人|記録|訪問|好み|感じ方|時点|確認|変わ|変更|基準|体験|経験|人によ|営業時間|価格|料金/,
    zh: /實際|親自|個人|記錄|紀錄|造訪|拜訪|口味|喜好|為準|截至|確認|變動|變更|改變|經驗|體驗|因人|營業時間|價格|費用/
  }
};

function splitSentences(s) {
  return String(s).split(/(?<=[.!?。])\s+/).map(x => x.trim()).filter(Boolean);
}
/** 한·영 문장은 마침표 뒤 공백으로, 일·중 문장은 。！？ 바로 뒤에서 나눕니다. (2026.08 같은 숫자 안의 점은 나누지 않습니다) */
function splitSentencesAny(s) {
  return String(s).split(/(?<=[.!?])\s+|(?<=[。！？])/).map(x => x.trim()).filter(Boolean);
}

/** 본문 마크다운(리드 문단을 뺀 나머지)을 화면용으로 정리합니다. 원본 파일은 바꾸지 않습니다. */
function tidyPostBody(md, m, code, slug) {
  let lines = String(md).replace(/\r\n/g, '\n').split('\n');
  // ④ 소제목 앞 이모지를 뺍니다 (모든 글에 같은 🌐·👥가 붙어 틀처럼 보이던 부분)
  lines = lines.map(l => l.replace(TIDY.headEmoji, '$1'));
  // ③⑤ 맨 마지막 인용 상자(맺음말)를 걷어냅니다. 섹션 순서를 바꾸기(⑦) 전에 해야
  //    상자가 글 중간으로 따라가지 않습니다.
  //    "직접 다녀온 기록 / 맛은 개인 취향 / ○○ 기준, 방문 전 확인" 같은 문장은 모든 글에 같아서 빼고
  //    (같은 안내는 소개 페이지와 '한눈에 보기' 표 아래 한 줄에 있습니다),
  //    그 밖의 문장(예: "추워지니 짬뽕이 생각날 때 또 들를 생각입니다.")은 상자 없이 마지막 문단으로 남깁니다.
  {
    let end = lines.length - 1;
    while (end >= 0 && !lines[end].trim()) end--;
    if (end >= 0 && /^\s*>/.test(lines[end])) {
      let start = end;
      while (start > 0 && /^\s*>/.test(lines[start - 1])) start--;
      const quote = lines.slice(start, end + 1).map(l => l.replace(/^\s*>\s?/, '')).join(' ');
      const boiler = TIDY.closingBoiler[code] || TIDY.closingBoiler.en;
      const keep = splitSentencesAny(quote).filter(x => !boiler.test(x));
      lines.splice(start, end - start + 1, ...(keep.length ? [keep.join(' ')] : []));
    }
  }
  // ⑥ 주문 카드가 이미 보여주는 "주문할 때는 '○○ 주세요'라고 하면 된다" 문장을 본문 목록에서 뺍니다
  if (m.cat === 'food' && m.order) {
    const order = String(m.order);
    lines = lines.flatMap(l => {
      const b = l.match(/^(\s*[-*]\s+)(.*)$/);
      if (!b || !b[2].includes(order)) return [l];
      const rest = splitSentencesAny(b[2]).filter(x => !x.includes(order));
      return rest.length ? [b[1] + rest.join(' ')] : [];
    });
  }
  const hasHoursRow = Array.isArray(m.info) &&
    m.info.some(r => TIDY.infoHours.test(String(r).split('|')[0] || ''));
  const L = code === 'ko' || code === 'en' ? code : null;
  const infoText = Array.isArray(m.info) ? m.info.join(' ') : '';

  // 1) ## 단위로 섹션을 나눕니다 (첫 덩어리는 제목 없는 앞부분)
  const secs = [];
  let cur = [];
  for (const line of lines) {
    if (/^##\s/.test(line) && cur.length) { secs.push(cur); cur = []; }
    cur.push(line);
  }
  if (cur.length) secs.push(cur);

  const kept = [];
  for (const sec of secs) {
    const head = sec[0] || '';
    // ① 사진 없는 '사진으로 보면' 섹션 숨기기
    if (TIDY.photoHead.test(head) && !sec.some(l => /!\[/.test(l))) continue;

    // ② '가기 전에' 목록의 영업시간·가격·휴무 줄
    if (L && hasHoursRow && TIDY.beforeHead[L].test(head)) {
      const out = [];
      for (const line of sec) {
        const b = line.match(/^(\s*[-*]\s+)\*\*([^*]+)\*\*\s*(?:[—–:-]\s*)?(.*)$/);
        // 표에 없는 숫자(예: 이날 낸 합계)가 들어 있으면 그 줄은 손대지 않습니다.
        const nums = b ? (b[3].match(/\d{1,2}:\d{2}|\d{1,3}(?:,\d{3})+/g) || []) : [];
        const uniqueNum = nums.some(n => !infoText.includes(n));
        if (b && !uniqueNum && TIDY.hoursLabel[L].test(b[2].trim().replace(/[:：]$/, ''))) {
          // "(2026.10 기준)"이 붙은 문장은 표의 시간·가격에 기대는 말이라 같이 뺍니다.
          const rest = splitSentences(b[3]).filter(x =>
            !TIDY.hoursSentence[L].test(x) && !/기준\)|\(as of /i.test(x));
          if (rest.length) out.push(b[1] + rest.join(' '));
          continue;
        }
        out.push(line);
      }
      // 목록이 다 빠져 제목만 남으면 섹션째 뺍니다
      if (!out.slice(1).some(l => l.trim())) continue;
      kept.push(out);
      continue;
    }
    kept.push(sec);
  }

  let text = varySections(kept, m, code, slug).map(s => s.join('\n')).join('\n');

  return text;
}

/* ==========================================================================
   글마다 뒷부분 구성 다르게 (2026-12-21)
   모든 글이 '메뉴 풀이 → 외국인 방문자께 → 이런 분께 → 가기 전에'를 같은 이름, 같은 순서로
   달고 있어 찍어낸 글처럼 보이던 부분입니다. .md 원본은 그대로 두고, 화면에 그릴 때만
   ⑦ 글 종류(식당·카페·시장·여행지)에 맞는 순서 몇 가지 중 하나로 뒷부분 섹션을 배치하고,
   ⑧ '외국인 방문자께'와 '가기 전에'가 둘 다 짧으면 한 섹션으로 합치고,
   ⑨ 틀에서 온 소제목(메뉴 풀이, 이런 분께 …)은 같은 뜻의 자연스러운 이름 몇 개 중 하나로 바꾸고,
   ⑩ 목록 앞의 ✅ ⚠️ 표시를 뺍니다.
   고르는 기준은 글 주소(slug)의 해시라서, 빌드할 때마다 바뀌지 않고 한·영 글이 같은 모양이 됩니다.
   글쓴이가 직접 지은 소제목은 건드리지 않습니다. 한국어·영어 글에만 적용합니다.
   ========================================================================== */
const VARY = {
  kinds: {
    ko: {
      menu:    /^(?:메뉴 풀이|메뉴 읽는|메뉴판)/,
      foreign: /외국인|여행자에게|여행자가 알아|처음이라면/,
      suits:   /^(?:이런 분|어떤 사람|이런 사람|잘 맞는)|어울/,
      before:  /^(?:가기 전|방문 전)/
    },
    en: {
      menu:    /^(?:menu words|menu notes)/i,
      foreign: /visitor|foreign|abroad|international/i,
      suits:   /suits|^who (?:this|it)|^good for you|^go if|^good fit/i,
      before:  /^(?:before you go|practical notes|good to know|worth knowing)/i
    }
  },
  // 틀에서 나온 소제목만 바꿉니다 (이 목록에 똑같이 있는 것만). 글쓴이가 지은 제목은 그대로.
  stock: {
    ko: ['메뉴 풀이', '외국인 방문자께', '외국인에게', '외국인 여행자에게', '외국인이 알아두면 좋은 것들', '외국인 방문객이 알아둘 점',
         '이런 분께', '이런 분께 어울립니다', '어떤 사람에게', '이런 사람에게', '잘 맞는 분, 아쉬울 수 있는 분',
         '가기 전에', '가기 전에 알아둘 것', '가기 전 체크리스트'],
    en: ['Menu words', 'Menu notes', 'For visitors', 'For foreign visitors', 'For visitors from abroad', 'For international visitors',
         'A note for international visitors', 'What foreign visitors should know',
         'Who it suits', 'Who this suits', 'Who this is for', "Who it's for", 'Good for you if', 'Go if', 'Good fit, or not',
         'Before you go', 'Practical notes', 'Good to know', 'Worth knowing', 'Worth knowing before you go']
  },
  names: {
    ko: {
      menu:    ['메뉴 풀이', '처음 보는 이름들', '이름이 낯선 메뉴들'],
      foreign: ['외국인 방문자께', '한국이 처음이라면', '외국인 친구에게 알려 준다면', '여행자가 알아두면 좋은 것'],
      suits:   ['이런 분께', '누구에게 맞을까', '잘 맞는 사람, 아쉬울 수 있는 사람'],
      before:  ['가기 전에', '가기 전에 알아둘 것', '찾아가기 전에']
    },
    en: {
      menu:    ['Menu words', 'Names you might not know', 'Words on the menu'],
      foreign: ['For visitors', 'If it is your first time in Korea', 'What I would tell a friend visiting', 'Good to know as a visitor'],
      suits:   ['Who it suits', 'Is it for you?', 'Who will like it, and who might not'],
      before:  ['Before you go', 'Before you head over', 'Worth knowing first']
    }
  },
  // 글 종류별로 뒷부분 섹션을 놓는 순서 (빠진 섹션은 건너뜀)
  orders: {
    restaurant: [['menu', 'foreign', 'suits', 'before'], ['menu', 'suits', 'before', 'foreign'],
                 ['suits', 'menu', 'foreign', 'before'], ['menu', 'before', 'foreign', 'suits']],
    cafe:       [['suits', 'before', 'foreign', 'menu'], ['before', 'suits', 'menu', 'foreign'], ['menu', 'suits', 'before', 'foreign']],
    market:     [['before', 'menu', 'foreign', 'suits'], ['menu', 'before', 'suits', 'foreign'], ['foreign', 'menu', 'before', 'suits']],
    travel:     [['before', 'foreign', 'suits', 'menu'], ['suits', 'before', 'foreign', 'menu'], ['foreign', 'before', 'suits', 'menu']]
  },
  mergeMaxItems: 5
};

/** 글 주소로 정해지는 0~(n-1) 사이 숫자. salt 로 항목마다 다른 값을 씁니다. */
function slugPick(slug, n, salt) {
  let h = 2166136261;
  for (const ch of String(slug) + '|' + salt) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return n > 0 ? h % n : 0;
}
function postKind(m) {
  if (m.cat === 'travel') return 'travel';
  const g = genreOf(m);
  if (g && g.slug === 'cafe-dessert') return 'cafe';
  const keys = (m.tagKeys || []).map(String).join(' ');
  if (/시장|야시장|오일장|market/i.test(keys)) return 'market';
  return 'restaurant';
}
function sectionKind(head, L) {
  const h = String(head).replace(/^#{2,3}\s+/, '').trim();
  for (const [k, re] of Object.entries(VARY.kinds[L])) if (re.test(h)) return k;
  return null;
}
function varySections(secs, m, code, slug) {
  const L = code === 'ko' || code === 'en' ? code : null;
  // ⑩ ✅ ⚠️ 표시 (모든 언어) — 맨 끝에서 뺍니다. 소제목을 고를 때 ⚠️ 줄이 있는지 먼저 봅니다.
  //    목록 기호 없이 ✅로 시작하는 줄(한 문단으로 뭉쳐 보이던 2편)은 목록으로 그립니다.
  const unmark = list => list.map(sec => sec.map(l => l.replace(/^(\s*[-*]\s+)?(?:✅|⚠️|⚠)\s*/u, (_, b) => b || '- ')));
  if (!L || !slug) return unmark(secs);
  const isH2 = sec => /^##\s/.test(sec[0] || '');
  const kinds = secs.map(sec => isH2(sec) ? sectionKind(sec[0], L) : null);

  // ⑧ 외국인 안내 + 가기 전에 — 둘 다 짧으면 하나로
  const fi = kinds.indexOf('foreign'), bi = kinds.indexOf('before');
  if (fi > 0 && bi > 0) {
    const items = sec => sec.slice(1).filter(l => /^\s*[-*]\s+/.test(l)).length;
    const prose = sec => sec.slice(1).filter(l => l.trim() && !/^\s*[-*]\s+/.test(l)).length;
    const f = secs[fi], b = secs[bi];
    if (items(f) + items(b) <= VARY.mergeMaxItems && prose(f) === 0 && prose(b) === 0) {
      const body = l => l.slice(1).filter(x => x.trim());
      secs[bi] = [b[0], ''].concat(body(b), body(f), ['']);
      secs = secs.filter((_, i) => i !== fi);
      kinds.splice(fi, 1);
    }
  }

  // ⑦ 뒷부분(틀 섹션이 이어지는 꼬리)의 순서
  let start = secs.length;
  while (start > 1 && kinds[start - 1]) start--;
  if (secs.length - start >= 2) {
    const opts = VARY.orders[postKind(m)];
    const order = opts[slugPick(slug, opts.length, 'order')];
    const tail = secs.slice(start).map((sec, i) => ({ sec, k: kinds[start + i], i }));
    tail.sort((a, b) => (order.indexOf(a.k) - order.indexOf(b.k)) || (a.i - b.i));
    secs = secs.slice(0, start).concat(tail.map(x => x.sec));
  }

  // ⑨ 틀에서 온 소제목 이름
  const stock = new Set(VARY.stock[L]);
  return unmark(secs.map(sec => {
    if (!isH2(sec)) return sec;
    const title = sec[0].replace(/^##\s+/, '').trim();
    const k = sectionKind(sec[0], L);
    if (!k || !stock.has(title)) return sec;
    let names = VARY.names[L][k];
    // '잘 맞는 사람, 아쉬울 수 있는 사람'은 아쉬운 점(⚠️) 줄이 실제로 있는 글에만
    if (k === 'suits' && !sec.some(l => /^\s*[-*]\s+(?:⚠️|⚠)/u.test(l))) names = names.slice(0, 2);
    return ['## ' + names[slugPick(slug, names.length, k)]].concat(sec.slice(1));
  }));
}

/** '한눈에 보기' 표 아래 안내 한 줄 — 영업시간 줄이 있는 글에만. */
function glanceNoteHTML(m, t) {
  if (!t.glanceNote || !Array.isArray(m.info)) return '';
  if (!m.info.some(r => TIDY.infoHours.test(String(r).split('|')[0] || ''))) return '';
  return `          <p class="glance-note">${escapeHtml(t.glanceNote)}</p>`;
}

/** 주문 카드 — 가게에서 직원에게 그대로 보여주는 한 문장.
    읽는 언어가 무엇이든 한글이 주인공입니다. 로마자는 발음 보조입니다.
    (영어 글의 메뉴 표기가 로마자뿐이라 정작 주문을 못 하는 문제를 메웁니다) */
function orderHTML(m, t) {
  if (m.cat !== 'food' || !m.order) return '';
  const roman = m.orderRoman
    ? `<span class="order-roman">${escapeHtml(m.orderRoman)}</span>` : '';
  // 듣기 버튼은 기본으로 숨겨 두고, 브라우저가 음성합성을 지원할 때만 filter.js 가 켭니다
  // (지원하지 않는 곳에서 눌러도 반응 없는 버튼이 보이지 않도록).
  const say = t.orderSay
    ? `<button class="order-say" type="button" hidden data-say="${escapeHtml(m.order)}"` +
      ` aria-label="${escapeHtml(t.orderSay)}">🔊 <span>${escapeHtml(t.orderSay)}</span></button>`
    : '';
  return `      <div class="order-card">` +
    `<span class="order-label">${escapeHtml(t.orderLabel)}</span>` +
    `<strong class="order-ko" lang="ko">${escapeHtml(m.order)}</strong>` +
    roman + say +
    `<span class="order-hint">${escapeHtml(t.orderHint)}</span></div>`;
}
/** 추천 코스 버튼 — 동선을 처음 쓰는 사람이 한 곳씩 담지 않아도 되게 합니다.
    실제로 글이 있는 곳만 남깁니다. 없는 slug 는 경고로 알립니다. */
function presetsHTML(posts, code, t) {
  const list = site.routes || [];
  if (!list.length) return '';
  const have = new Set(posts.map(p => p.slug));
  const cards = list.map(r => {
    const stops = (r.stops || []).filter(s => {
      if (have.has(s)) return true;
      warnings.push(`site.config.js 추천 코스 "${r.slug}" — ${s} 글이 없어 건너뜁니다`);
      return false;
    });
    if (stops.length < 2) return '';
    const name = (r.names && (r.names[code] || r.names.en)) || r.slug;
    return `        <button class="preset" type="button" data-route="${escapeHtml(r.slug)}" data-stops="${escapeHtml(stops.join(','))}">` +
      `<span class="preset-name">${escapeHtml(name)}</span>` +
      `<span class="preset-n">${escapeHtml(t.presetStops(stops.length))}</span>` +
      `<span class="preset-go">${escapeHtml(t.presetAdd)} →</span></button>`;
  }).filter(Boolean).join('\n');
  if (!cards) return '';
  return `      <section class="presets">
        <div class="presets-head"><h2>${escapeHtml(t.presetTitle)}</h2>` +
    `<span class="presets-hint">${escapeHtml(t.presetHint)}</span></div>
        <div class="preset-list">
${cards}
        </div>
      </section>`;
}
/** 추천 코스 미리보기 카드 — 홈·지역 페이지에서 동선을 눈에 띄게 보여줍니다.
    /saved 의 "코스 담기" 버튼과 달리 링크 카드입니다 — 누르면
    /saved?route=<slug> 로 가서 그 코스가 자동으로 담깁니다 (assets/saved.js).
    opts.regionSlug 를 주면 그 지역 글로 시작하는 코스만 남기고 지역 이름표는 뺍니다.
    예전에는 정류장 이름을 화살표로 이은 칩을 카드마다 늘어놓아 세로로 길었습니다.
    첫 정류장의 음식 사진을 썸네일로 썼더니 "코스"인데 "음식 사진"처럼 보인다는
    지적을 받아, 사진/배지 이미지 자리를 아예 없애고 코스 이름 자체를 훈민정음체
    굵게(.route-card-name)로 눈에 띄게 하는 쪽으로 바꿨습니다. */
function routeCardsHTML(posts, code, t, opts) {
  opts = opts || {};
  const list = site.routes || [];
  if (!list.length) return '';
  const d = localeDir(code);
  const base = opts.base || '';
  const bySlug = {};
  posts.forEach(p => { bySlug[p.slug] = p; });

  const cards = list.map(r => {
    const stops = (r.stops || []).filter(s => bySlug[s]);
    if (stops.length < 2) return null;
    const rSlug = (bySlug[stops[0]].meta || {}).region || '';
    if (opts.regionSlug && rSlug !== opts.regionSlug) return null;
    const name = (r.names && (r.names[code] || r.names.en)) || r.slug;
    const np = titleParts(name);
    const region = opts.regionSlug ? ''
      : `<span class="route-card-region">${escapeHtml(regionName(rSlug, code))}</span>`;
    return `        <a class="route-card" style="--r:var(--region-${escapeHtml(rSlug)})"` +
      ` href="${base}${d}saved?route=${encodeURIComponent(r.slug)}"` +
      ` aria-label="${escapeHtml(name + ' — ' + t.presetStops(stops.length))}">
          <span class="route-card-top">${region}<span class="route-card-n">${escapeHtml(t.presetStops(stops.length))}</span></span>
          <span class="route-card-name">${escapeHtml(np.name)}</span>` +
    (np.sub ? `\n          <span class="route-card-sub">${escapeHtml(np.sub)}</span>` : '') + `
        </a>`;
  }).filter(Boolean);
  if (!cards.length) return '';

  const head = opts.regionSlug
    ? `<div class="section-head"><h2>${escapeHtml(t.presetTitle)}</h2></div>`
    : `<div class="section-head"><h2>${escapeHtml(t.presetTitle)}</h2>` +
      `<a class="more" href="${base}${d}saved">${escapeHtml(t.routeShelfAll)} →</a></div>`;
  return `    <section class="section route-shelf">
      ${head}
      <div class="route-shelf-scroll">
${cards.join('\n')}
      </div>
    </section>`;
}
/** Davie's Pick — 홈 맨 위, 손수 고른 몇 곳을 가로로 넘겨 봅니다.
    글 프론트매터(ko)에 pick: true 를 단 글을 씁니다. 아직 하나도 없으면
    소문난 곳(famous) 최신 글로 자동으로 채워 빈 선반이 되지 않게 합니다.
    본문 그리드 카드보다 훨씬 작은 '티저' 카드라, 한 화면에 두세 장이 보입니다. */
function pickCardHTML(post, base, code, t) {
  const m = post.meta;
  const d = localeDir(code);
  const pPortrait = cardPortrait(m.thumb);
  const img = pPortrait ? pPortrait.path : (cardThumbPath(m.thumb) || m.thumb);
  const pDim = pPortrait ? ` width="${pPortrait.w}" height="${pPortrait.h}"` : ' width="400" height="267"';
  const pBox = '';
  const thumb = m.thumb
    ? `<img src="${base}${img}${imgVer(img)}" alt="${escapeHtml(m.title)}" loading="lazy" decoding="async"${pDim}${pPortrait ? focusStyle(m.thumb) : ''}>`
    : `<span class="pick-card-emoji" aria-hidden="true">${m.emoji || '📍'}</span>`;
  const g = m.cat === 'food' ? genreOf(m) : null;
  const kIcon = g ? (g.emoji || '') : (m.emoji || '📍');
  const kLabel = g ? genreName(g, code) : (t.category[m.cat] || m.cat);
  const tp = titleParts(m.title);
  return `        <a class="pick-card" href="${base}${d}posts/${post.slug}" style="--r:var(--region-${escapeHtml(m.region)})">
          <span class="pick-card-thumb${pBox}">${thumb}<span class="pick-card-badge">PICK</span></span>
          <span class="pick-card-body">
            <span class="pick-card-genre">${escapeHtml((kIcon + ' ' + kLabel).trim())}</span>
            <span class="pick-card-name">${escapeHtml(tp.name)}</span>` +
    (tp.sub ? `\n            <span class="pick-card-sub">${escapeHtml(tp.sub)}</span>` : '') + `
          </span>
        </a>`;
}
/** 카드가 가진 "상황" 표시 — 홈 상단 칩(안 매운 / 도보 5분 / 주문 문장 / 노포)이 이것으로 걸러냅니다.
    값은 전부 한국어 글에서 복사된 필드(spicy, subway, order, tagKeys)에서 나오므로 언어와 상관없이 같습니다. */
function cardFlags(m) {
  const f = [];
  if (m.cat === 'food' && String(m.spicy) === '0') f.push('mild');
  const walk = String(m.subway || '').trim().split(/\s+/).pop();
  if (/^\d+$/.test(walk) && Number(walk) <= 5) f.push('walk5');
  if (m.order) f.push('order');
  if ((m.tagKeys || []).indexOf('노포') !== -1) f.push('nopo');
  return f;
}
function flagChipsHTML(t, target) {
  const labels = t.heroFlags || {};
  return `        <div class="flags" data-target="${target}" role="group" aria-label="${escapeHtml(t.heroFlagLabel || '')}">` +
    ['mild', 'walk5', 'order', 'nopo'].map(k =>
      `<button type="button" class="flag" data-flag="${k}" aria-pressed="false">${escapeHtml(labels[k] || k)}</button>`).join('') +
    `</div>`;
}
/** 지역을 대표하는 글 — 소문난(famous) → 최신 순으로 사진이 있는 첫 글 */
function regionLeadPosts(posts, slug) {
  const inR = posts.filter(p => p.meta.region === slug && p.meta.thumb);
  const byDate = (a, b) => String(b.meta.date).localeCompare(String(a.meta.date));
  const fam = inR.filter(p => String(p.meta.famous) === 'true' || String(p.meta.pick) === 'true').sort(byDate);
  const rest = inR.filter(p => fam.indexOf(p) === -1).sort(byDate);
  // 식사 사진 → 카페·디저트 → 여행지 순 (지역 대표 사진이 카페 실내나 건물이 되지 않게)
  const isCafe = p => { const g = genreOf(p.meta); return !!g && g.slug === 'cafe-dessert'; };
  const foodFirst = arr => arr.filter(p => p.meta.cat === 'food' && !isCafe(p)).concat(arr.filter(p => p.meta.cat === 'food' && isCafe(p)), arr.filter(p => p.meta.cat !== 'food'));
  return foodFirst(fam).concat(foodFirst(rest));
}
/** 지역·동네 페이지 상단 사진 배경 — 그 곳의 대표 글(소문난 → 최신) 사진을 옅게 깔고 왼쪽을 어둡게 덮습니다. */
function regionHeroParts(list, regionSlug, base, code, t, crumbLast) {
  const d = localeDir(code);
  const lead = regionLeadPosts(list, regionSlug)[0] || list.filter(p => p.meta.thumb)[0];
  const img = lead ? lead.meta.thumb : '';
  const heroImg = img ? '    <img class="region-head-img" src="' + base + img + imgVer(img) + '" alt="" decoding="async" fetchpriority="high">\n' : '';
  const crumb = '<a href="' + base + d + '">' + escapeHtml(siteName(code)) + '</a> › ' +
    (crumbLast.href ? '<a href="' + crumbLast.href + '">' + escapeHtml(crumbLast.parent) + '</a> › ' : '') + '<span aria-current="page">' + escapeHtml(crumbLast.name) + '</span>';
  return { heroCls: img ? ' has-img' : '', heroImg, crumb, heroCount: escapeHtml(t.regionHeroCount(list.length)), heroHint: crumbLast.href ? '' : escapeHtml(t.regionHeroHint) };
}
/** 홈 "지역별로 둘러보기" 사진 타일 — 서울은 2x2, 나머지는 1칸. 지역색 없이 사진과 이름만. */
function regionTilesHTML(posts, base, code, t, totals) {
  const d = localeDir(code);
  const regs = site.regions.slice().sort((a, b) => (totals[b.slug] || 0) - (totals[a.slug] || 0));
  const tiles = regs.map((r, i) => {
    const n = totals[r.slug] || 0;
    const name = escapeHtml(regionName(r.slug, code));
    const lead = regionLeadPosts(posts, r.slug)[0];
    const img = lead ? (cardThumbPath(lead.meta.thumb) || lead.meta.thumb) : '';
    const pic = img ? `<img src="${base}${img}${imgVer(img)}" alt="" loading="lazy" decoding="async" width="700" height="467">` : '';
    const inner = `${pic}<span class="rtile-text"><b class="rtile-name">${name}</b><span class="rtile-n">${escapeHtml(t.statPlaces(n))}</span></span>`;
    const cls = 'rtile' + (i === 0 ? ' rtile-lead' : '') + (img ? '' : ' is-plain');
    return n ? `        <a class="${cls}" href="${base}${d}region/${r.slug}">${inner}</a>`
             : `        <span class="${cls} is-empty">${inner}</span>`;
  }).join('\n');
  return `    <section class="section home-regions">
      <div class="section-head"><h2>${escapeHtml(t.homeRegionsTitle)}</h2><span class="more">${escapeHtml(t.regionCount(site.regions.length))}</span></div>
      <div class="rtiles">
${tiles}
      </div>
    </section>`;
}
/** 홈 지역별 가로 카드 줄 — 지역마다 대표 글 3개 + "전체 보기" */
function regionRowsHTML(posts, base, code, t, totals) {
  const d = localeDir(code);
  const regs = site.regions.slice().sort((a, b) => (totals[b.slug] || 0) - (totals[a.slug] || 0)).filter(r => (totals[r.slug] || 0) >= 3);
  return regs.map(r => {
    const list = regionLeadPosts(posts, r.slug).slice(0, 3);
    if (list.length < 3) return '';
    const name = escapeHtml(regionName(r.slug, code));
    const cards = list.map(p => {
      const m = p.meta;
      const g = m.cat === 'food' ? genreOf(m) : null;
      const kick = g ? genreName(g, code) : (t.category[m.cat] || m.cat);
      const area = areaName(m.region, m.area, code);
      const img = cardThumbPath(m.thumb) || m.thumb;
      return `          <a class="mini" href="${base}${d}posts/${p.slug}">
            <span class="mini-thumb"><img src="${base}${img}${imgVer(img)}" alt="" loading="lazy" decoding="async" width="240" height="160"></span>
            <span class="mini-body"><span class="mini-kicker">${escapeHtml([kick, area].filter(Boolean).join(' / '))}</span><b>${escapeHtml(titleParts(m.title).name || m.title)}</b></span>
          </a>`;
    }).join('\n');
    return `    <section class="section home-row">
      <div class="section-head"><h2>${name}</h2><a class="more" href="${base}${d}region/${r.slug}">${escapeHtml(t.viewAll)} ›</a></div>
      <div class="minis">
${cards}
      </div>
    </section>`;
  }).join('\n');
}
function pickShelfHTML(posts, base, code, t) {
  const picked = posts.filter(p => String(p.meta.pick) === 'true');
  const list = (picked.length ? picked
    : posts.filter(p => String(p.meta.famous) === 'true').slice(0, 8));
  if (list.length < 3) return '';
  return `    <section class="section pick-shelf">
      <div class="section-head"><h2>${escapeHtml(t.pickShelfTitle)}</h2>` +
    `<span class="more">${escapeHtml(t.pickShelfHint)}</span></div>
      <div class="pick-shelf-scroll">
${list.map(p => pickCardHTML(p, base, code, t)).join('\n')}
      </div>
    </section>`;
}
/** 모음글(가이드) 픽 목록 — "OO 맛집 베스트" 같은 글에서, 이미 있는 글들을
    순서대로 엮어 보여줍니다. picks 는 [{slug, note}] — note 는 사람이 쓴
    한 줄 코멘트고, 사진·제목·링크는 그 slug 의 실제 글에서 그대로 가져옵니다
    (원본 글이 나중에 바뀌어도 모음글이 자동으로 최신 상태를 따라갑니다). */
/** 모음글 프론트매터 picks: ["slug|메모", ...] → [{slug, note}] */
function guidePicks(g) {
  return (g.meta.picks || []).map(row => {
    const s = String(row);
    const i = s.indexOf('|');
    return i < 0 ? null : { slug: s.slice(0, i).trim(), note: s.slice(i + 1).trim() };
  }).filter(Boolean);
}

function guideListHTML(picks, postsBySlug, base, code, t) {
  const d = localeDir(code);
  const rows = picks.map((pick, i) => {
    const p = postsBySlug[pick.slug];
    if (!p) { warnings.push(`가이드가 존재하지 않는 글을 가리킵니다: ${pick.slug}`); return ''; }
    const m = p.meta;
    const img = cardThumbPath(m.thumb) || m.thumb;
    const thumb = img
      ? `<img src="${base}${img}${imgVer(img)}" alt="${escapeHtml(m.title)}" loading="lazy" decoding="async" width="120" height="90">`
      : `<span class="guide-pick-emoji" aria-hidden="true">${m.emoji || '📍'}</span>`;
    return `        <a class="guide-pick" href="${base}${d}posts/${p.slug}" style="--r:var(--region-${escapeHtml(m.region)})">
          <span class="guide-pick-n">${i + 1}</span>
          <span class="guide-pick-thumb">${thumb}</span>
          <span class="guide-pick-body">
            <span class="guide-pick-name">${escapeHtml(shortTitle(m.title))}</span>
            <span class="guide-pick-note">${escapeHtml(pick.note)}</span>
          </span>
        </a>`;
  }).filter(Boolean).join('\n');
  return `      <div class="guide-list">\n${rows}\n      </div>`;
}
/** 지역·동네 페이지의 장르 바로가기 칩 — 그 목록에 실제로 있는 음식 장르만,
    글 많은 순. filter.js 가 .gchips[data-target] → 그리드의 카드 data-genre 를
    걸러 그 자리에서 좁힙니다 (페이지 이동도 검색도 아닙니다).
    칩 자체만 돌려주고, "음식 종류로 좁히기" 라벨과 접었다 펼치는 버튼은
    filterBarHTML() 이 동네 이동 링크와 함께 묶어 하나의 필터 바로 그립니다. */
function genreQuickChipsHTML(list, code, t) {
  const food = list.filter(p => p.meta.cat === 'food');
  if (food.length < 5) return '';
  const counts = {};
  for (const p of food) {
    const g = genreOf(p.meta);
    if (g) counts[g.slug] = (counts[g.slug] || 0) + 1;
  }
  const slugs = Object.keys(counts).sort((a, b) => counts[b] - counts[a] || a.localeCompare(b));
  if (slugs.length < 2) return '';
  const chip = (genre, label, n, on) =>
    `<button class="gchip${on ? ' on' : ''}" type="button" data-genre="${escapeHtml(genre)}" data-label="${escapeHtml(label)}">` +
    `${escapeHtml(label)}<span class="n">${n}</span></button>`;
  const chips = [chip('all', t.all, food.length, true)].concat(
    slugs.map(s => {
      const g = genreOfSlug(s);
      const label = (g && g.emoji ? g.emoji + ' ' : '') + genreName(s, code);
      return chip(s, label, counts[s], false);
    })
  );
  return `    <div class="gchips" data-target="region-grid">
      ${chips.join('\n      ')}
    </div>`;
}

/** 지역 페이지 상단의 "동네" · "음식 종류" 필터 바.
    예전에는 동네 이동 링크(.arealinks)와 음식 종류 칩(.gchips)이 각각 늘
    펼쳐진 채로 화면을 차지했습니다. 이제 접힌 버튼 두 개로 줄이고, 누르면
    그 아래에 패널이 펼쳐집니다 (동작은 assets/filter.js 의 .fbar 처리기).
    "동네"는 필터가 아니라 다른 페이지(동네 페이지)로 가는 링크라 선택 상태를
    표시하지 않고, "음식 종류"만 filter.js 가 고른 값을 버튼에 그대로 보여줍니다.
    둘 중 하나만 있어도(예: 동네 페이지에서는 음식 종류만) 그만큼만 그립니다.
    "동네" 패널은 지역 페이지에 들어오자마자 동네 목록이 바로 보여야 한다는
    요청으로 기본 펼침 상태로 둡니다(Sep 2026) — "음식 종류"는 그대로 접힌 채 시작합니다.
    filter.js 의 아코디언 로직(하나 열면 나머지 닫기)은 그대로라 클릭하면 정상 동작합니다. */
/* ==========================================================================
   서울 일러스트 지도 (2026-12 개편) — 서울 지역 페이지의 "어느 동네로 갈까요?"
   구 경계는 통계지리정보서비스(통계청) 2013 행정구역경계를 단순화한 것(content/seoul-map.json).
   SGIS 안내: 라이선스 제한 없음, 사용 시 "통계지리정보서비스 제공" 출처 표시 → 지도 아래에 적습니다.
   핀은 그 동네 글들의 평균 위·경도를 같은 변환(T)으로 옮긴 위치입니다.
   ========================================================================== */
let _seoulMapData = null;
function seoulMapData() {
  if (!_seoulMapData) _seoulMapData = JSON.parse(fs.readFileSync(path.join(CONTENT, 'seoul-map.json'), 'utf8'));
  return _seoulMapData;
}
let _areaMapData = null;
function areaMapData(regionSlug) {
  if (!_areaMapData) {
    _areaMapData = JSON.parse(fs.readFileSync(path.join(CONTENT, 'area-maps.json'), 'utf8'));
    _areaMapData.seoul = seoulMapData();
  }
  return _areaMapData[regionSlug] || null;
}
function areaMapHTML(regionSlug, inRegion, base, code, t) {
  const M = areaMapData(regionSlug);
  if (!M) return '';
  const isSeoul = regionSlug === 'seoul';
  const d = localeDir(code);
  const e = escapeHtml;
  const proj = (lat, lng) => [M.T.x0 + M.T.kx * lng, M.T.y0 - M.T.ky * lat];
  const areas = areasOf(regionSlug).map(a => {
    const ps = inRegion.filter(p => p.meta.area === a.slug);
    const geo = ps.filter(p => p.meta.lat && p.meta.lng);
    if (!ps.length) return null;
    const lat = geo.length ? geo.reduce((s, p) => s + Number(p.meta.lat), 0) / geo.length : null;
    const lng = geo.length ? geo.reduce((s, p) => s + Number(p.meta.lng), 0) / geo.length : null;
    return { slug: a.slug, name: areaName(regionSlug, a.slug, code), n: ps.length, posts: ps, xy: lat === null ? null : proj(lat, lng) };
  }).filter(Boolean);
  if (areas.length < 2) return '';
  const r1 = x => Math.round(x * 10) / 10;

  // 시·군·구 다각형이 핀을 품고 있으면 강조색 (여러 조각은 하나라도 품으면)
  const inRing = (pt, q) => {
    let c = false;
    for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
      const xi = q[i][0], yi = q[i][1], xj = q[j][0], yj = q[j][1];
      if (((yi > pt[1]) !== (yj > pt[1])) && pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  const inside = (pt, dstr) => dstr.split('M').filter(Boolean).some(seg => {
    const n = (seg.match(/-?[0-9.]+/g) || []).map(Number); const q = [];
    for (let i = 0; i + 1 < n.length; i += 2) q.push([n[i], n[i + 1]]);
    return inRing(pt, q);
  });
  const guSvg = M.gu.map((g, i) => {
    const has = areas.some(a => a.xy && inside(a.xy, g.d));
    return '<path class="g' + (i % 5) + (has ? ' has' : '') + '" d="' + g.d + '"/>';
  }).join('');

  // 보기 영역
  let full, zoom = null;
  if (isSeoul) {
    const pad0 = 50;
    full = [M.bbox[0] - pad0, M.bbox[1] - pad0, M.bbox[2] - M.bbox[0] + 2 * pad0, M.bbox[3] - M.bbox[1] + 2 * pad0];
    const c1 = proj(37.595, 126.895), c2 = proj(37.525, 127.03);
    const zw = c2[0] - c1[0], zh = zw * full[3] / full[2];
    zoom = [c1[0], (c1[1] + c2[1]) / 2 - zh / 2, zw, zh];
  } else {
    full = M.view;
  }
  // 핀·라벨 크기 — 지도가 화면에 그려지는 배율이 낮으면(세로로 긴 지역) 핀을 키워 글자가 읽히게 합니다
  const shownScale = Math.min(880 / full[2], 700 / full[3]);
  const ps = isSeoul ? 1 : Math.max(1, Math.min(2.2, 0.64 / shownScale));

  // 핀 라벨 겹침 피하기 — 아래/위/오른쪽/왼쪽 순으로 비어 있는 자리를 고릅니다
  const FS = 24;
  const wOf = s => Array.from(s).reduce((w, ch) => w + (ch.charCodeAt(0) > 255 ? FS : FS * 0.58), 0) * ps;
  const placed = [];
  const hit = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  const pins = areas.filter(a => a.xy).sort((a, b) => b.n - a.n).map(a => {
    const x = a.xy[0], y = a.xy[1], w = wOf(a.name) + 12 * ps, s = ps;
    const pinBox = [x - 22 * s, y - 56 * s, x + 22 * s, y + 4 * s];
    const spots = [
      { dx: 0, dy: 30, anchor: 'middle', box: [x - w / 2, y + 6 * s, x + w / 2, y + 36 * s] },
      { dx: 0, dy: -64, anchor: 'middle', box: [x - w / 2, y - 92 * s, x + w / 2, y - 60 * s] },
      { dx: 26, dy: -22, anchor: 'start', box: [x + 24 * s, y - 44 * s, x + 24 * s + w, y - 12 * s] },
      { dx: -26, dy: -22, anchor: 'end', box: [x - 24 * s - w, y - 44 * s, x - 24 * s, y - 12 * s] }
    ];
    const pick = spots.find(sp => !placed.some(b => hit(sp.box, b)) && !placed.some(b => hit(pinBox, b))) || spots[0];
    placed.push(pick.box, pinBox);
    a.spot = pick;
    return a;
  });
  const pinSvg = pins.map(a => {
    const href = base + d + regionSlug + '/' + a.slug;
    const label = a.name + ' ' + a.n;
    return '<a class="pin" href="' + href + '" aria-label="' + e(label) + '" style="transform:translate(' + r1(a.xy[0]) + 'px,' + r1(a.xy[1]) + 'px) scale(var(--ps,1))">' +
      '<g class="pb"><path class="pd" d="M0 0L-12 -25A20 20 0 1 1 12 -25Z"/><text class="pn" x="0" y="-27" text-anchor="middle">' + a.n + '</text></g>' +
      '<text class="pl" x="' + a.spot.dx + '" y="' + a.spot.dy + '" text-anchor="' + a.spot.anchor + '">' + e(a.name) + '</text></a>';
  }).join('');
  const view = a => a.map(r1).join(' ');

  const river = M.river ? '<g class="river" aria-hidden="true" filter="url(#am-rough)"><path class="rv-w" d="' + M.river + '"/><path class="rv" d="' + M.river + '"/><path class="rv-f" d="' + M.river + '"/></g>' : '';
  const svg = '<svg class="areamap-svg" viewBox="' + view(full) + '" data-full="' + view(full) + '"' + (zoom ? ' data-zoom="' + view(zoom) + '"' : '') + ' style="--ps:' + r1(ps) + '" role="img" aria-label="' + e(t.areaMapTitle) + '" xmlns="http://www.w3.org/2000/svg">' +
    '<defs><filter id="am-rough" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="2" seed="4" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="5"/></filter></defs>' +
    '<rect class="sea" x="' + r1(full[0]) + '" y="' + r1(full[1]) + '" width="' + r1(full[2]) + '" height="' + r1(full[3]) + '"/>' +
    '<g class="land" filter="url(#am-rough)">' + M.land.map(p => '<path d="' + p + '"/>').join('') + '</g>' +
    '<g class="gus" filter="url(#am-rough)">' + guSvg + '</g>' + river +
    '<g class="pins">' + pinSvg + '</g></svg>';

  // 오른쪽 동네 목록 + "동네 묶음" 타일 (둘 다 진짜 링크 — 지도를 못 쓰는 환경·검색엔진용)
  const sorted = areas.slice().sort((a, b) => b.n - a.n);
  const list = sorted.map(a =>
    '<li><a href="' + base + d + regionSlug + '/' + a.slug + '"><span>' + e(a.name) + '</span><b>' + a.n + '</b></a></li>').join('');
  const tiles = sorted.map((a, i) => {
    const lead = a.posts.filter(p => p.meta.thumb).sort((x, y) => String(y.meta.date).localeCompare(String(x.meta.date)))[0];
    const img = lead ? (cardThumbPath(lead.meta.thumb) || lead.meta.thumb) : '';
    const pic = img ? '<img src="' + base + img + imgVer(img) + '" alt="" loading="lazy" decoding="async" width="700" height="467">' : '';
    const names = a.posts.slice().sort((x, y) => String(y.meta.date).localeCompare(String(x.meta.date))).slice(0, 2)
      .map(p => titleParts(p.meta.title).name || p.meta.title).join(', ');
    return '<a class="rtile atile' + (img ? '' : ' is-plain') + '" href="' + base + d + regionSlug + '/' + a.slug + '">' + pic +
      '<span class="rtile-text"><b class="rtile-name">' + e(a.name) + '</b><span class="rtile-n">' + e(t.statPlaces(a.n)) + '</span><span class="atile-sub">' + e(names) + '</span></span></a>';
  }).join('');

  return '  <section class="wrap areamap" aria-labelledby="areamap-h">\n' +
    '    <div class="section-head"><h2 id="areamap-h">' + e(t.areaMapTitle) + '</h2><span class="more">' + e(t.areaMapHint) + '</span></div>\n' +
    '    <input type="radio" name="amv" id="amv-map" class="amv" checked><input type="radio" name="amv" id="amv-tiles" class="amv">\n' +
    '    <div class="amtabs"><label for="amv-map">' + e(t.areaMapTabMap) + '</label><label for="amv-tiles">' + e(t.areaMapTabTiles) + '</label></div>\n' +
    '    <div class="am-pane am-map">\n' +
    '      <div class="am-canvas">' + svg + (zoom ? '<button type="button" class="am-zoom" data-in="' + e(t.areaMapZoomIn) + '" data-out="' + e(t.areaMapZoomOut) + '" aria-pressed="false">' + e(t.areaMapZoomIn) + '</button>' : '') + '</div>\n' +
    '      <ul class="am-list">' + list + '</ul>\n' +
    '    </div>\n' +
    '    <div class="am-pane am-tiles"><div class="rtiles atiles">' + tiles + '</div></div>\n' +
    '    <p class="am-credit">' + e(t.areaMapCredit) + '</p>\n' +
    '    <script src="' + base + 'assets/areamap.js' + imgVer('assets/areamap.js') + '" defer></script>\n' +
    '  </section>\n';
}

function filterBarHTML(areaLinksInner, genreInner, code, t) {
  const e = escapeHtml;
  const parts = [];
  if (areaLinksInner) {
    parts.push({
      id: 'fp-area',
      open: true,
      btn: `<button class="fbtn open" type="button" data-panel="fp-area" aria-expanded="true" aria-controls="fp-area">` +
        `<span class="fbtn-label">${e(t.areaJumpLabel)}</span>` +
        `<span class="fbtn-arrow" aria-hidden="true">▾</span></button>`,
      body: areaLinksInner
    });
  }
  if (genreInner) {
    parts.push({
      id: 'fp-genre',
      btn: `<button class="fbtn" type="button" data-panel="fp-genre" aria-expanded="false" aria-controls="fp-genre">` +
        `<span class="fbtn-label">${e(t.genreNarrowLabel)}</span>` +
        `<span class="fbtn-value" hidden></span>` +
        `<span class="fbtn-arrow" aria-hidden="true">▾</span></button>`,
      body: genreInner
    });
  }
  if (!parts.length) return '';
  return `  <div class="wrap fbar">
    <div class="fbar-buttons">
${parts.map(p => '      ' + p.btn).join('\n')}
    </div>
${parts.map(p => `    <div class="fpanel" id="${p.id}"${p.open ? '' : ' hidden'}>\n${p.body}\n    </div>`).join('\n')}
  </div>`;
}
/** 동네 지도 — 지역·동네 페이지 목록 옆에 붙는 "약도" 입니다.
    진짜 지도 타일(구글맵 API 등)을 쓰면 의존성이 생기므로, 이미 모든 글에 있는
    lat/lng 만으로 그 목록의 좌표 범위에 맞춰 점을 찍습니다 — 정확한 지도가 아니라
    "이 중에 뭐가 서로 가까운지" 감을 잡는 용도입니다. 위도 1도와 경도 1도의
    실제 거리가 달라서(위도가 올라갈수록 경도 1도가 짧아짐), 화면에 찍을 때
    실제 거리 비율이 어긋나지 않도록 위도 보정을 해서 좌표를 잡습니다.
    글이 2개 미만이거나(비교할 게 없음) 25개 넘으면(너무 흩어져 있어 약도로는
    오히려 헷갈림 — 보통 지역 전체 페이지) 아예 안 그립니다. */
function mapBBoxOf(list) {
  const pts = list
    .filter(p => p.meta.lat && p.meta.lng)
    .map(p => ({
      slug: p.slug, title: p.meta.title, name: shortTitle(p.meta.title), region: p.meta.region,
      lat: parseFloat(p.meta.lat), lng: parseFloat(p.meta.lng)
    }))
    .filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  if (pts.length < 2 || pts.length > 25) return null;

  const lats = pts.map(p => p.lat), lngs = pts.map(p => p.lng);
  let minLat = Math.min(...lats), maxLat = Math.max(...lats);
  let minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
  const latPad = (maxLat - minLat || 0.002) * 0.18;
  const lngPad = (maxLng - minLng || 0.002) * 0.18;
  minLat -= latPad; maxLat += latPad; minLng -= lngPad; maxLng += lngPad;
  return { pts, minLat, maxLat, minLng, maxLng };
}

function schematicMapHTML(list, base, code, t, mapImg) {
  const d = localeDir(code);
  const box = mapBBoxOf(list);
  if (!box) return '';
  const { pts, minLat, maxLat, minLng, maxLng } = box;

  const midLat = (minLat + maxLat) / 2;
  const kmPerLat = 111;
  const kmPerLng = 111 * Math.cos(midLat * Math.PI / 180);
  const physW = (maxLng - minLng) * kmPerLng;
  const physH = (maxLat - minLat) * kmPerLat;
  const scale = Math.min(100 / physW, 100 / physH) * 0.92;   // 100 = 뷰 상 % 단위, 0.92 = 안쪽 여백
  const offX = (100 - physW * scale) / 2, offY = (100 - physH * scale) / 2;
  const toXY = (lat, lng) => [
    offX + (lng - minLng) * kmPerLng * scale,
    offY + (maxLat - lat) * kmPerLat * scale   // 위도가 높을수록(북쪽) 위(y 작게)
  ];

  const dots = pts.map(p => {
    const [x, y] = toXY(p.lat, p.lng);
    // 좌표만 찍으면 외국인 방문자는 그게 어디인지 알 길이 없어서, 점 옆에 상호명을
    // 작게 같이 답니다(전체 제목은 너무 기니 대시 앞 이름만).
    return `        <a class="smap-dot" href="${base}${d}posts/${p.slug}" data-slug="${escapeHtml(p.slug)}"` +
      ` style="left:${x.toFixed(2)}%;top:${y.toFixed(2)}%;--r:var(--region-${escapeHtml(p.region)})"` +
      ` aria-label="${escapeHtml(p.title)}"><span class="smap-label">${escapeHtml(p.name)}</span></a>`;
  }).join('\n');

  // mapImg 가 있으면(빌드 시점에 Geoapify 에서 미리 받아둔 배경 지도) 그 위에 점을 얹고,
  // 없으면(키 미설정·요청 실패) CSS 의 격자 배경만 남습니다 — 둘 다 방문자 브라우저는
  // 외부 지도 서버에 붙지 않습니다(이미 저장된 이미지거나, 격자뿐).
  const mapStyle = mapImg ? ` style="background-image:url('${base}${mapImg}')"` : '';
  const mapClass = mapImg ? ' has-mapimg' : '';
  // 배경 지도가 진짜 지도면 "실제 지도가 아닙니다" 문구 대신 출처 표기를 보여줍니다
  // (점 위치는 여전히 근사치이지만, 바탕 자체는 진짜 OpenStreetMap 렌더입니다).
  const note = mapImg
    ? `<p class="region-map-attrib">${escapeHtml(t.mapPanelAttrib || '')} <a href="https://www.geoapify.com" target="_blank" rel="noopener">Geoapify</a></p>`
    : `<p class="region-map-note">${escapeHtml(t.mapPanelNote)}</p>`;

  return `      <button class="region-map-toggle" type="button" data-panel="region-map-panel">
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z"/></svg>
        ${escapeHtml(t.mapPanelToggle(pts.length))}
      </button>
      <aside class="region-map-panel" id="region-map-panel">
        <div class="region-map-head">
          <span class="region-map-title">${escapeHtml(t.mapPanelTitle)}</span>
          <button class="region-map-close" type="button" aria-label="${escapeHtml(t.mapPanelClose)}">&times;</button>
        </div>
        <div class="schematic-map-frame">
          <div class="schematic-map${mapClass}" data-target="region-grid"${mapStyle}>
${dots}
          </div>
          <div class="smap-zoom">
            <button type="button" class="smap-zoom-btn smap-zoom-in" aria-label="${escapeHtml(t.mapZoomIn || 'Zoom in')}">+</button>
            <button type="button" class="smap-zoom-btn smap-zoom-out" aria-label="${escapeHtml(t.mapZoomOut || 'Zoom out')}">&minus;</button>
          </div>
        </div>
        ${note}
      </aside>`;
}

/** 위 schematicMapHTML 이 쓸 배경 지도 이미지를 빌드 시작 시 한 번에 미리 받아 둡니다.
 *  Geoapify Static Maps API(무료 키, area=rect: 로 우리가 쓰는 것과 똑같은 좌표 범위를
 *  그대로 넘길 수 있어 점 위치와 어긋나지 않습니다) — 방문자 브라우저는 이 요청에
 *  관여하지 않고, 빌드 결과물(이미 저장된 이미지)만 받습니다.
 *  키가 없거나 요청이 실패하면 그냥 건너뜁니다 — schematicMapHTML 은 CSS 격자로 대체됩니다. */
async function prefetchMapImages(posts) {
  const images = {};
  const key = process.env.GEOAPIFY_KEY || site.geoapifyKey;   // 키는 저장소가 아니라 Cloudflare 환경변수에 둡니다
  if (!key) {
    warnings.push('GEOAPIFY_KEY 환경변수(또는 site.config.js 의 geoapifyKey)가 없어 동네 지도 배경 이미지를 건너뜁니다 (격자 배경으로 대체)');
    return images;
  }
  const targets = [];
  for (const r of site.regions) {
    const inRegion = posts.filter(p => p.meta.region === r.slug);
    targets.push({ key: r.slug, list: inRegion });
    for (const a of areasOf(r.slug)) {
      const inArea = inRegion.filter(p => p.meta.area === a.slug);
      targets.push({ key: `${r.slug}-${a.slug}`, list: inArea });
    }
  }

  const outDir = path.join(STATIC, 'assets', 'img', 'maps');
  fs.mkdirSync(outDir, { recursive: true });

  for (const { key: mapKey, list } of targets) {
    const box = mapBBoxOf(list);
    if (!box) continue;
    const { minLat, maxLat, minLng, maxLng } = box;
    const url = `https://maps.geoapify.com/v1/staticmap?style=osm-bright&width=640&height=640` +
      `&area=rect:${minLng.toFixed(5)},${maxLat.toFixed(5)},${maxLng.toFixed(5)},${minLat.toFixed(5)}` +
      `&apiKey=${key}`;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const ct = res.headers.get('content-type') || '';
      const ext = ct.includes('png') ? 'png' : 'jpg';   // Geoapify 는 기본으로 jpeg 를 돌려줍니다
      const buf = Buffer.from(await res.arrayBuffer());
      const rel = `assets/img/maps/${mapKey}.${ext}`;
      fs.writeFileSync(path.join(STATIC, rel), buf);
      images[mapKey] = rel;
    } catch (e) {
      warnings.push(`동네 지도 배경(${mapKey}) 요청 실패 — 격자 배경으로 대체: ${e.message}`);
    }
  }
  return images;
}
/** 제철 배지.
    season      = 제철인 달 (쉼표. 예: 12,1,2)
    seasonMode  = only : 그 철에만 나옵니다  ·  best : 그때가 가장 좋습니다
    두 가지를 나눈 이유 — "못 먹을 수 있음"과 "그때가 제일 좋음"을 같이 표시하면
    가을에 벚꽃 카페를 보고 "제철 아님"이라 여겨 안 가는 일이 생깁니다.
    지금이 제철인지는 방문자 브라우저가 판단합니다 (빌드는 캐시되므로 "지금"을 모릅니다). */
function seasonHTML(m, t) {
  const raw = String(m.season || '').trim();
  if (!raw) return '';
  const months = raw.split(',')
    .map(x => parseInt(x, 10))
    .filter(n => n >= 1 && n <= 12);
  if (!months.length) return '';
  const mode = m.seasonMode === 'only' ? 'only' : 'best';
  const names = String(t.monthNames || '').split(',');
  const nm = n => names[n - 1] || String(n);
  // 12,1,2 처럼 해를 넘기는 경우가 있어 정렬하지 않고 적은 순서의 처음·끝을 씁니다.
  // 한 달이면 그 달만, 여러 달이면 "12월 ~ 2월" 처럼 범위로 보여줍니다.
  const label = months.length === 1
    ? nm(months[0])
    : t.monthRange(nm(months[0]), nm(months[months.length - 1]));
  const line = mode === 'only' ? t.seasonOnly(label) : t.seasonBest(label);
  return `      <p class="season season-${mode}" data-months="${months.join(',')}" data-mode="${mode}"` +
    ` data-t-off="${escapeHtml(t.seasonOff)}" data-t-now="${escapeHtml(t.seasonNow)}">` +
    `<span class="season-label">${escapeHtml(t.seasonLabel)}</span>` +
    `<span class="season-when">${escapeHtml(line)}</span>` +
    `<span class="season-now" hidden></span></p>`;
}
/** JPEG 파일의 실제 가로·세로를 읽습니다 (외부 라이브러리 없이 헤더만 파싱).
    왜 필요한가 — og:image:width/height 를 1600x1200 으로 고정해 두었는데
    실제 사진의 절반이 세로(1200x1600)라, 카카오톡·페이스북 미리보기가
    엉뚱하게 잘렸습니다. 실제 값을 넣어야 미리보기가 제대로 나옵니다.
    형식: SOI(FFD8) 뒤로 마커를 따라가다 SOF0/1/2 에서 크기를 읽습니다. */
const jpegSizeCache = {};
function jpegSize(relPath) {
  if (relPath in jpegSizeCache) return jpegSizeCache[relPath];
  let out = null;
  try {
    const buf = fs.readFileSync(path.join(STATIC, relPath));
    if (buf.length > 4 && buf[0] === 0xFF && buf[1] === 0xD8) {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xFF) { i++; continue; }          // 마커 시작을 찾습니다
        const marker = buf[i + 1];
        if (marker === 0xD8 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) { i += 2; continue; }
        const len = buf.readUInt16BE(i + 2);
        // SOF0(베이스라인) · SOF1 · SOF2(프로그레시브) 에 크기가 들어 있습니다
        if (marker === 0xC0 || marker === 0xC1 || marker === 0xC2) {
          out = { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) };
          break;
        }
        i += 2 + len;
      }
    }
  } catch (e) { /* 파일이 없거나 형식이 다르면 그냥 넘어갑니다 */ }
  jpegSizeCache[relPath] = out;
  return out;
}

/** 이미지 주소 뒤에 ?v=<파일해시> 를 붙입니다.
    같은 파일명으로 사진 내용만 바꿔도 주소가 달라지므로, _headers 의
    'Cache-Control: immutable' 로 1년 고정 캐시된 브라우저·CDN 도 새 그림을 받습니다.
    CSS·JS 는 base.html 에서 ?v={{v}} 로 이미 처리되지만 이미지는 빠져 있었습니다. */
const _imgVer = {};
function imgVer(rel) {
  if (!rel) return '';
  const key = String(rel).replace(/[?#].*$/, '').replace(/^\//, '');
  if (key in _imgVer) return _imgVer[key];
  let v = '';
  try {
    v = '?v=' + crypto.createHash('sha1').update(fs.readFileSync(path.join(STATIC, key))).digest('hex').slice(0, 8);
  } catch (e) { /* 파일이 없으면 버전 없이 둡니다 */ }
  _imgVer[key] = v;
  return v;
}

/** 목록 카드용 작은 사진 (assets/img/sm/…). tools/optimize-images.ps1 이 만듭니다.
    카드는 화면에 255~350px 로 그려지는데 원본(1200~1600px)을 그대로 보내면
    홈을 끝까지 스크롤할 때 썸네일만 12MB 였습니다. 파일이 없으면 원본을 씁니다. */
function cardThumbPath(thumb) {
  if (!thumb) return null;
  const m = String(thumb).match(/^(.*\/)([^\/]+)$/);
  if (!m) return null;
  const small = `${m[1]}sm/${m[2]}`;
  try {
    fs.accessSync(path.join(STATIC, small));
    return small;
  } catch (e) { return null; }
}
/** 세로 사진용 카드 이미지 (assets/img/smp/…, 높이 640px, tools/optimize-images.ps1 이 만듭니다).
    sm 은 3:2 로 가운데를 잘라 두기 때문에 세로 사진은 절반이 사라집니다(음식이 잘림).
    세로 사진은 잘라내지 않은 이 파일을 카드 안에 통째로 넣고 양옆은 흐린 같은 사진으로 채웁니다.
    파일이 없거나 가로 사진이면 null — 그때는 기존 sm 을 그대로 씁니다. */
function cardPortrait(thumb) {
  if (!thumb) return null;
  const m = String(thumb).match(/^(.*\/)([^\/]+)$/);
  if (!m) return null;
  const p = `${m[1]}smp/${m[2]}`;
  const sz = jpegSize(p);
  return sz && sz.h > sz.w ? { path: p, w: sz.w, h: sz.h } : null;
}
/** 사진마다 "칸에 맞춰 잘릴 때 어느 높이를 보여 줄지" — content/img-focus.json (세로 위치 %).
    적혀 있지 않으면 가운데. 카드·PICK 카드·글 맨 위 사진이 모두 이 값을 씁니다. */
let _imgFocus = null;
function focusStyle(thumb) {
  if (!_imgFocus) {
    try { _imgFocus = JSON.parse(fs.readFileSync(path.join(CONTENT, 'img-focus.json'), 'utf8')); }
    catch (e) { _imgFocus = {}; }
  }
  const k = String(thumb || '').replace(/^.*\//, '').replace(/\.[^.]+$/, '');
  const y = _imgFocus[k];
  return typeof y === 'number' ? ` style="object-position:50% ${y}%"` : '';
}
/** 글 하단 태그 칩.
    --------------------------------------------------------------------------
    분류 키는 한국어 글의 tags 하나만 봅니다 (applyGeo 가 tagKeys 로 심어줍니다).
    그중 site.config.js 의 tagChips 에 등록된 것만 칩으로 나오고,
    화면에 보이는 이름은 그 언어의 names 를 씁니다.

    전에는 언어별 글마다 태그를 따로 적어서, 같은 글인데 한국어는 칩 3개,
    일본어는 0개가 되는 일이 41개 중 30개에서 생겼습니다. 이제 구조상 불가능합니다.

    칩은 태그별 페이지를 만들지 않고 홈 검색으로 보냅니다 (/?q=심야).
    글 한두 개짜리 얇은 페이지를 늘리면 색인에 불리하기 때문입니다. */
const TAG_CHIPS = Array.isArray(site.tagChips) ? site.tagChips : [];
const TAG_BY_KEY = new Map(TAG_CHIPS.map(x => [String(x.key), x]));

/** 그 언어에서 보여줄 태그 이름 (없으면 한국어 키를 그대로) */
function tagName(entry, code) {
  return (entry.names && (entry.names[code] || entry.names.ko)) || entry.key;
}

/** 이 글에 붙는 칩 목록 — 등록된 순서를 따릅니다 (글마다 순서가 흔들리지 않게) */
function chipsOf(m) {
  const keys = new Set((m.tagKeys || []).map(x => String(x).trim()));
  return TAG_CHIPS.filter(e => keys.has(e.key));
}

function tagChipsHTML(m, base, code, t) {
  const list = chipsOf(m).slice(0, 6);   // 너무 많으면 칩이 지저분해집니다
  if (!list.length) return '';
  const d = localeDir(code);
  const chips = list.map(e => {
    const name = tagName(e, code);
    return `<a class="tagchip" href="${linkTo(base + d)}?q=${encodeURIComponent(name)}">${escapeHtml(name)}</a>`;
  }).join('');
  return `    <nav class="tagchips" aria-label="${escapeHtml(t.tagLabel)}">` +
    `<span class="tagchips-label">${escapeHtml(t.tagLabel)}</span>${chips}</nav>`;
}

/** 맛집 글 맨 아래 "○○ 맛집 더 보기" 링크 줄 (Oct 2026).
 *  지금까지 글 → 동네·장르·지역 링크는 상단 빵부스러기에 "영등포"·"해산물"처럼 이름만 있었습니다.
 *  여기서는 검색어에 가까운 문구("영등포 맛집 더 보기")를 앵커로 써서, 글에서 목록 페이지로 가는
 *  내부 링크가 무엇을 가리키는지 분명히 합니다. 눈에 띄는 UI 를 늘리지 않으려고 작은 글자 한 줄로만 둡니다.
 *  동네·장르 링크는 그 페이지가 색인되는 경우(글 수가 기준 이상)에만 겁니다 — noindex 페이지로
 *  키워드 앵커를 보내지 않으려는 것. 지역 링크는 항상 색인되므로 늘 겁니다. 맛집 글에만 붙입니다. */
function moreLinksHTML(m, posts, base, code, t) {
  if (m.cat !== 'food' || !m.region || typeof t.moreAreaTpl !== 'string') return '';
  const d = localeDir(code);
  const sub = (tpl, x) => escapeHtml(String(tpl).replace('{x}', x));
  const items = [];
  const an = m.area ? areaName(m.region, m.area, code) : '';
  if (an && posts.filter(x => x.meta.region === m.region && x.meta.area === m.area).length >= AREA_PAGE_MIN) {
    items.push(`<a href="${base}${d}${escapeHtml(m.region)}/${escapeHtml(m.area)}">${sub(t.moreAreaTpl, an)}</a>`);
  }
  const g = genreOf(m);
  if (g && posts.filter(x => { const gg = genreOf(x.meta); return gg && gg.slug === g.slug; }).length >= GENRE_PAGE_MIN) {
    // 카페·디저트는 "맛집"이 어색해서 한국어만 "더 보기"로 (제목의 맛집 단어를 카페에 안 붙이는 것과 같은 이유)
    const gTpl = (code === 'ko' && g.slug === 'cafe-dessert') ? '{x} 더 보기' : t.moreGenreTpl;
    items.push(`<a href="${base}${d}food/${g.slug}">${sub(gTpl, genreName(g, code))}</a>`);
  }
  items.push(`<a href="${base}${d}region/${escapeHtml(m.region)}">${sub(t.moreRegionTpl, regionName(m.region, code))}</a>`);
  return `    <nav class="post-more" aria-label="${escapeHtml(t.moreNavLabel)}">${items.join('')}</nav>`;
}
/** 홈 히어로, 검색창 아래 — 인기 검색어 칩 + 신뢰 통계 한 줄 (Sep 2026).
 *  오른쪽 지도 카드보다 왼쪽 글이 짧아 생기던 빈 공간을 채웁니다.
 *  칩은 site.config.js 의 homePopularSearches, 통계는 실제 글·지역·언어 수를 그대로 읽습니다. */
function heroFillerHTML(base, code, t, totalPlaces) {
  const d = localeDir(code);
  const searches = Array.isArray(site.homePopularSearches) ? site.homePopularSearches : [];
  const chips = searches.map(s => {
    const name = s[code] || s.ko;
    return `<a class="tagchip" href="${linkTo(base + d)}?q=${encodeURIComponent(name)}">${escapeHtml(name)}</a>`;
  }).join('');
  const chipsHTML = chips
    ? `    <nav class="tagchips hero-chips" aria-label="${escapeHtml(t.popularSearchesLabel)}">`
      + `<span class="tagchips-label">${escapeHtml(t.popularSearchesLabel)}</span>${chips}</nav>`
    : '';
  const stats = `    <div class="hero-stats">
      <div class="hero-stat"><strong>${escapeHtml(t.statPlaces(totalPlaces))}</strong><span>${escapeHtml(t.statPlacesLabel)}</span></div>
      <div class="hero-stat-sep" aria-hidden="true"></div>
      <div class="hero-stat"><strong>${escapeHtml(t.statRegions(site.regions.length))}</strong><span>${escapeHtml(t.statRegionsLabel)}</span></div>
      <div class="hero-stat-sep" aria-hidden="true"></div>
      <div class="hero-stat"><strong>${escapeHtml(t.statLangs(LOCALES.length))}</strong><span>${escapeHtml(t.statLangsLabel)}</span></div>
    </div>`;
  return stats + '\n' + chipsHTML;
}

/** 글 하단 "이 근처 같이 가기 좋은 곳" 추천.
 *  같은 동네 → 같은 지역(다른 동네) 순으로 지리적 이웃을 먼저 모으고,
 *  3개가 안 되면 같은 분류(맛집/여행지)에서 채웁니다. 최대 4개.
 *  각 묶음 안에서는 반대 분류를 먼저 놓습니다 — 맛집 글엔 근처 여행지가,
 *  여행지 글엔 근처 맛집이 먼저 보이게. 그다음 최신순.
 *  지리적 이웃이 하나라도 있으면 geo:true → "이 근처" 제목을 씁니다. */
function nearbyPosts(p, all) {
  const m = p.meta;
  const rest = all.filter(x => x.slug !== p.slug);
  const mix = arr => {
    const a = arr.slice().sort((x, y) => String(y.meta.date).localeCompare(String(x.meta.date)));
    return [...a.filter(x => x.meta.cat !== m.cat), ...a.filter(x => x.meta.cat === m.cat)];
  };
  const sameArea = m.area
    ? mix(rest.filter(x => x.meta.region === m.region && x.meta.area === m.area))
    : [];
  const sameRegion = mix(rest.filter(x =>
    x.meta.region === m.region && (!m.area || x.meta.area !== m.area)));
  const geo = [];
  for (const x of [...sameArea, ...sameRegion]) if (!geo.includes(x)) geo.push(x);
  const list = geo.slice(0, 4);
  if (list.length < 3) {
    const seen = new Set(list.map(x => x.slug));
    for (const x of mix(rest.filter(x => x.meta.cat === m.cat))) {
      if (list.length >= 4) break;
      if (!seen.has(x.slug)) { list.push(x); seen.add(x.slug); }
    }
  }
  return { list, geo: geo.length > 0 };
}

/** 목록·지역·동네·장르·카테고리 페이지 상단의 소개 문단 블록.
 *  text: 줄바꿈으로 문단을 나눈 평문 (**굵게**·[글자](주소) 허용). 비어 있으면 블록 자체를 만들지 않습니다.
 *  이런 페이지가 "제목 + 카드 목록"만 있으면 검색엔진이 알맹이 없는 페이지로 봅니다. */
function pageIntroHTML(text, accentSlug) {
  const paras = String(text || '').split('\n').map(s => s.trim()).filter(Boolean);
  if (!paras.length) return '';
  const style = accentSlug ? ` style="--r:var(--region-${accentSlug})"` : '';
  return `  <div class="wrap page-intro"${style}>\n`
    + paras.map(p => `    <p>${inline(escapeHtml(p))}</p>`).join('\n')
    + '\n  </div>\n';
}

/** "내 주변" 위젯 — 버튼 + 상시 안내문 + 지도 모달을 한 덩어리로 만듭니다.
 *  홈·카테고리·지역·동네·장르 페이지에서 같은 마크업을 씁니다 (예전에는 홈 템플릿에만 인라인으로 있었습니다).
 *  filter.js 의 near IIFE 가 .near[data-target] → 그 id 의 .grid 를 찾아 동작합니다.
 *  gridId: 홈=latest-grid, 카테고리/장르/동네=list-grid, 지역=region-grid. */
function nearWidgetHTML(t, code, gridId) {
  const e = escapeHtml;
  return `  <div class="nearbar">
    <div class="near" data-target="${e(gridId)}"
         data-t-busy="${e(t.nearBusy)}" data-t-done="${e(t.nearDone)}" data-t-deny="${e(t.nearDeny)}"
         data-t-far="${e(t.nearFar)}" data-t-none="${e(t.nearNone)}"
         data-t-me="${e(t.nearMe)}" data-t-empty="${e(t.nearEmpty('{n}'))}" data-t-count="${e(t.nearCount('{n}'))}"
         data-hl="${e(code)}">
      <button class="near-btn" type="button" title="${e(t.nearTitle)}">
        <span class="near-btn-ico" aria-hidden="true">📍</span><span class="near-btn-tx">${e(t.nearTitle)}</span>
      </button>
      <span class="near-msg" aria-live="polite"></span>
    </div>
    <p class="near-hint">${e(t.nearHint)}</p>
  </div>
  <div class="nearmodal" hidden role="dialog" aria-modal="true" aria-label="${e(t.nearTitle)}">
    <div class="nm-panel">
      <div class="nm-head">
        <strong class="nm-title">📍 ${e(t.nearTitle)}</strong>
        <span class="nm-msg" aria-live="polite"></span>
        <button class="nm-close" type="button" aria-label="${e(t.nearClose)}">✕</button>
      </div>
      <div class="nm-radius" role="group">
        <button type="button" data-km="1">1km</button>
        <button type="button" data-km="3" class="on">3km</button>
        <button type="button" data-km="10">10km</button>
        <button type="button" data-km="0">${e(t.nearAll)}</button>
      </div>
      <div class="nm-mapwrap">
        <div class="nm-map"></div>
        <div class="nm-zoom">
          <button class="nm-in" type="button" aria-label="${e(t.nearZoomIn)}">+</button>
          <button class="nm-out" type="button" aria-label="${e(t.nearZoomOut)}">−</button>
        </div>
      </div>
      <ul class="nm-list"></ul>
    </div>
  </div>
`;
}

/* 동네 페이지 소개 문장 — 데이터(글 수·분류·장르)로 조립해 페이지마다 다르게 나옵니다.
   손으로 쓴 것처럼 읽히도록 언어별로 문장을 따로 뒀습니다. */
const AREA_INTRO = {
  ko: {
    lead: (r, a, n, f, tv) =>
      (f && tv) ? `${r} ${a}에서 직접 다녀와 적은 곳이 모두 ${n}곳 있습니다. 먹을 곳과 볼 곳이 섞여 있습니다.`
      : tv      ? `${r} ${a}에서 직접 다녀와 적은 여행지가 ${n}곳 있습니다.`
      :           `${r} ${a}에서 직접 다녀와 적은 맛집이 ${n}곳 있습니다.`,
    food:   gs => `${gs.join(', ')} 쪽이 많습니다.`,
    travel:     `대체로 걸으면서 둘러보기 좋은 곳들입니다.`,
    closers: [
      `가격대와 주문 방법, 붐비는 시간대까지 가기 전에 알면 좋은 것 위주로 적었습니다.`,
      `관광객이 실제로 편한지, 어떻게 주문하는지를 함께 적었습니다.`,
      `아래 목록에서 각 글로 들어가면 지도와 동선을 확인할 수 있습니다.`,
    ],
  },
  en: {
    lead: (r, a, n, f, tv) =>
      (f && tv) ? `${n} places in ${a}, ${r}, that I visited in person — a mix of where to eat and what to see.`
      : tv      ? `${n} places to visit in ${a}, ${r}, that I went to in person.`
      :           `${n} restaurants in ${a}, ${r}, that I ate at in person.`,
    food:   gs => `Mostly ${gs.join(', ')}.`,
    travel:     `Most of them are spots you take in on foot.`,
    closers: [
      `I note the price range, how to order, and when it gets busy — the things worth knowing before you go.`,
      `Each write-up covers how tourist-friendly the place is and how ordering works.`,
      `Open any entry below for its map and how it fits into a route.`,
    ],
  },
  ja: {
    lead: (r, a, n, f, tv) =>
      (f && tv) ? `${r}・${a}で実際に足を運んで書いた場所が全部で${n}か所あります。食べる所と見る所が混ざっています。`
      : tv      ? `${r}・${a}で実際に足を運んで書いた観光スポットが${n}か所あります。`
      :           `${r}・${a}で実際に食べて書いた店が${n}軒あります。`,
    food:   gs => `${gs.join('・')}が多めです。`,
    travel:     `だいたいは歩いて回れる場所です。`,
    closers: [
      `価格帯・注文方法・混む時間帯まで、行く前に知っておくと楽なことを中心に書きました。`,
      `観光客にとって使いやすいか、どう注文するかも一緒に書いています。`,
      `下の一覧から各記事に入ると、地図と動線を確認できます。`,
    ],
  },
  zh: {
    lead: (r, a, n, f, tv) =>
      (f && tv) ? `在${r}${a}親自跑過、寫下來的地方共有${n}處，吃的和逛的都有。`
      : tv      ? `在${r}${a}親自去過、寫下來的景點有${n}處。`
      :           `在${r}${a}親自吃過、寫下來的餐廳有${n}家。`,
    food:   gs => `以${gs.join('、')}居多。`,
    travel:     `大多是可以邊走邊看的地方。`,
    closers: [
      `價位、點餐方式、什麼時候人多 —— 這些出發前知道會比較輕鬆的事，都寫進去了。`,
      `每一篇也都寫了對遊客友不友善、怎麼點餐。`,
      `從下面的清單點進各篇，可以看到地圖和動線。`,
    ],
  },
};

/** 동네 페이지 소개 문단(평문). renderPage 전에 pageIntroHTML 로 감쌉니다. */
function areaIntroText(rSlug, aSlug, code, inArea) {
  const areaObj = areasOf(rSlug).find(x => x.slug === aSlug);
  if (areaObj && areaObj.intro && areaObj.intro[code]) return areaObj.intro[code];
  const L = AREA_INTRO[code] || AREA_INTRO.en;
  const rName = regionName(rSlug, code);
  const aName = areaName(rSlug, aSlug, code);
  const food = inArea.filter(p => p.meta.cat === 'food');
  const travel = inArea.filter(p => p.meta.cat === 'travel');

  const gset = new Set();
  for (const p of food) { const g = genreOf(p.meta); if (g) gset.add(g.slug); }
  const gNames = GENRES.filter(g => gset.has(g.slug)).slice(0, 3).map(g => genreName(g, code));

  const parts = [L.lead(rName, aName, inArea.length, food.length, travel.length)];
  if (food.length && gNames.length) parts.push(L.food(gNames));
  else if (travel.length && !food.length) parts.push(L.travel);
  parts.push(L.closers[aSlug.length % L.closers.length]);
  return parts.join(' ');
}

const NAME_SEP = { ko: ' / ', ja: ' / ', zh: ' / ', en: ', ' };

/** 장르 페이지 소개 문단(평문). i18n 의 genreIntroTpl 에 글 수·지역을 채웁니다. */
function genreIntroText(g, code, inGenre) {
  const t = I18N[code];
  const tpl = t.genreIntroTpl || t.genreDescTpl || '';
  const regionNames = [...new Set(inGenre.map(p => p.meta.region))].map(rs => regionName(rs, code));
  return String(tpl)
    .replace('{name}', genreName(g, code))
    .replace('{count}', String(inGenre.length))
    .replace('{regions}', regionNames.join(NAME_SEP[code] || ', '));
}

/** 소개 문단의 첫 문장만 뽑아 <meta description> 로 씁니다.
 *  지역·동네·장르 목록 페이지의 meta 가 예전에는 {이름}만 바꾼 템플릿이라
 *  검색엔진에 거의 중복 페이지로 보였습니다. 손으로 쓴 소개의 첫 문장을 쓰면
 *  페이지마다 고유해집니다. 160자 정도에서 자릅니다. */
/** 소개 문단에서 meta description 로 쓸 앞부분(1~2문장)을 뽑습니다.
 *  ASCII .!? 는 뒤에 공백/끝이 와야 문장 끝 ("e.g." 방지),
 *  전각 。！？ 는 CJK 라 뒤 공백 없이 바로 문장 끝으로 봅니다.
 *  한 문장이 짧으면(영어처럼) 두 번째 문장까지, 165자에서 자릅니다. */
function firstSentence(text) {
  // 소개 문단은 마크다운(**굵게**)이라 meta description 에는 기호를 떼고 씁니다.
  const s = String(text || '').replace(/\*\*|__|`/g, '').trim();
  if (!s) return '';
  const END = /(?:[.!?](?=\s|$|["'”’)\]])|[。！？])/g;
  const ends = [];
  let m;
  while ((m = END.exec(s))) ends.push(m.index + m[0].length);
  if (!ends.length) ends.push(s.length);
  let k = 0, cut = ends[0];
  // 첫 문장이 너무 짧으면 다음 문장을 이어 붙입니다 (Oct 2026 — "Busan starts with soup." 23자 같은
  // 너무 짧은 meta description 을 막기 위해). 한·중·일 글자는 폭이 두 배라 기준을 낮게 잡고(45자),
  // 이어 붙여도 110자를 넘으면 붙이지 않습니다. 영어 등은 90자 미만이면 이어 붙이고, 165자를 넘기면
  // 155자 근처에서 말줄임으로 끝냅니다.
  const cjk = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(s.slice(0, 30));
  const MIN = cjk ? 45 : 90, JOIN_MAX = cjk ? 110 : 165;
  while (cut < MIN && k + 1 < ends.length) {
    if (ends[k + 1] <= JOIN_MAX) { k++; cut = ends[k]; continue; }
    if (!cjk && cut < 135) {
      let piece = s.slice(0, 155);
      if (/\s/.test(piece.slice(cut))) piece = piece.replace(/\s+\S*$/, '');
      return piece.trim() + '…';
    }
    if (cjk) {
      // 한·중·일: 다음 문장이 길면 110자 안의 마지막 쉼표(、，,；) 또는 띄어쓰기에서 끊고 말줄임
      const w = s.slice(cut, 110);
      const idx = Math.max(w.lastIndexOf('、'), w.lastIndexOf('，'), w.lastIndexOf(','), w.lastIndexOf('；'), w.lastIndexOf(' '));
      if (idx > 8) return s.slice(0, cut + idx).trim().replace(/[、，,；;]$/, '') + '…';
    }
    break;
  }
  let out = s.slice(0, cut).trim();
  if (out.length > 165) out = out.slice(0, 155).replace(/\s+\S*$/, '').trim() + '…';
  return out;
}

/** 홈페이지 구조화 데이터 — WebSite(+사이트 검색) 와 Organization.
 *  글에는 Restaurant/Article LD 가 있는데 홈에는 없어서, 브랜드가 하나의
 *  실체로 잡히지 않고 사이트링크 검색창도 뜨지 않았습니다. */
function homeJsonLd(code) {
  const url = `${SITE_URL}/${localeDir(code)}`;
  const l = LOCALES.find(x => x.code === code) || {};
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': `${url}#website`,
        url,
        name: siteName(code),
        description: I18N[code].siteDesc,
        inLanguage: l.htmlLang,
        publisher: { '@id': `${SITE_URL}/#org` },
        potentialAction: {
          '@type': 'SearchAction',
          target: { '@type': 'EntryPoint', urlTemplate: `${url}?q={search_term_string}` },
          'query-input': 'required name=search_term_string'
        }
      },
      {
        '@type': 'Organization',
        '@id': `${SITE_URL}/#org`,
        name: ORG_NAME,
        ...(ORG_ALT_NAME ? { alternateName: ORG_ALT_NAME } : {}),
        url: `${SITE_URL}/`,
        logo: { '@type': 'ImageObject', url: `${SITE_URL}/${site.ogImage}` },
        sameAs: [site.author && site.author.mapsProfile].filter(Boolean)
      }
    ]
  };
}

function bylineHTML(t) {
  const a = site.author || {};
  if (!a.mapsProfile) return '';
  const cred = String(t.authorCred || '')
    .replace('{level}', String(a.guideLevel || ''))
    .replace('{views}', Number(a.photoViewsFloor || 0).toLocaleString('en-US'));
  return `<p class="byline">${escapeHtml(t.authorBy)} `
    + `<a href="${escapeHtml(a.mapsProfile)}" rel="author noopener" target="_blank">`
    + `${escapeHtml(a.name)}</a>`
    + `<span class="byline-cred">${escapeHtml(cred)}</span></p>`;
}

/** JSON-LD 의 글쓴이. sameAs 로 구글 지도 기여 프로필을 가리켜서
 *  "이 글을 쓴 사람"이 검색엔진에서 하나의 실체로 잡히게 합니다. */
function authorLd(code) {
  const a = site.author || {};
  if (!a.mapsProfile) return { '@type': 'Person', name: siteName(code) };
  return { '@type': 'Person', name: a.name, url: a.mapsProfile, sameAs: [a.mapsProfile] };
}

/** 제목에서 앞부분(가게·장소 이름)만 뽑습니다.
 *  글 제목은 "철원막국수 — 비빔메밀면, 간이…" 처럼 "이름 — 설명" 형태라,
 *  빵부스러기 마지막 칸에는 설명을 떼고 이름만 보여줍니다.
 *  대시 뒤에는 항상 공백이 있고, 앞에는 없을 수도 있습니다
 *  (일부 일본어·중국어 제목은 "河東館）— 설명" 처럼 괄호에 붙습니다).
 *  구분자(— 또는 –)가 없으면 제목을 그대로 씁니다. */
function titleParts(title) {
  const s = String(title);
  const sep = s.match(/\s*[—–]\s+/);
  if (!sep || sep.index === 0) return { name: s.trim(), sub: '' };
  return { name: s.slice(0, sep.index).trim(), sub: s.slice(sep.index + sep[0].length).trim() };
}
const SEO_INTENT_WORD = { ko: '맛집', ja: 'グルメ', zh: '美食' };
/** 검색 결과 제목용 — 맛집 글 제목에 동네·지역이 하나도 없으면 가게 이름 뒤에 동네를 붙입니다.
 *  예: "Hakata Bunko — 20-Year-Old Ramen Shop…" → "Hakata Bunko, Hongdae, Seoul — 20-Year-Old…"
 *  (Oct 2026) 원래 제목에는 홍대·서울이 어디에도 없어서 "ramen Hongdae" 같은 검색어와 연결될 단서가
 *  제목에 없었습니다. 글을 고치지 않고 빌드에서 붙이므로 4개 언어에 똑같이 적용되고 새 글에도 자동
 *  적용됩니다. <title> 에만 쓰고 카드·본문 제목은 그대로입니다. 영어는 서울·부산·제주만 지역명을 더
 *  붙이고(나머지는 동네만), 한·중·일은 동네만 붙입니다. */
function seoPostTitle(m, code) {
  // 자동 조합이 어색한 글은 프론트매터 seoTitle: 로 <title> 을 직접 정합니다 (Dec 2026).
  // 예: 가게 이름이 '강남'인데 동네는 영등포라 "강남 영등포 맛집"이 되던 글.
  if (m.seoTitle) return String(m.seoTitle);
  const title = String(m.title || '');
  if (m.cat !== 'food') return title;
  const { name, sub } = titleParts(title);
  // 검색 의도 단어 (ko 맛집 · ja グルメ · zh 美食) — 가게 이름 뒤에 붙여 "○○ 맛집" 류 검색어와 맞춥니다.
  // 카페·디저트 글은 "맛집"이 어색해서 제외하고, 제목에 이미 있으면 다시 붙이지 않습니다. en 은 붙이지 않습니다
  // (영어 검색은 "restaurant" 보다 요리+동네 조합이 많고, 요리 이름은 제목 설명부에 이미 있습니다).
  const g = genreOf(m);
  const word = SEO_INTENT_WORD[code] || '';
  const intent = word && !title.includes(word) && !(g && g.slug === 'cafe-dessert') ? word : '';
  let loc = '';
  if (m.region && m.area) {
    const split = s => String(s || '').split(/\s*(?:&|·|・|、|\/)\s*|-/).filter(Boolean);
    const aParts = split(areaName(m.region, m.area, code));
    const rParts = split(regionName(m.region, code));
    const low = title.toLowerCase();
    const has = n => low.includes(n.toLowerCase());
    const areaIn = aParts.some(has), regionIn = rParts.some(has);
    if (code === 'en' && ['seoul', 'busan', 'jeju'].includes(m.region)) {
      // (Oct 2026, GSC) 영어 검색어는 "songjukjang seoul" 처럼 도시를 붙이는데, 제목에 동네만 있고
      // 도시(Seoul·Busan·Jeju)가 없는 글이 44편이었습니다. 도시가 없으면 동네가 있어도 도시를 붙입니다.
      loc = [areaIn ? '' : aParts[0], regionIn ? '' : rParts[0]].filter(Boolean).join(', ');
    } else if (!areaIn && !regionIn) {
      loc = aParts[0] || '';
    }
  }
  if (!loc && !intent) return title;
  const head = code === 'en'
    ? (loc ? `${name}, ${loc}` : name)
    : [name, loc, intent].filter(Boolean).join(' ');
  return sub ? `${head} — ${sub}` : head;
}
/** 글 <title> 끝에 " | 사이트명" 을 붙이되, 전체가 TITLE_MAX 자를 넘으면 붙이지 않습니다.
 *  (Oct 2026, Bing 사이트 분석: "제목이 너무 김" 164개 — 기준이 약 70자. 검색 결과에서는 어차피 뒤가 잘려
 *  사이트명이 보이지 않는 경우가 대부분이라, 긴 제목은 글 이름과 핵심 단어를 앞쪽에 남기는 쪽이 낫습니다.
 *  사이트 이름은 og:site_name 과 구조화 데이터에 그대로 있습니다.) */
const TITLE_MAX = 70;
function titleWithSiteName(title, code) {
  const withSite = `${title} | ${siteName(code)}`;
  return withSite.length <= TITLE_MAX ? withSite : String(title);
}
function shortTitle(title) {
  return titleParts(title).name || String(title);
}
/** 제목을 화면용 두 조각 HTML 로 — 이름(대시 앞)은 크게, 설명(대시 뒤)은 작게.
    <title>·OG 등 메타에는 쓰지 않습니다. 거기서는 원래 제목 문자열을 그대로 씁니다. */
function titleHTML(title) {
  const { name, sub } = titleParts(title);
  return sub
    ? `<span class="t-name">${escapeHtml(name)}</span><span class="t-sub">${escapeHtml(sub)}</span>`
    : `<span class="t-name">${escapeHtml(name)}</span>`;
}

/** 이 글이 소개하는 실제 장소 (구조화 데이터).
 *  food → Restaurant, 여행지(travel) → TouristAttraction. 둘 다 schema.org Place 하위입니다.
 *  프론트매터에 이미 있는 값(주소·좌표·지도·사진·전화)만 씁니다.
 *  영업시간·가격처럼 "잦은 변동으로 확인 필요"가 붙는 값과 별점(aggregateRating)은 넣지 않습니다 —
 *  확인되지 않은 것을 사실처럼 구조화하지 않는다는 사이트 원칙과 같고,
 *  검증 불가한 자체 별점은 구글 정책 위반 위험이 있습니다. */
function placeLd(m, pageUrl, code) {
  const node = {
    '@type': m.cat === 'food' ? 'Restaurant' : 'TouristAttraction',
    '@id':   pageUrl + '#place',
    name:    m.title,
    url:     pageUrl
  };
  if (m.excerpt) node.description = m.excerpt;
  if (m.thumb)   node.image = `${SITE_URL}/${m.thumb}${imgVer(m.thumb)}`;

  // 프론트매터에서 확실한 것만: 요리 장르, 예약 필수 여부.
  if (m.cat === 'food' && code) {
    const g = genreOf(m);
    if (g) node.servesCuisine = genreName(g, code);
  }
  if (Array.isArray(m.tagKeys) && m.tagKeys.some(x => String(x).trim() === '예약필수')) {
    node.acceptsReservations = true;
  }

  if (m.addr) {
    node.address = { '@type': 'PostalAddress', streetAddress: m.addr, addressCountry: 'KR' };
  }
  const lat = parseFloat(m.lat), lng = parseFloat(m.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    node.geo = { '@type': 'GeoCoordinates', latitude: lat, longitude: lng };
  }
  if (m.map) node.hasMap = m.map;

  // 전화번호는 info 표 안에 자유 텍스트로만 있습니다 (언어별 라벨은 달라도 숫자는 같음).
  const tel = (Array.isArray(m.info) ? m.info.join(' ') : '').match(/0\d{1,2}[-\s]?\d{3,4}[-\s]?\d{4}/);
  if (tel) node.telephone = tel[0].replace(/\s+/g, '');

  return node;
}

/** 검색결과에 "사이트 › 맛집 › 서울 › 명동 › 글" 경로를 보여주는 빵부스러기.
 *  맛집 글은 두 번째 단계가 'Food' 대신 음식 장르. 동네(area)가 있으면 지역 다음에 한 단계. */
function breadcrumbLd(m, code, pageUrl) {
  const d = localeDir(code), t = I18N[code];
  const g = genreOf(m);
  const second = g
    ? { name: genreName(g, code),       item: `${SITE_URL}/${d}food/${g.slug}` }
    : { name: t.category[m.cat] || m.cat, item: `${SITE_URL}/${d}${m.cat}` };
  const an = m.area ? areaName(m.region, m.area, code) : '';
  const crumbs = [
    { name: siteName(code),            item: `${SITE_URL}/${d}` },
    second,
    { name: regionName(m.region, code), item: `${SITE_URL}/${d}region/${m.region}` }
  ];
  if (an) crumbs.push({ name: an, item: `${SITE_URL}/${d}${m.region}/${m.area}` });
  crumbs.push({ name: shortTitle(m.title), item: pageUrl });
  return {
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map((c, i) => ({
      '@type': 'ListItem', position: i + 1, name: c.name, item: c.item
    }))
  };
}

/** 음식 장르 페이지의 구조화 데이터 — CollectionPage + 글 목록(ItemList) + 빵부스러기. */
function genrePageLd(g, code, list, out) {
  const d = localeDir(code);
  const url = `${SITE_URL}/${cleanUrl(out)}`;
  const gname = genreName(g, code);
  const loc = site.locales.find(l => l.code === code) || {};
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': url, url: url,
        name: String(I18N[code].genreTitleTpl).replace('{name}', gname),
        inLanguage: loc.htmlLang,
        isPartOf: { '@type': 'WebSite', name: siteName(code), url: `${SITE_URL}/${d}` },
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: list.length,
          itemListElement: list.map((p, i) => ({
            '@type': 'ListItem', position: i + 1,
            url: `${SITE_URL}/${cleanUrl(d + 'posts/' + p.slug + '.html')}`,
            name: shortTitle(p.meta.title)
          }))
        }
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { name: siteName(code),                     item: `${SITE_URL}/${d}` },
          { name: I18N[code].category.food || 'Food', item: `${SITE_URL}/${d}food` },
          { name: gname,                              item: url }
        ].map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: c.item }))
      }
    ]
  };
}

/** 눈에 보이는 빵부스러기 — 글 상단의 "사이트 › 맛집 › 서울 › 명동" 경로.
 *  단계는 breadcrumbLd(JSON-LD) 와 같습니다. 마지막(현재 글)은 링크 없이 텍스트. */
function breadcrumbHTML(m, base, code, t) {
  const d = localeDir(code);
  const sep = '<span class="crumb-sep" aria-hidden="true">›</span>';
  const g = genreOf(m);
  const second = g
    ? `<a href="${base}${d}food/${g.slug}">${escapeHtml(genreName(g, code))}</a>`
    : `<a href="${base}${d}${escapeHtml(m.cat)}">${escapeHtml(t.category[m.cat] || m.cat)}</a>`;
  const links = [
    `<a href="${linkTo(base + d)}">${escapeHtml(siteName(code))}</a>`,
    second,
    `<a href="${base}${d}region/${escapeHtml(m.region)}">${escapeHtml(regionName(m.region, code))}</a>`
  ];
  const an = m.area ? areaName(m.region, m.area, code) : '';
  if (an) links.push(`<a href="${base}${d}${escapeHtml(m.region)}/${escapeHtml(m.area)}">${escapeHtml(an)}</a>`);
  return `<nav class="crumbs" aria-label="${escapeHtml(t.crumbLabel || 'Breadcrumb')}">`
    + links.join(sep) + sep
    + `<span class="crumb-current" aria-current="page">${escapeHtml(shortTitle(m.title))}</span></nav>`;
}

/** 음식 장르 칩 줄 — /food 와 각 장르 페이지 상단에 놓아 서로를 잇습니다
 *  (사람에게는 탐색 경로, 검색엔진에는 크롤 경로).
 *  countsByGenre 에 글이 있는 장르만 보여줍니다. currentSlug 는 눌린 상태로. */
function genreNavHTML(code, base, countsByGenre, currentSlug) {
  const d = localeDir(code);
  const live = GENRES.filter(g => (countsByGenre[g.slug] || 0) > 0);
  if (live.length < 2) return '';
  const items = live.map(g => {
    const name = escapeHtml(genreName(g, code));
    return g.slug === currentSlug
      ? `<span class="chip active" aria-current="page">${name}</span>`
      : `<a class="chip" href="${base}${d}food/${g.slug}">${name}</a>`;
  }).join('');
  return `      <nav class="genre-nav" aria-label="${escapeHtml(I18N[code].nav.food)}">${items}</nav>`;
}

/** tips.md 를 섹션별로 쪼갭니다. "## 제목 {#슬러그}" 를 경계로,
 *  첫 ## 앞은 intro. 반환: { intro, sections:[{slug,title,body}] } */
function splitTipsSections(body) {
  const lines = String(body).replace(/\r\n/g, '\n').split('\n');
  const intro = [];
  const sections = [];
  let cur = null;
  for (const line of lines) {
    const h = line.match(/^##\s+(.*?)\s*\{#([A-Za-z0-9_-]+)\}\s*$/);
    if (h) {
      if (cur) sections.push(cur);
      cur = { slug: h[2], title: h[1].trim(), body: [] };
    } else if (cur) {
      cur.body.push(line);
    } else {
      intro.push(line);
    }
  }
  if (cur) sections.push(cur);
  return {
    intro: intro.join('\n').trim(),
    sections: sections.map(s => ({ slug: s.slug, title: s.title, body: s.body.join('\n').trim() }))
  };
}

/** 섹션 제목에서 앞 번호("1. ")를 뗍니다 — 개별 페이지에서는 목록 번호가 의미 없습니다. */
const tipsSectionTitle = raw => String(raw).replace(/^\d+\.\s*/, '').trim();

/** 마크다운을 대충 걷어낸 한 줄 — 개별 팁 페이지의 meta description 용. */
function plainSummary(md, max) {
  const line = String(md).split('\n').map(s => s.trim())
    .find(s => s && !/^[#>|]/.test(s) && !/^[-*]\s/.test(s) && !/^\d+\.\s/.test(s));
  if (!line) return '';
  const txt = line.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*_`]/g, '').trim();
  return txt.length > max ? txt.slice(0, max - 1).trim() + '…' : txt;
}

/** 여행 팁으로 보내는 한 줄 넛지 — 글·장르 페이지에서 씁니다.
 *  식당을 보다 "가야겠다" 싶은 순간에 도착 첫날 실용 정보로 연결합니다. */
function tipsNudgeHTML(base, code, t) {
  const d = localeDir(code);
  return `    <a class="tips-nudge" href="${base}${d}tips">`
    + `<span class="tips-nudge-ico" aria-hidden="true">🧭</span>`
    + `<span class="tips-nudge-text">${escapeHtml(t.tipsNudge)}</span>`
    + `<span class="tips-nudge-go" aria-hidden="true">→</span></a>`;
}

/** 홈의 "무엇을 먹지?" 블록 — 음식 장르로 바로 들어가는 카드.
 *  글이 있는 장르만, config 순서(우선순위)대로. noindex 장르도 사람은 눌러서 볼 수
 *  있어야 하니 색인 여부와 상관없이 전부 넣습니다. 장르가 3개 미만이면 아예 안 그립니다. */
function homeGenresHTML(base, code, countsByGenre, t) {
  const d = localeDir(code);
  // 홈에서는 글이 2개 이상인 장르만 (한 곳짜리는 빈약해 보입니다). 글 많은 순.
  // 전체 목록은 /food 상단의 장르 칩 줄에 있습니다.
  const live = GENRES
    // Dec 2026: 색인되는 장르(GENRE_PAGE_MIN 이상)만 — 글 2개짜리 noindex 장르로 홈에서 링크하지 않습니다.
    .filter(g => (countsByGenre[g.slug] || 0) >= Math.max(2, GENRE_PAGE_MIN))
    .sort((a, b) => (countsByGenre[b.slug] || 0) - (countsByGenre[a.slug] || 0));
  if (live.length < 3) return '';
  const chips = live.map(g => {
    const n = countsByGenre[g.slug] || 0;
    return `        <a class="genre-chip" href="${base}${d}food/${g.slug}">` +
      `<span class="genre-chip-emoji" aria-hidden="true">${g.emoji || '🍽'}</span>` +
      `${escapeHtml(genreName(g, code))}<b>${n}</b></a>`;
  }).join('\n');
  return `    <section class="section">
      <div class="section-head">
        <h2>${escapeHtml(t.genreHomeTitle)}</h2>
        <span class="more">${escapeHtml(t.genreHomeHint)}</span>
      </div>
      <div class="genre-chips">
${chips}
      </div>
    </section>`;
}

/** 카테고리 · 지역 · 동네 배지.
 *  전에는 "맛집 · 서울" 처럼 점으로 이었는데, 각각 눌러야 할 정보라 배지로 나눴습니다.
 *  지역만 지역색을 채우고 나머지는 테두리만 둡니다 (색을 더 쓰면 시끄러워집니다).
 *  linked=false 는 카드 안에서 씁니다 — 카드 전체가 링크라 그 안에 링크를 겹칠 수 없습니다. */
function badgesHTML(m, base, code, t, linked) {
  const d   = localeDir(code);
  const rs  = escapeHtml(m.region);
  const rn  = escapeHtml(regionName(m.region, code));
  const an  = escapeHtml(areaName(m.region, m.area, code));
  const rows = [];

  // 첫 배지: 맛집 글은 'Food' 대신 음식 장르(Korean BBQ 등). 장르가 없으면 카테고리.
  const g = genreOf(m);
  if (g) {
    const gn = escapeHtml(genreName(g, code));
    rows.push(linked
      ? `<a class="badge badge-genre" href="${base}${d}food/${g.slug}">${gn}</a>`
      : `<span class="badge badge-genre">${gn}</span>`);
  } else {
    const cat = escapeHtml(t.category[m.cat] || m.cat);
    rows.push(linked
      ? `<a class="badge" href="${base}${d}${escapeHtml(m.cat)}">${cat}</a>`
      : `<span class="badge">${cat}</span>`);
  }
  rows.push(linked
    ? `<a class="badge badge-region" href="${base}${d}region/${rs}" style="--r:var(--region-${rs})">${rn}</a>`
    : `<span class="badge badge-region" style="--r:var(--region-${rs})">${rn}</span>`);
  if (an) rows.push(linked
    ? `<a class="badge" href="${base}${d}${escapeHtml(m.region)}/${escapeHtml(m.area)}">${an}</a>`
    : `<span class="badge">${an}</span>`);
  return `<div class="badges">${rows.join('')}</div>`;
}

/** 카드용 매운맛 칩 — 고추만, 글자 없이. 상세의 spicyHTML 과 같은 기준입니다.
    0(안 매움)과 값 없음은 카드에서 생략합니다 — 칸이 좁고, 칩이 없으면 "매운 집 아님"으로 읽힙니다. */
function cardSpicyHTML(m, t) {
  if (m.cat !== 'food') return '';
  const n = Number(m.spicy);
  if (!Number.isInteger(n) || n < 1 || n > 5) return '';
  const name = (t.spicyNames || [])[n] || '';
  const aria = typeof t.spicyAria === 'function' ? t.spicyAria(n, name) : `${t.spicyLabel} ${n}/5`;
  // 카드에서는 켜진 고추만 (5칸 고정 격자는 상세 페이지 위젯에만 씁니다).
  return `<span class="card-spicy spicy-${n}" role="img" aria-label="${escapeHtml(aria)}">${'🌶'.repeat(n)}</span>`;
}

/** 소문난 곳 / 끌리는 곳 토글 — 카드의 data-pick 를 filter.js 가 걸러냅니다.
    별도 URL 을 만들지 않고 홈·카테고리 목록에서 보였다 숨겼다만 합니다. */
function pickToggleHTML(target, t) {
  const items = [['all', t.pickAll], ['famous', t.pickFamous], ['draw', t.pickDraw]];
  return `      <div class="picks" data-target="${escapeHtml(target)}" role="group" aria-label="${escapeHtml(t.pickAll)}">\n`
    + items.map(([k, label], i) =>
        `        <button class="pick${i === 0 ? ' on' : ''}" type="button" data-pick="${k}">${escapeHtml(label || k)}</button>`).join('\n')
    + `\n      </div>`;
}

function cardHTML(post, base, code, t) {
  const m = post.meta;
  const d = localeDir(code);
  // 카드에는 작은 사진(sm)을 씁니다. 없으면 원본으로 물러납니다.
  // width/height 를 적어두면 사진이 오기 전에도 칸이 잡혀 화면이 덜 흔들립니다.
  const portraitImg = cardPortrait(m.thumb);
  const cardImg = portraitImg ? portraitImg.path : (cardThumbPath(m.thumb) || m.thumb);
  const cardDim = portraitImg ? ` width="${portraitImg.w}" height="${portraitImg.h}"` : ' width="700" height="467"';
  const thumbBox = '';
  const thumb = m.thumb
    ? `<img src="${base}${cardImg}${imgVer(cardImg)}" alt="${escapeHtml(m.title)}" loading="lazy" decoding="async"${cardDim}${portraitImg ? focusStyle(m.thumb) : ''}>`
    : `<span class="emoji">${m.emoji || '📍'}</span>`;
  const rname = regionName(m.region, code);
  const aname = areaName(m.region, m.area, code);
  // 주소도 검색 대상입니다. 관광객은 "남대문", "와우산로" 처럼 주소로 찾는 일이 많습니다.
  // 칩은 /?q=<그 언어 이름> 으로 보냅니다. 그 이름이 검색에 걸려야 결과가 나옵니다.
  const chipNames = chipsOf(m).map(e => tagName(e, code)).join(' ');
  /* 검색용 데이터는 필드를 나눠 둡니다. 한 덩어리로 붙이면 본문의 "처음이라면"·"한식이 안 맞으면"
     같은 표현이 "라면"·"한식" 검색에 substring 으로 잡힙니다.
     이름·태그·장소는 filter.js 에서 부분일치(가중치 큼), 본문(s-text)은 토큰 완전일치로만 씁니다. */
  const g = m.cat === 'food' ? genreOf(m) : null;
  const gExtra = g
    ? [genreSearchLabel(g, code),
       KR_CUISINE_GENRES.indexOf(g.slug) !== -1 ? '한식 korean food' : '',
       GENRE_SEARCH_SYN[g.slug] || ''].join(' ')
    : '';
  const sName  = String(m.title || '').toLowerCase();
  const sTag   = [(m.tags || []).join(' '), chipNames, gExtra, t.category[m.cat] || m.cat].join(' ').toLowerCase();
  const sPlace = [rname, aname, m.addr].filter(Boolean).join(' ').toLowerCase();
  const sText  = String(m.excerpt || '').toLowerCase();

  /* 카드 머리줄 — "무슨 음식인지 / 어디인지" 를 제목 위에서 바로 읽게 합니다.
     맛집은 음식 장르(없으면 이모지+카테고리), 여행지는 이모지+카테고리.
     지역·동네는 지역색(--r)이 아니라 흐린 글씨로, 장르만 지역색을 띱니다. */
  const kIcon  = g ? (g.emoji || '') : (m.emoji || '📍');
  const kLabel = g ? genreName(g, code) : (t.category[m.cat] || m.cat);
  // 지역(1뎁스)은 배지로, 동네(2뎁스)는 그 옆에 흐린 글씨로 — 동네가 지역 아래
  // 단계라는 게 한눈에 보이게 합니다(둘을 그냥 같은 톤으로 이으면 같은 급으로 보입니다).
  const kPlace = (rname ? `<span class="card-region">${escapeHtml(rname)}</span>` : '') +
    (aname ? `<span class="card-area">${escapeHtml(aname)}</span>` : '');
  const kicker = `<div class="card-kicker">` +
    `<span class="card-genre">${escapeHtml((kIcon + ' ' + kLabel).trim())}</span>` +
    kPlace +
    `</div>`;
  // 제목에 "이름 — 설명" 형태의 설명이 없을 때만 발췌문 한 줄을 대신 보여줍니다.
  const fallbackSub = !titleParts(m.title).sub && m.excerpt
    ? `\n              <p class="card-excerpt">${escapeHtml(m.excerpt)}</p>` : '';

  const flags = cardFlags(m).join(' ');
  return `        <article class="card" data-slug="${post.slug}" data-flags="${flags}" data-cat="${escapeHtml(m.cat)}" data-genre="${g ? escapeHtml(g.slug) : ''}" data-region="${escapeHtml(m.region)}" data-area="${escapeHtml(m.area || '')}" data-pick="${String(m.famous) === 'true' ? 'famous' : 'draw'}" data-lat="${escapeHtml(m.lat || '')}" data-lng="${escapeHtml(m.lng || '')}" data-addr="${escapeHtml(m.addr || '')}" data-closed="${escapeHtml(m.closed || '')}" data-s-name="${escapeHtml(sName)}" data-s-tag="${escapeHtml(sTag)}" data-s-place="${escapeHtml(sPlace)}" data-s-text="${escapeHtml(sText)}" style="--r:var(--region-${escapeHtml(m.region)})">
          <a href="${base}${d}posts/${post.slug}">
            <div class="card-thumb${m.thumb ? ' has-photo' : ''}${thumbBox}">${thumb}</div>
            <div class="card-body">
              ${kicker}
              <h3>${titleHTML(m.title)}</h3>${fallbackSub}
              <div class="card-meta"><span class="card-closed" hidden>${escapeHtml(t.closedCardBadge || '')}</span>${cardSpicyHTML(m, t)}<time class="card-date">${String(m.date).replace(/-/g, '.')}</time></div>
            </div>
          </a>
          ${saveBtnHTML(post.slug, t, false)}
        </article>`;
}

/** 글 상단 정보표.
 *  info: 항목은 "라벨|값" 형태이고, 값 안에 [글자](주소) 링크도 쓸 수 있습니다.
 *  프론트매터에 map: 이 있으면 지도 바로가기 줄이 맨 아래에 자동으로 붙습니다.
 *  (관광객은 주소를 읽기보다 눌러서 지도를 여는 쪽이 훨씬 편합니다) */
/** "가까운 역" 셀 — 노선 번호를 공식 색 동그라미로, 이름 노선(신분당 등)은 알약으로.
    raw: "2,6 합정 5" → ②⑥ 합정역 · 도보 5분.  값이 비었거나 형식이 아니면 '' 입니다.
    다국어(en/ja/zh) 페이지에선 역명을 "현지어 (한글역명)" 으로 보여줍니다 (구글맵 검색용 + 택시용). */
function subwayCellHTML(raw, t, code, noWalk) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const seg = s.split(/\s+/);
  const ids = String(seg[0] || '').split(/[,·]/).map(x => x.trim()).filter(Boolean);
  const station = seg[1] || '';
  const walk = seg[2] || '';
  if (!ids.length || !station) return '';
  const badges = ids.map(id => {
    const named = !/^\d+$/.test(id);
    const cls = ['subway-line'];
    if (named) cls.push('is-named');
    if (SUBWAY_PALE.has(id)) cls.push('is-pale');
    return `<span class="${cls.join(' ')}" style="--sl:${SEOUL_LINES[id] || '#6b7280'}"` +
      ` aria-label="${escapeHtml(named ? id + '선' : id + '호선')}">${escapeHtml(id)}</span>`;
  }).join('');
  const bare = station.replace(/[역駅站]$/, '');
  const krStn = bare + '역';
  const loc = code && code !== 'ko' && STATION_NAMES[bare] ? STATION_NAMES[bare][code] : '';
  let stnHTML;
  if (loc) {
    const word = code === 'ja' ? '駅' : code === 'zh' ? '站' : ' Station';
    const p = code === 'en' ? [' (', ')'] : ['（', '）'];
    stnHTML = `${escapeHtml(loc + word)}<span class="subway-kr">${escapeHtml(p[0] + krStn + p[1])}</span>`;
  } else {
    stnHTML = escapeHtml(krStn);
  }
  const walkTxt = !noWalk && walk && /^\d+$/.test(walk)
    ? `<span class="subway-walk">${escapeHtml(t.subwayWalk(walk))}</span>` : '';
  return `<span class="subway">${badges}<span class="subway-station">${stnHTML}</span>${walkTxt}</span>`;
}

function infoTableHTML(info, mapUrl, t, bare, subwayCell, subwayCellNoWalk) {
  const rows = [];
  /* Dec 2026 (애드센스 점검 3단계): info 에 '가까운 역' 줄이 따로 있으면 표에 가까운 역이 두 번
     나오고 도보 시간이 서로 달라 보였습니다. 한 줄로 합칩니다 — 노선 배지 + 글쓴이가 적은 설명
     (출구·다른 역 등)을 쓰고, 자동 도보 시간은 뺍니다(설명 쪽 숫자가 직접 적은 값이라서). */
  const subLabel = String(t.subwayLabel || '').trim().toLowerCase();
  const dupIdx = (subwayCell && Array.isArray(info))
    ? info.findIndex(r => String(r).split('|')[0].trim().toLowerCase() === subLabel) : -1;

  // "(확인 필요)" 표시를 눈에 띄는 칩으로 바꿉니다.
  // 확실하지 않은 값은 아는 것처럼 적지 않는다는 원칙을 화면에서도 보이게 합니다.
  const markUnverified = html => {
    if (!t.needsCheck) return html;
    const label = escapeHtml(t.needsCheck);
    return html.split(`(${label})`).join(`<span class="unverified">${label}</span>`);
  };

  // 가까운 역 — 방문 동선의 첫 정보라 맨 위에 둡니다.
  if (subwayCell && dupIdx >= 0) {
    const r0 = String(info[dupIdx]);
    const note = inline(escapeHtml(r0.slice(r0.indexOf('|') + 1).trim()));
    rows.push(`<tr><th>${escapeHtml(t.subwayLabel)}</th><td>${subwayCellNoWalk || subwayCell}<span class="subway-note">${note}</span></td></tr>`);
  } else if (subwayCell) rows.push(`<tr><th>${escapeHtml(t.subwayLabel)}</th><td>${subwayCell}</td></tr>`);

  // bare(헤더 카드) 모드에선 매운맛 위젯이 따로 붙으므로 info 의 '매운맛' 줄은 건너뜁니다 (중복 방지).
  const spiceLabel = String(t.spicyLabel || '').trim().toLowerCase();
  if (Array.isArray(info)) {
    for (const [ri, row] of info.entries()) {
      if (ri === dupIdx) continue;
      const i = String(row).indexOf('|');
      if (i < 0) continue;
      const rawTh = row.slice(0, i).trim();
      if (bare && spiceLabel && rawTh.toLowerCase() === spiceLabel) continue;
      const th = inline(escapeHtml(rawTh));
      const td = markUnverified(inline(escapeHtml(row.slice(i + 1).trim())));
      rows.push(`<tr><th>${th}</th><td>${td}</td></tr>`);
    }
  }

  // bare 모드에선 지도 링크가 상단 pill 로 이미 나가므로 표에서는 뺍니다.
  if (mapUrl && !bare) {
    rows.push(`<tr><th>${escapeHtml(t.mapLabel)}</th><td><a class="map-link" href="${escapeHtml(mapUrl)}" target="_blank" rel="noopener">${escapeHtml(t.openMap)} ↗</a></td></tr>`);
  }

  if (!rows.length) return '';
  // bare: 헤더의 "한눈에 보기" 카드 안에 그대로 들어갑니다 (라벨·구분선·스크롤 래퍼 없이 표만).
  if (bare) return `<table class="info-table"><tbody>${rows.join('')}</tbody></table>`;
  // (레거시) 표를 카드로 감싸고 위에 작은 라벨을 붙여 "훑어보는 정보"로 읽히게 합니다.
  const label = t.infoLabel ? `<span class="info-label">${escapeHtml(t.infoLabel)}</span>` : '';
  const divider = t.storyLabel ? `<p class="post-divider">${escapeHtml(t.storyLabel)}</p>` : '';
  return `${label}<div class="table-scroll info-card"><table class="info-table"><tbody>${rows.join('')}</tbody></table></div>${divider}`;
}

/** 상단 eyebrow — 지역 · 장르(없으면 카테고리) · 대표 태그 한 줄. 배지 줄을 대신합니다.
    breadcrumb 이 경로라면 이건 분류 라벨입니다. 셋 다 눌러서 그 목록으로 갑니다. */
function eyebrowHTML(m, base, code, t) {
  const d = localeDir(code);
  const parts = [
    `<a href="${base}${d}region/${escapeHtml(m.region)}">${escapeHtml(regionName(m.region, code))}</a>`
  ];
  const g = genreOf(m);
  parts.push(g
    ? `<a href="${base}${d}food/${g.slug}">${escapeHtml(genreName(g, code))}</a>`
    : `<a href="${base}${d}${escapeHtml(m.cat)}">${escapeHtml(t.category[m.cat] || m.cat)}</a>`);
  const chip = chipsOf(m)[0];
  if (chip) {
    const nm = tagName(chip, code);
    parts.push(`<a href="${linkTo(base + d)}?q=${encodeURIComponent(nm)}">${escapeHtml(nm)}</a>`);
  }
  return `          <p class="post-eyebrow">${parts.join('')}</p>`;
}

/** 제목 아래 메타 pill 줄 — 발행일 + (있으면) 지도 링크. */
function pillsHTML(m, t) {
  return `          <p class="post-date"><time datetime="${escapeHtml(String(m.date))}">${String(m.date).replace(/-/g, '.')}</time></p>`;
}

/** 오른쪽 열 — 위치(주소·지도 버튼) + 이 주변 다른 곳(좌표가 있으면 가까운 순 3곳).
    좌표가 없는 글은 같은 동네·지역 글(nearbyPosts)에서 3곳. */
/** 위·경도 거리순으로 가까운 다른 글 (오른쪽 열은 앞 3개, 아래 "이 근처" 목록은 그다음 순위를 씁니다 — 같은 글이 두 번 나오지 않게) */
function nearestPosts(p, posts, m) {
  const lat = Number(m.lat), lng = Number(m.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return [];
  return posts
    .filter(x => x.slug !== p.slug && Number.isFinite(Number(x.meta.lat)) && Number.isFinite(Number(x.meta.lng)))
    .map(x => ({ x, dist: Math.hypot((Number(x.meta.lat) - lat) * 111, (Number(x.meta.lng) - lng) * 88) }))
    .sort((a, b) => a.dist - b.dist).map(o => o.x);
}
function postSideHTML(p, posts, m, base, code, t) {
  const d = localeDir(code);
  const parts = [];
  if (m.map || m.addr) {
    const addr = m.addr ? `<p class="side-addr">${escapeHtml(m.addr)}</p>` : '';
    const btn = m.map
      ? `<a class="btn btn-primary btn-block" href="${escapeHtml(m.map)}" target="_blank" rel="noopener">${escapeHtml(t.openMap)}</a>`
      : '';
    parts.push(`        <section class="side-card box">\n          <p class="side-title">${escapeHtml(t.mapLabel)}</p>\n          ${addr}${btn}\n        </section>`);
  }
  let near = nearestPosts(p, posts, m).slice(0, 3);
  if (near.length < 3) {
    for (const x of nearbyPosts(p, posts).list) { if (near.length >= 3) break; if (!near.includes(x)) near.push(x); }
  }
  if (near.length) {
    const rows = near.map(x => {
      const nm = shortTitle(x.meta.title);
      const sub = [areaName(x.meta.region, x.meta.area, code)].filter(Boolean).join(' / ');
      const thumbRel = cardThumbPath(x.meta.thumb) || x.meta.thumb;
      const img = thumbRel
        ? `<img src="${base}${escapeHtml(thumbRel)}${imgVer(thumbRel)}" alt="" width="64" height="64" loading="lazy" decoding="async">`
        : '';
      return `          <a class="side-item" href="${base}${d}posts/${escapeHtml(x.slug)}">${img ? `<span class="side-thumb">${img}</span>` : ''}` +
        `<span class="side-text"><b>${escapeHtml(nm)}</b>${sub ? `<span>${escapeHtml(sub)}</span>` : ''}</span></a>`;
    }).join('\n');
    parts.push(`        <section class="side-card box">\n          <p class="side-title">${escapeHtml(t.nearby || '')}</p>\n${rows}\n        </section>`);
  }
  return parts.join('\n');
}
/** 헤더 왼쪽 열의 대표 사진 — 짧은 리드/바이라인 아래 여백을 채워, 오른쪽
    "한눈에 보기" 카드와 세로 길이를 맞춥니다. LCP 요소라 eager 로 받습니다. */
function postHeroHTML(m, base) {
  if (!m.thumb) return '';
  const sz = jpegSize(String(m.thumb).replace(/^\//, ''));
  const dim = sz ? ` width="${sz.w}" height="${sz.h}"` : '';
  // 세로 사진(휴대폰으로 위에서 내려찍은 상차림 등)은 3:2 로 꽉 채우면 위아래를 반 넘게
  // 잘라 먹습니다 — 5:4 로 덜 자릅니다(세로 사진 기준 보이는 비율 60→75%).
  // 가로 사진은 그대로 3:2. 회전은 안 합니다 — 각도 있게 찍은 사진(테이블이 비스듬히 보이는 구도)은
  // 90도 돌리면 기울어 보여서, 사진마다 손으로 확인하지 않는 한 안전하지 않습니다.
  // 칸을 사진으로 가득 채웁니다(양옆 흐린 띠 없음). 세로 사진은 칸을 더 높게(is-tall) 잡아 덜 자르고,
  // 어느 높이를 보여 줄지는 content/img-focus.json 이 정합니다.
  const cls = sz && sz.w / sz.h < 1.0 ? ' is-tall' : '';
  return `    <figure class="post-hero${cls}"><img src="${base}${escapeHtml(m.thumb)}${imgVer(m.thumb)}"` +
    ` alt="${escapeHtml(m.title)}"${dim}${focusStyle(m.thumb)} fetchpriority="high" decoding="async"></figure>`;
}

/** 리액션 — 언어와 무관하게 글 슬러그 단위로 집계됩니다 */
/** 저장(즐겨찾기) 버튼.
 *  방문자 기기(localStorage)에만 저장되므로 서버도 로그인도 필요하지 않습니다.
 *  big=true 는 글 상세용(글자까지 표시), false 는 카드용(별만 표시). */
/** 저장 버튼.
 *  big=true (글 상세) 이고 base/code 가 넘어오면 아래에 안내 한 줄을 붙입니다 —
 *  "저장하면 동선을 짤 수 있습니다". 별을 눌러도 무엇에 쓰는지 모르면
 *  아무도 누르지 않습니다. */
function saveBtnHTML(slug, t, big, base, code) {
  const add = escapeHtml(t.saveAdd), done = escapeHtml(t.saveDone);
  const btn = `<button class="save-btn${big ? '' : ' save-sm'}" type="button" data-save="${escapeHtml(slug)}"`
       + ` data-add="${add}" data-done="${done}" aria-pressed="false" aria-label="${add}" title="${add}">`
       + `<span class="save-ico" aria-hidden="true">☆</span>`
       + (big ? `<span class="save-txt">${add}</span>` : '')
       + `</button>`;
  if (!big || base === undefined || !t.saveHint) return btn;
  const d = localeDir(code);
  return btn + `\n      <p class="save-hint"><a href="${base}${d}saved">${escapeHtml(t.saveHint)}</a></p>`;
}

/** 헤더의 "저장한 곳" 링크. 개수는 assets/saved.js 가 채웁니다. */
function savedLinkHTML(base, code, t) {
  const d = localeDir(code), label = escapeHtml(t.savedNav);
  return `<a class="saved-link" href="${base}${d}saved" data-tpl="${escapeHtml(t.savedCountTpl)}" aria-label="${label}" title="${label}">`
       + `<span class="saved-star" aria-hidden="true">★</span>`
       + `<span class="saved-text">${label}</span>`
       + `<span class="saved-n" hidden>0</span></a>`;
}

/** "저장한 곳" 줄이 쓰는 글 색인. 언어마다 하나씩 assets/saved-index-<언어>.json 으로 내보냅니다.
 *  [슬러그, 제목, 지역 슬러그, 지역 이름] 배열입니다.
 *  예전에는 이 목록을 모든 페이지의 HTML 에 숨겨서 넣었는데, 그러면 글 본문보다
 *  모든 페이지에 똑같은 제목 목록(글 100여 개)이 더 많아져서 검색엔진이 읽는
 *  페이지 내용의 대부분이 반복 텍스트가 됩니다. 그래서 방문자가 저장한 글이 있을 때만
 *  assets/saved.js 가 이 JSON 을 불러와 저장한 글만 그립니다. */
function savedIndexJSON(posts, code) {
  return JSON.stringify(posts.map(p => [p.slug, p.meta.title, p.meta.region, regionName(p.meta.region, code)]));
}

/** 페이지 최하단의 "저장한 곳" 줄의 틀. 목록은 비어 있고, saved.js 가 채웁니다
 *  (저장한 글이 하나도 없으면 구역 자체가 숨고 JSON 도 불러오지 않습니다). */
function savedStripHTML(posts, base, code, t) {
  const d = localeDir(code);
  const v = crypto.createHash('sha1').update(savedIndexJSON(posts, code)).digest('hex').slice(0, 8);

  return `  <section class="saved-strip" id="saved-strip" hidden aria-labelledby="saved-strip-h"
    data-src="${base}assets/saved-index-${code}.json?v=${v}" data-href="${base}${d}posts/"
    data-add="${escapeHtml(t.saveAdd)}" data-done="${escapeHtml(t.saveDone)}" data-remove="${escapeHtml(t.savedRemove)}">
    <div class="wrap">
      <div class="saved-strip-head">
        <h2 id="saved-strip-h"><span class="saved-strip-star" aria-hidden="true">★</span>${escapeHtml(t.savedTitle)} <span class="saved-strip-n"></span></h2>
        <a class="saved-strip-all" href="${base}${d}saved">${escapeHtml(t.savedSeeAll)} →</a>
      </div>
      <ul class="saved-strip-list"></ul>
    </div>
  </section>`;
}

function reactionsHTML(slug, t) {
  if (!site.supabase.url || !site.supabase.anonKey) return '';
  const buttons = site.reactions.map(r => {
    const label = (t.reactionLabels && t.reactionLabels[r.key]) || r.key;
    return `        <button class="reaction" type="button" data-key="${r.key}" aria-pressed="false" title="${escapeHtml(label)}">
          <span class="reaction-emoji">${r.emoji}</span>
          <span class="reaction-label">${escapeHtml(label)}</span>
          <span class="reaction-count" data-count="${r.key}">0</span>
        </button>`;
  }).join('\n');

  return `<section class="reactions" data-slug="${escapeHtml(slug)}"
      data-msg-error="${escapeHtml(t.reactionError)}" data-msg-load-error="${escapeHtml(t.reactionLoadError)}">
    <h2 class="reactions-title">${escapeHtml(t.reactionTitle)}</h2>
    <div class="reaction-list">
${buttons}
    </div>
    <p class="reactions-note">${escapeHtml(t.reactionNote)}</p>
  </section>`;
}

function adSlotHTML(name) {
  if (site.adsensePublisherId) {
    return `<div class="ad-slot live" data-ad="${name}">
      <!-- 광고 단위 코드 자리 (자동 광고를 쓰면 비워두어도 됩니다) -->
    </div>`;
  }
  if (site.showAdPlaceholders) return `<div class="ad-slot" data-ad="${name}">AD · ${name}</div>`;
  return '';
}

function adsenseHTML() {
  if (!site.adsensePublisherId) return '<!-- 애드센스 미설정 -->';
  // 스니펫 + 계정 메타 태그(보조 확인용). 둘 다 config 의 adsensePublisherId 로 만듭니다.
  return `<meta name="google-adsense-account" content="${site.adsensePublisherId}">\n`
    + `<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${site.adsensePublisherId}" crossorigin="anonymous"></script>`;
}

/** 지역색을 CSS 변수로 (style.css 는 이 변수만 참조합니다) */
function regionVarsCSS() {
  const light = site.regions.map(r => `  --region-${r.slug}:${r.color};`).join('\n');
  const dark  = site.regions.map(r => `  --region-${r.slug}:${r.colorDark};`).join('\n');
  return `<style>
:root{
${light}
}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){
${dark}
}}
:root[data-theme="dark"]{
${dark}
}
</style>`;
}

/* ==========================================================================
   7. 페이지 조립
   ========================================================================== */

const T = {
  base:   readTemplate('base.html'),
  home:   readTemplate('home.html'),
  region: readTemplate('region.html'),
  list:   readTemplate('list.html'),
  post:   readTemplate('post.html'),
  page:   readTemplate('page.html'),
  saved:  readTemplate('saved.html')
};

/* 최하단 "저장한 곳" 목록에 쓸, 지금 만들고 있는 언어의 글 목록.
   renderPage 호출부가 7군데라 매번 넘기지 않고 언어 루프에서 한 번 채웁니다. */
let CURRENT_POSTS = [];

/* 본문 글꼴 — Noto Sans (Google Fonts, 동적 서브셋 · font-display:swap).
   언어마다 필요한 글꼴만 받습니다(ko/en: KR, ja: JP, zh: TC). style.css 의 --kr 폴백 스택이
   받기 전/실패 시를 맡습니다. media=print 트릭으로 렌더링을 막지 않게 불러옵니다. */
function fontLinkHTML(code) {
  const fam = code === 'ja' ? 'Noto+Sans+JP' : code === 'zh' ? 'Noto+Sans+TC' : 'Noto+Sans+KR';
  const url = `https://fonts.googleapis.com/css2?family=${fam}:wght@400;500;700&display=swap`;
  return `<link rel="preconnect" href="https://fonts.googleapis.com">\n` +
    `<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n` +
    `<link rel="stylesheet" href="${url}" media="print" onload="this.media='all'">\n` +
    `<noscript><link rel="stylesheet" href="${url}"></noscript>`;
}

/* 헤더 검색창 — 제출하면 그 언어 홈의 ?q= 검색으로 갑니다(홈의 filter.js 가 읽습니다). */
function headerSearchHTML(code, lbase) {
  const ph = escapeHtml(I18N[code].searchPlaceholder);
  const go = escapeHtml(I18N[code].searchGo || '');
  return `<form class="hsearch" action="${linkTo(lbase)}" method="get" role="search">` +
    `<input type="search" name="q" placeholder="${ph}" aria-label="${ph}" autocomplete="off" enterkeyhint="search">` +
    `<button type="submit" aria-label="${go}" title="${go}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></svg></button>` +
    `</form>`;
}

function renderPage(o) {
  const base = baseOf(o.out);
  const loc  = site.locales.find(l => l.code === o.code);
  return fill(T.base, {
    lang:        loc.htmlLang,
    title:       escapeHtml(o.title),
    description: escapeHtml(o.description || I18N[o.code].siteDesc),
    // 홈은 .../index.html 이 아니라 .../ 로 통일 (canonical·hreflang·sitemap 모두 같은 형태여야 함)
    canonical:   `${SITE_URL}/${cleanUrl(o.out)}`,
    ogType:      o.ogType || 'website',
    ogLocale:    loc.htmlLang.replace('-', '_'),
    // 링크 공유 미리보기 이미지 (절대 주소여야 합니다).
    // 글은 그 글의 사진, 그 외 페이지는 대표 이미지를 씁니다.
    // 지정하지 않으면 카카오톡·페이스북이 페이지에서 아무 사진이나 골라 씁니다.
    ogImage:     `${SITE_URL}/${o.ogImage || site.ogImage}${imgVer(o.ogImage || site.ogImage)}`,
    // 사진마다 가로·세로가 달라서 파일에서 직접 읽습니다.
    // (고정값을 쓰던 때는 세로 사진 26개의 미리보기가 잘렸습니다)
    ogImageW:    (jpegSize(o.ogImage || site.ogImage) || { w: 1200 }).w,
    ogImageH:    (jpegSize(o.ogImage || site.ogImage) || { h: 630 }).h,
    siteName:    escapeHtml(siteName(o.code)),
    slogan:      escapeHtml(I18N[o.code].tagline),      // 헤더 로고 밑 한 줄
    base:        base,                                  // 최상단까지 (assets 용)
    lbase:       base + localeDir(o.code),              // 그 언어의 최상단까지 (페이지 링크용)
    homeHref:    linkTo(base + localeDir(o.code)),
    themeToggle: escapeHtml(I18N[o.code].themeToggle),
    toTop:       escapeHtml(I18N[o.code].toTop),
    nav:         navHTML(o.current, base, o.code, I18N[o.code]),
    savedLink:   savedLinkHTML(base, o.code, I18N[o.code]),
    v:           ASSET_V,
    savedStrip:  o.noStrip ? '' : savedStripHTML(CURRENT_POSTS, base, o.code, I18N[o.code]),
    langs:       langSwitchHTML(base, o.code, o.availability || {}, I18N[o.code]),
    langSuggest: langSuggestHTML(base, o.code, o.availability || {}),
    hreflang:    hreflangHTML(o.availability || {}),
    regionVars:  regionVarsCSS(),
    adsense:     adsenseHTML(),
    headExtra:   o.headExtra || '',
    body:        o.body,
    year:        new Date().getFullYear(),
    // max-image-preview:large 가 없으면 구글 Discover 는 사진을 작게 쓰거나 아예 안 씁니다.
    // Discover 는 "신청"하는 기능이 아니라 이미지가 큼직하게 실릴 수 있어야 뽑힐 후보가 되는 구조라,
    // 색인 페이지 전부에 이 지시어를 붙여 둡니다 (noindex 페이지엔 안 붙여도 그만이지만 붙여도 무해합니다).
    noindex:     (o.noindex || LOCALE_NOINDEX.has(o.code))
      ? '<meta name="robots" content="noindex, max-image-preview:large">'
      : '<meta name="robots" content="max-image-preview:large">',
    skip:        escapeHtml(I18N[o.code].skip),
    fontLink:    fontLinkHTML(o.code),
    headerSearch: headerSearchHTML(o.code, base + localeDir(o.code)),
    menuOpen:    escapeHtml(I18N[o.code].menuOpen),
    footTips:    escapeHtml(I18N[o.code].nav.tips),
    footAbout:   escapeHtml(I18N[o.code].footerAbout),
    footContact: escapeHtml(I18N[o.code].footerContact),
    footPrivacy: escapeHtml(I18N[o.code].footerPrivacy),
    supabaseUrl: site.supabase.url,
    supabaseKey: site.supabase.anonKey
  });
}

/* 언어별 RSS 2.0 피드 (/feed.xml, /en/feed.xml …). 최신 글 20개.
   피드 리더·일부 검색엔진의 발견 경로이자 "정기적으로 갱신되는 사이트" 신호입니다. */
function writeRssFeeds(byLocale) {
  const rfc822 = d => { const x = new Date(d); return isNaN(x.getTime()) ? '' : x.toUTCString(); };
  for (const l of LOCALES) {
    const code = l.code, dir = l.dir, t = I18N[code];
    const posts = (((byLocale[code] || {}).posts) || []).slice()
      .sort((a, b) => String(b.meta.date).localeCompare(String(a.meta.date)))
      .slice(0, 20);
    if (!posts.length) continue;
    const home = `${SITE_URL}/${dir}`;
    const items = posts.map(p => {
      const url = `${SITE_URL}/${cleanUrl(dir + 'posts/' + p.slug + '.html')}`;
      const pd = rfc822(p.meta.date);
      return `    <item>\n` +
        `      <title>${escapeHtml(p.meta.title)}</title>\n` +
        `      <link>${url}</link>\n` +
        `      <guid isPermaLink="true">${url}</guid>\n` +
        (pd ? `      <pubDate>${pd}</pubDate>\n` : '') +
        `      <description>${escapeHtml(p.meta.excerpt || '')}</description>\n` +
        `    </item>`;
    }).join('\n');
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">\n` +
      `  <channel>\n` +
      `    <title>${escapeHtml(siteName(code))}</title>\n` +
      `    <link>${home}</link>\n` +
      `    <description>${escapeHtml(t.homeDesc || t.siteDesc || '')}</description>\n` +
      `    <language>${l.htmlLang}</language>\n` +
      `    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>\n` +
      `    <atom:link href="${home}feed.xml" rel="self" type="application/rss+xml"/>\n` +
      `${items}\n` +
      `  </channel>\n</rss>\n`;
    writeFile(dir + 'feed.xml', xml);
  }
}

/* ==========================================================================
   8. 실행
   ========================================================================== */

async function build() {
  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(DIST, { recursive: true });

  // 언어별 글/페이지를 먼저 전부 읽습니다 (hreflang 계산에 필요)
  const byLocale = {};
  for (const l of LOCALES) {
    byLocale[l.code] = { posts: loadPosts(l.code), pages: readWithLegacy('pages', l.code), guides: readWithLegacy('guides', l.code) };

    // 푸터가 항상 링크하는 3개 문서가 그 언어에 있는지 확인
    // (없으면 방문자가 푸터를 눌렀을 때 404 를 만납니다)
    for (const need of ['about', 'contact', 'privacy', 'tips']) {
      if (!byLocale[l.code].pages.some(p => p.slug === need)) {
        warnings.push(`content/pages/${l.code}/${need}.md 가 없습니다 — 푸터 링크가 404 가 됩니다`);
      }
    }
  }

  // 위치 정보(lat/lng/addr/closed)를 한국어 글에서 나머지 언어로 복사합니다
  applyGeo(byLocale);

  // 동네 지도 배경 이미지 — 4개 언어 페이지가 전부 같은 좌표 범위를 쓰므로 한 번만 받습니다
  const mapImages = await prefetchMapImages(byLocale.ko.posts);

  // 여행 팁을 섹션별로 쪼개 둡니다 (허브 + 개별 페이지 · hreflang 계산에 필요)
  const tipsSections = {};
  for (const l of LOCALES) {
    const tp = byLocale[l.code].pages.find(p => p.slug === 'tips');
    tipsSections[l.code] = tp ? splitTipsSections(tp.body).sections : [];
  }

  /** 어떤 페이지가 어떤 언어로 존재하는지 → { ko:'posts/x.html', en:'en/posts/x.html' } */
  const availFor = (relBuilder, existsIn) => {
    // index.html 은 주소에서 떼어냅니다 (canonical 과 형태를 맞추기 위해)
    const rel = cleanUrl(relBuilder);
    const a = {};
    for (const l of LOCALES) if (existsIn(l.code)) a[l.code] = localeDir(l.code) + rel;
    return a;
  };

  const urls = [];   // sitemap

  for (const l of LOCALES) {
    const code = l.code, d = l.dir, t = I18N[code];
    const posts = byLocale[code].posts;
    CURRENT_POSTS = posts;
    const pages = byLocale[code].pages;

    const hasPost = (slug, c) => byLocale[c].posts.some(p => p.slug === slug);
    const hasPage = (slug, c) => byLocale[c].pages.some(p => p.slug === slug);

    /* 음식 장르별 글. 한 글이 여러 장르 태그에 걸리면 걸린 장르 페이지마다 모두 실립니다(태그처럼).
       배지·빵부스러기는 config 순서상 첫 장르(genreOf)만 씁니다. */
    const postsByGenre = {};
    for (const g of GENRES) postsByGenre[g.slug] = [];
    for (const p of posts) {
      for (const g of genresOf(p.meta)) postsByGenre[g.slug].push(p);
    }
    const genreCounts = {};
    for (const g of GENRES) genreCounts[g.slug] = postsByGenre[g.slug].length;

    /* ---- 홈 (지역 인덱스) ---- */
    const homeBase = baseOf(d + 'index.html');
    const totalByRegion = {};

    for (const r of site.regions) {
      totalByRegion[r.slug] = posts.filter(p => p.meta.region === r.slug).length;
    }
    const regionChips = regionChipRowHTML(totalByRegion, homeBase, code, t);

    const homeAvail = availFor('index.html', () => true);
    writeFile(d + 'index.html', renderPage({
      out: d + 'index.html', code, current: 'home',
      title: `${siteName(code)} — ${t.homeTitle || t.tagline}`,
      description: t.homeDesc || t.description,
      availability: homeAvail,
      headExtra: `<script type="application/ld+json">${JSON.stringify(homeJsonLd(code))}</script>`,
      body: fill(T.home, {
        tagline: escapeHtml(t.tagline),
        flagAlt: escapeHtml(t.flagAlt),
        description: escapeHtml(t.description),
        near: nearWidgetHTML(t, code, 'latest-grid'),
        map: koreaMapHTML(homeBase, code, totalByRegion, t),
        mapHint: escapeHtml(t.mapHint),
        searchPlaceholder: escapeHtml(t.searchPlaceholder),
        searchGo: escapeHtml(t.searchGo),
        findByRegion: escapeHtml(t.findByRegion),
        regionCount: escapeHtml(t.regionCount(site.regions.length)),
        regionChips: regionChips,
        latestTitle: escapeHtml(t.latest),
        searchTitle: escapeHtml(t.searchTitle),
        searchCountTpl: escapeHtml(t.searchCountTpl),
        searchJump: escapeHtml(t.searchJump),
        nearTitle: escapeHtml(t.nearTitle),
        nearBusy:  escapeHtml(t.nearBusy),
        nearDone:  escapeHtml(t.nearDone),
        nearDeny:  escapeHtml(t.nearDeny),
        nearFar:   escapeHtml(t.nearFar),
        nearNone:  escapeHtml(t.nearNone),
        nearReset: escapeHtml(t.nearReset),
        nearMe:    escapeHtml(t.nearMe),
        nearClose: escapeHtml(t.nearClose),
        nearAll:   escapeHtml(t.nearAll),
        nearEmpty: escapeHtml(t.nearEmpty('{n}')),
        nearCount: escapeHtml(t.nearCount('{n}')),
        nearZoomIn:  escapeHtml(t.nearZoomIn),
        nearZoomOut: escapeHtml(t.nearZoomOut),
        hl: escapeHtml(code),
        mapTabRegion: escapeHtml(t.mapTabRegion),
        mapTabNearby: escapeHtml(t.mapTabNearby),
        tipsHref:  linkTo(homeBase + d + 'tips'),
        tipsTitle: escapeHtml(t.tipsTitle),
        tipsDesc:  escapeHtml(t.tipsDesc),
        tipsTags:  escapeHtml(t.tipsTags),
        tipsCta:   escapeHtml(t.tipsCta),
        heroTitle: escapeHtml(t.heroTitle || t.tagline),
        flagChips: flagChipsHTML(t, 'latest-grid'),
        regionTiles: regionTilesHTML(posts, homeBase, code, t, totalByRegion),
        regionRows: regionRowsHTML(posts, homeBase, code, t, totalByRegion),
        heroFiller: heroFillerHTML(homeBase, code, t, byLocale[site.defaultLocale].posts.length),
        genreBlock: homeGenresHTML(homeBase, code, genreCounts, t),
        pickShelf: pickShelfHTML(posts, homeBase, code, t),
        routeShelf: routeCardsHTML(posts, code, t, { base: homeBase }),
        pickToggle: pickToggleHTML('latest-grid', t),
        latest: posts.map(p => cardHTML(p, baseOf(d + 'index.html'), code, t)).join('\n'),
        noResult: escapeHtml(t.noResult),
        adTop: adSlotHTML('home-top'), adBottom: adSlotHTML('home-bottom')
      })
    }));
    urls.push({ loc: d, pri: '1.0', freq: 'daily' });

    /* ---- 지역 페이지 ---- */
    for (const r of site.regions) {
      const inRegion = posts.filter(p => p.meta.region === r.slug);
      const out = d + `region/${r.slug}.html`;
      const base = baseOf(out);
      const name = regionName(r.slug, code);

      const tabs = [{ slug: 'all', label: t.all, n: inRegion.length }]
        .concat(site.categories.map(c => ({
          slug: c.slug, label: t.category[c.slug], n: inRegion.filter(p => p.meta.cat === c.slug).length
        })))
        .filter(x => x.slug === 'all' || x.n > 0)   // '여행지 0' 같은 빈 탭은 그리지 않습니다 (Dec 2026)
          .map((x, i) => `<button class="rtab${i === 0 ? ' on' : ''}" type="button" data-cat="${x.slug}">${escapeHtml(x.label)}<span class="n">${x.n}</span></button>`)
        .join('\n        ');

      /* 동네 줄 — 글이 있는 동네가 2곳 이상일 때만. 필터가 아니라 각 동네
         페이지(/en/seoul/myeongdong)로 가는 링크라, 알약이 아니라 핀 붙은
         텍스트 링크로 그려서 "음식 종류" 필터 칩과 확실히 갈라 놓습니다.
         라벨과 여닫는 버튼은 filterBarHTML() 이 붙입니다. */
      const liveAreas = areasOf(r.slug).filter(a => inRegion.some(p => p.meta.area === a.slug));
      const areaLinksInner = liveAreas.length < 2 ? '' :
        `        <div class="arealinks">\n` +
        liveAreas.map(a =>
          `          <a class="arealink" href="${base}${d}${r.slug}/${a.slug}"><span class="pin" aria-hidden="true">📍</span>${escapeHtml(areaName(r.slug, a.slug, code))}` +
          `<span class="n">${inRegion.filter(p => p.meta.area === a.slug).length}</span></a>`
        ).join('\n') +
        `\n        </div>`;

      /* 장르 바로가기 칩 — 이 지역에 글이 있는 음식 장르만. 필터 JS 가 카드의
         data-genre 를 걸러 그리드에서 바로 좁힙니다 (검색·페이지 이동 없음). */
      const regionGenreChips = genreQuickChipsHTML(inRegion, code, t);
      const regionMap = schematicMapHTML(inRegion, base, code, t, mapImages[r.slug]);

      writeFile(out, renderPage({
        out, code, current: 'home',
        title: `${(r.seoTitle && r.seoTitle[code]) || name} — ${siteName(code)}`,
        description: firstSentence((r.intro && r.intro[code]) || '') || `${name} · ${t.siteDesc}`,
        availability: availFor(`region/${r.slug}.html`, () => true),
        body: fill(T.region, {
          regionSlug: r.slug,
          regionName: escapeHtml(name),
          regionEn: escapeHtml(r.slug),
          ...regionHeroParts(inRegion, r.slug, base, code, t, { name }),
          intro: pageIntroHTML((r.intro && r.intro[code]) || '', r.slug),
          routeShelf: routeCardsHTML(posts, code, t, { base, regionSlug: r.slug }),
          near: nearWidgetHTML(t, code, 'region-grid'),
          tabs: tabs,
          areaMap: areaMapHTML(r.slug, inRegion, base, code, t),
          filterBar: filterBarHTML(areaLinksInner, regionGenreChips, code, t),
          schematicMap: regionMap,
          cards: inRegion.length
            ? inRegion.map(p => cardHTML(p, base, code, t)).join('\n')
            : `        <p class="empty" style="grid-column:1/-1">${escapeHtml(t.empty)}</p>`,
          noResult: escapeHtml(t.noResult),
          adTop: adSlotHTML('region-top'), adBottom: adSlotHTML('region-bottom')
        })
      }));
      if (inRegion.length) urls.push({ loc: d + `region/${r.slug}.html`, pri: '0.9', freq: 'weekly' });
    }

    const postsBySlugAll = {};
    posts.forEach(p => { postsBySlugAll[p.slug] = p; });

    /* ---- 동네 페이지 (/en/seoul/myeongdong 등) ----
       지역 안의 동네마다. 글이 AREA_PAGE_MIN 개 이상이면 색인, 그 미만은 noindex.
       region.html 을 재사용합니다 — 색 헤더 + 카테고리 탭이 그대로 붙습니다. */
    for (const r of site.regions) {
      for (const a of areasOf(r.slug)) {
        const inArea = posts.filter(p => p.meta.region === r.slug && p.meta.area === a.slug);
        if (!inArea.length) continue;

        const out   = d + `${r.slug}/${a.slug}.html`;
        const base  = baseOf(out);
        const aName = areaName(r.slug, a.slug, code);
        const rName = regionName(r.slug, code);
        // 특정 동네는 경쟁이 덜한 틈새 소재를 앞세운 <title> 을 site.config.js 에 따로 둘 수 있습니다
        // (예: 명동 — '명동 맛집'은 최상위 경쟁 키워드라 '남대문시장 노포' 를 앞세움).
        const title = (a.seoTitle && a.seoTitle[code])
          || String(t.areaTitleTpl).replace('{area}', aName).replace('{region}', rName);
        const desc  = String(t.areaDescTpl).replace('{area}', aName).replace('{region}', rName);
        const areaIntroTxt = inArea.length >= 2 ? areaIntroText(r.slug, a.slug, code, inArea) : '';
        const indexed = inArea.length >= AREA_PAGE_MIN;
        const areaUrl = `${SITE_URL}/${cleanUrl(out)}`;

        /* 이 동네를 다룬 모음글(가이드)이 있으면 그 글을 동네 페이지 안에 그대로 넣습니다.
           Dec 2026 (애드센스 점검 2단계): 예전에는 /guides/ 에 따로 페이지가 있었는데, 동네 페이지와
           같은 가게를 다시 나열하는 비슷한 페이지가 둘씩 생겨서 하나로 합쳤습니다.
           옛 /guides/ 주소는 static/_redirects 에서 이 동네 페이지로 301 합니다. */
        const areaGuide = (byLocale[code].guides || []).find(g => g.meta.region === r.slug && g.meta.area === a.slug);
        const guideBanner = '';
        const guideIntro = areaGuide
          ? `  <div class="wrap page-intro area-guide" style="--r:var(--region-${r.slug})">\n` +
            `    <h2 class="area-guide-title">${escapeHtml(areaGuide.meta.title)}</h2>\n` +
            markdown(areaGuide.body) + '\n' +
            guideListHTML(guidePicks(areaGuide), postsBySlugAll, base, code, t) +
            `\n  </div>\n`
          : '';

        const tabs = [{ slug: 'all', label: t.all, n: inArea.length }]
          .concat(site.categories.map(c => ({
            slug: c.slug, label: t.category[c.slug], n: inArea.filter(p => p.meta.cat === c.slug).length
          })))
          .filter(x => x.slug === 'all' || x.n > 0)   // '여행지 0' 같은 빈 탭은 그리지 않습니다 (Dec 2026)
          .map((x, i) => `<button class="rtab${i === 0 ? ' on' : ''}" type="button" data-cat="${x.slug}">${escapeHtml(x.label)}<span class="n">${x.n}</span></button>`)
          .join('\n        ');

        writeFile(out, renderPage({
          out, code, current: 'home', noindex: !indexed,
          title: `${title} — ${siteName(code)}`,
          description: (areaGuide && areaGuide.meta.excerpt) || firstSentence(areaIntroTxt) || desc,
          availability: availFor(`${r.slug}/${a.slug}.html`,
            c => byLocale[c].posts.some(p => p.meta.region === r.slug && p.meta.area === a.slug)),
          headExtra: `<script type="application/ld+json">${JSON.stringify({
            '@context': 'https://schema.org',
            '@graph': [
              { '@type': 'CollectionPage', '@id': areaUrl, url: areaUrl, name: title,
                inLanguage: l.htmlLang,
                isPartOf: { '@type': 'WebSite', name: siteName(code), url: `${SITE_URL}/${d}` } },
              { '@type': 'BreadcrumbList', itemListElement: [
                  { name: siteName(code), item: `${SITE_URL}/${d}` },
                  { name: rName,          item: `${SITE_URL}/${d}region/${r.slug}` },
                  { name: aName,          item: areaUrl }
                ].map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: c.item })) }
            ]
          })}</script>`,
          body: fill(T.region, {
            regionSlug: r.slug,
            regionName: escapeHtml(aName),
            regionEn: escapeHtml(a.slug),
            ...regionHeroParts(inArea, r.slug, base, code, t, { name: aName, parent: rName, href: base + d + 'region/' + r.slug }),
            intro: guideIntro || pageIntroHTML(areaIntroTxt, r.slug),
            routeShelf: guideBanner,
            near: nearWidgetHTML(t, code, 'region-grid'),
            tabs: tabs,
            filterBar: filterBarHTML('', genreQuickChipsHTML(inArea, code, t), code, t),
            schematicMap: schematicMapHTML(inArea, base, code, t, mapImages[`${r.slug}-${a.slug}`]),
            cards: inArea.map(p => cardHTML(p, base, code, t)).join('\n'),
            noResult: escapeHtml(t.noResult),
            adTop: adSlotHTML('area-top'), adBottom: adSlotHTML('area-bottom')
          })
        }));
        if (indexed) urls.push({ loc: out, pri: '0.75', freq: 'weekly' });
      }
    }

    /* ---- 카테고리 목록 (여행지 / 맛집) ---- */
    for (const c of site.categories) {
      const inCat = posts.filter(p => p.meta.cat === c.slug);
      const out = d + `${c.slug}.html`;
      const base = baseOf(out);
      const regionsHere = ['all', ...new Set(inCat.map(p => p.meta.region))];

      writeFile(out, renderPage({
        out, code, current: c.slug,
        title: `${(t.categorySeoTitle && t.categorySeoTitle[c.slug]) || t.categoryTitle[c.slug]} — ${siteName(code)}`,
        description: t.categoryDesc[c.slug],
        availability: availFor(`${c.slug}.html`, () => true),
        body: fill(T.list, {
          heading: escapeHtml(t.categoryTitle[c.slug]),
          desc: escapeHtml(t.categoryDesc[c.slug]),
          intro: pageIntroHTML((t.categoryIntro && t.categoryIntro[c.slug]) || ''),
          near: nearWidgetHTML(t, code, 'list-grid'),
          searchPlaceholder: escapeHtml(t.searchPlaceholder),
          genreNav: c.slug === 'food' ? genreNavHTML(code, base, genreCounts, null) : '',
          tipsNudge: '',
          pickToggle: inCat.length ? pickToggleHTML('list-grid', t) : '',
          chips: inCat.length ? regionsHere.map((rs, i) =>
            `<button class="chip${i === 0 ? ' active' : ''}" type="button" data-region="${rs}">${escapeHtml(rs === 'all' ? t.all : regionName(rs, code))}</button>`
          ).join('\n        ') : '',
          cards: inCat.length
            ? inCat.map(p => cardHTML(p, base, code, t)).join('\n')
            : `        <p class="empty" style="grid-column:1/-1">${escapeHtml(t.empty)}</p>`,
          noResult: escapeHtml(t.noResult),
          adTop: adSlotHTML('list-top'), adBottom: adSlotHTML('list-bottom')
        })
      }));
      urls.push({ loc: d + `${c.slug}.html`, pri: '0.8', freq: 'daily' });
    }

    /* ---- 음식 장르 페이지 (Korean BBQ · Korean Soup …) ----
       영어권은 "명동 맛집" 이 아니라 음식 종류로 검색합니다.
       글이 GENRE_PAGE_MIN 개 이상인 장르만 색인에 노출합니다 (그 미만은 noindex). */
    for (const g of GENRES) {
      const inGenre = postsByGenre[g.slug] || [];
      if (!inGenre.length) continue;                 // 이 언어에 글이 없으면 만들지 않습니다

      const out   = d + `food/${g.slug}.html`;
      const base  = baseOf(out);
      const gname = genreName(g, code);
      const heading = (t.genreTitles && t.genreTitles[g.slug])
        || String(t.genreTitleTpl).replace('{name}', gname);
      const desc    = String(t.genreDescTpl).replace('{name}', gname);
      const gIntro  = (t.genreIntros && t.genreIntros[g.slug]) || '';
      const indexed = inGenre.length >= GENRE_PAGE_MIN;
      const regionsHere = ['all', ...new Set(inGenre.map(p => p.meta.region))];

      writeFile(out, renderPage({
        out, code, current: 'food', noindex: !indexed,
        title: `${heading} — ${siteName(code)}`,
        description: (indexed && gIntro) ? firstSentence(gIntro) : desc,
        availability: availFor(`food/${g.slug}.html`,
          c => byLocale[c].posts.some(p => genresOf(p.meta).includes(g))),
        headExtra: `<script type="application/ld+json">${JSON.stringify(genrePageLd(g, code, inGenre, out))}</script>`,
        body: fill(T.list, {
          heading: escapeHtml(heading),
          desc: escapeHtml(desc),
          intro: pageIntroHTML(indexed ? (gIntro || genreIntroText(g, code, inGenre)) : ''),
          near: nearWidgetHTML(t, code, 'list-grid'),
          searchPlaceholder: escapeHtml(t.searchPlaceholder),
          genreNav: genreNavHTML(code, base, genreCounts, g.slug),
          tipsNudge: tipsNudgeHTML(base, code, t),
          pickToggle: pickToggleHTML('list-grid', t),
          chips: regionsHere.map((rs, i) =>
            `<button class="chip${i === 0 ? ' active' : ''}" type="button" data-region="${rs}">${escapeHtml(rs === 'all' ? t.all : regionName(rs, code))}</button>`
          ).join('\n        '),
          cards: inGenre.map(p => cardHTML(p, base, code, t)).join('\n'),
          noResult: escapeHtml(t.noResult),
          adTop: adSlotHTML('genre-top'), adBottom: adSlotHTML('genre-bottom')
        })
      }));
      if (indexed) urls.push({ loc: out, pri: '0.7', freq: 'weekly' });
    }

    /* ---- 글 상세 ---- */
    for (const p of posts) {
      const m = p.meta;
      const out = d + `posts/${p.slug}.html`;
      const base = baseOf(out);
      const rname = regionName(m.region, code);
      const nb = nearbyPosts(p, posts);
      const sideSlugs = new Set(nearestPosts(p, posts, m).slice(0, 3).map(x => x.slug));
      let rel = nb.list.filter(x => !sideSlugs.has(x.slug));
      if (rel.length < 3) {
        for (const x of nearestPosts(p, posts, m).slice(3, 8)) { if (rel.length >= 4) break; if (!rel.includes(x)) rel.push(x); }
      }
      rel = rel.slice(0, 4);
      const relGeo = nb.geo;
      const relHeading = relGeo ? t.nearby : t.related;

      const availability = availFor(`posts/${p.slug}.html`, c => hasPost(p.slug, c));

      const pageUrl = `${SITE_URL}/${cleanUrl(out)}`;
      const jsonLd = {
        '@context': 'https://schema.org',
        '@graph': [
          placeLd(m, pageUrl, code),
          breadcrumbLd(m, code, pageUrl),
          {
            '@type': 'Article',
            headline: m.title, description: m.excerpt,
            datePublished: m.date, dateModified: m.updated || m.date,
            inLanguage: l.htmlLang,
            author: authorLd(code),
            publisher: { '@type': 'Organization', name: ORG_NAME, '@id': `${SITE_URL}/#org` },
            image: m.thumb ? `${SITE_URL}/${m.thumb}${imgVer(m.thumb)}` : undefined,
            mainEntityOfPage: pageUrl,
            about: { '@id': pageUrl + '#place' }
          }
        ].filter(Boolean)
      };

      // 리드 문장 = 본문 첫 문단(작성자가 쓴 도입부). 본문에서는 빼서 중복을 없앱니다.
      // 도입부가 없으면(바로 ## 로 시작) 리드 없이 본문 전체를 그대로 씁니다.
      const bodyMd = String(p.body).replace(/^\s+/, '');
      // 본문이 바로 소제목(##)으로 시작하면 도입부가 없는 글입니다 — '## 제목'을 리드로 쓰지 않습니다
      // (Dec 2026, 제목 아래에 '##' 기호가 그대로 보이던 문제).
      const cut = /^#{1,6}\s/.test(bodyMd) ? -1 : bodyMd.search(/\n\s*\n|\n#{1,6}\s/);
      const leadMd = cut > 0 ? bodyMd.slice(0, cut).trim() : '';
      const restMd = cut > 0 ? bodyMd.slice(cut).replace(/^\s+/, '') : bodyMd;
      const leadHTML = leadMd
        ? `    <p class="post-lead">${inline(escapeHtml(leadMd))}</p>`
        : (m.excerpt && !/^#{1,6}\s/.test(bodyMd) ? `    <p class="post-lead">${escapeHtml(m.excerpt)}</p>` : '');

      // "한눈에 보기" 카드(정보표 + 제철) 아래에 주문 문장·매운맛 카드를 나란히 둡니다.
      // 비면 카드를 만들지 않습니다 (제목만 있는 빈 상자 방지).
      const glanceParts = [
        infoTableHTML(m.info, m.map, t, true, subwayCellHTML(m.subway, t, code), subwayCellHTML(m.subway, t, code, true)),
        glanceNoteHTML(m, t),
        seasonHTML(m, t)
      ].filter(Boolean);
      const glanceCards = [orderHTML(m, t), spicyHTML(m, t)].filter(Boolean);
      const glanceHTML =
        (glanceParts.length
          ? `        <section class="glance box">\n` +
            `          <h2 class="glance-title">${escapeHtml(t.infoLabel || '')}</h2>\n` +
            glanceParts.join('\n') + `\n        </section>\n`
          : '') +
        (glanceCards.length
          ? `        <div class="glance-cards${glanceCards.length === 1 ? ' is-single' : ''}">\n` +
            glanceCards.join('\n') + `\n        </div>`
          : '');
      const mapBtnHTML = m.map
        ? `            <a class="btn btn-primary" href="${escapeHtml(m.map)}" target="_blank" rel="noopener">${escapeHtml(t.openMap)}</a>`
        : '';
      const sideHTML = postSideHTML(p, posts, m, base, code, t);

      writeFile(out, renderPage({
        out, code, current: m.cat, ogType: 'article',
        // 보강하기 전까지 잠시 검색에서 빼 둘 글은 프론트매터에 noindex: true (Dec 2026, 애드센스 점검 4단계)
        noindex: String(m.noindex) === 'true',
        title: titleWithSiteName(seoPostTitle(m, code), code), description: m.excerpt,
        ogImage: m.thumb || null,   // 글 사진이 있으면 그걸 미리보기로
        availability,
        headExtra: `<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>`,
        body: fill(T.post, {
          saveBtn: saveBtnHTML(p.slug, t, true, base, code),
          breadcrumb: breadcrumbHTML(m, base, code, t),
          eyebrow: eyebrowHTML(m, base, code, t),
          tipsNudge: tipsNudgeHTML(base, code, t),
          byline: bylineHTML(t),
          tagChips: tagChipsHTML(m, base, code, t),
          moreLinks: moreLinksHTML(m, posts, base, code, t),
          closed: escapeHtml(m.closed || ''),
          dayNames: escapeHtml(t.routeDayNames),
          closedTodayTpl: escapeHtml(t.closedTodayTpl),
          title: titleHTML(m.title),
          lead: leadHTML,
          pills: pillsHTML(m, t),
          hero: postHeroHTML(m, base),
          glance: glanceHTML,
          mapBtn: mapBtnHTML,
          side: sideHTML,
          sideLabel: escapeHtml(t.nearby || ''),
          content: markdown(tidyPostBody(restMd, m, code, p.slug)),
          adTop: adSlotHTML('post-top'), adBottom: adSlotHTML('post-bottom'),
          reactions: reactionsHTML(p.slug, t),
          related: rel.length ? `<section class="related">
    <div class="section-head"><h2>${escapeHtml(relHeading)}</h2></div>
    <div class="grid">\n${rel.map(x => cardHTML(x, base, code, t)).join('\n')}\n    </div>
  </section>` : ''
        })
      }));
      if (String(m.noindex) !== 'true') urls.push({ loc: out, pri: '0.8', lastmod: m.updated || m.date, alt: availability });
    }

    /* ---- 소개 / 문의 / 개인정보처리방침 / 여행 팁 ---- */
    for (const pg of pages) {
      const bodyMd = pg.body
        .replace(/\{\{email\}\}/g, site.email)
        .replace(/\{\{siteName\}\}/g, siteName(code))
        // 소개 페이지의 "전국 N곳" — 글 수가 늘어도 숫자가 맞도록 빌드 때 채웁니다 (Dec 2026).
        .replace(/\{\{placeCount\}\}/g, String(byLocale[code].posts.filter(p => !DEMO_POSTS.has(p.slug)).length));

      /* 여행 팁 = 허브(/tips: intro + 항목별 목차) + 섹션별 개별 페이지(/tips/transport 등).
         한 파일(tips.md)에서 나오며, 섹션 본문은 개별 페이지에만 둡니다 (중복 콘텐츠 방지). */
      if (pg.slug === 'tips') {
        const { intro, sections } = splitTipsSections(bodyMd);

        const hubOut  = d + 'tips.html';
        const hubBase = baseOf(hubOut);
        const tocList = sections.map(s =>
          `        <li id="${s.slug}"><a href="${hubBase}${d}tips/${s.slug}">${escapeHtml(tipsSectionTitle(s.title))}</a></li>`
        ).join('\n');
        const toc = `    <nav class="tips-toc" aria-label="${escapeHtml(t.nav.tips)}">
      <h2>${escapeHtml(t.tipsTocHeading)}</h2>
      <ol>
${tocList}
      </ol>
    </nav>`;

        writeFile(hubOut, renderPage({
          out: hubOut, code, current: 'tips',
          title: `${pg.meta.title} — ${siteName(code)}`,
          description: pg.meta.description || I18N[code].siteDesc,
          availability: availFor('tips.html', c => hasPage('tips', c)),
          headExtra: `<script type="application/ld+json">${JSON.stringify({
            '@context': 'https://schema.org', '@type': 'BreadcrumbList',
            itemListElement: [
              { name: siteName(code),      item: `${SITE_URL}/${d}` },
              { name: I18N[code].nav.tips, item: `${SITE_URL}/${d}tips` }
            ].map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: c.item }))
          })}</script>`,
          body: fill(T.page, {
            crumbs: '',
            title: escapeHtml(pg.meta.title || 'tips'),
            updated: pg.meta.updated ? escapeHtml(pg.meta.updated) : '',
            content: markdown(intro) + '\n' + toc
          })
        }));
        urls.push({ loc: hubOut, pri: '0.7', freq: 'monthly' });

        for (const s of sections) {
          const secOut   = d + `tips/${s.slug}.html`;
          const secBase  = baseOf(secOut);
          const clean    = tipsSectionTitle(s.title);
          const secBody  = s.body.replace(/^#(?=\s)/gm, '##');   // 섹션 안 h1 → h2
          const indexed  = TIPS_PAGES.has(s.slug);
          const secUrl   = `${SITE_URL}/${cleanUrl(secOut)}`;
          const summary  = plainSummary(s.body, 155);
          const crumb = `    <nav class="crumbs" aria-label="${escapeHtml(t.crumbLabel || 'Breadcrumb')}">`
            + `<a href="${linkTo(secBase + d)}">${escapeHtml(siteName(code))}</a>`
            + `<span class="crumb-sep" aria-hidden="true">›</span>`
            + `<a href="${secBase}${d}tips">${escapeHtml(t.nav.tips)}</a>`
            + `<span class="crumb-sep" aria-hidden="true">›</span>`
            + `<span class="crumb-current" aria-current="page">${escapeHtml(shortTitle(clean))}</span></nav>`;
          const back = `    <p class="doc-more"><a href="${secBase}${d}tips">${escapeHtml(t.tipsAllLabel)}</a></p>`;

          writeFile(secOut, renderPage({
            out: secOut, code, current: 'tips', noindex: !indexed,
            title: `${(t.tipsSeoTitles && t.tipsSeoTitles[s.slug]) || shortTitle(clean)} — ${siteName(code)}`,
            description: (t.tipsSeoDescs && t.tipsSeoDescs[s.slug]) || summary || pg.meta.description || I18N[code].siteDesc,
            availability: availFor(`tips/${s.slug}.html`,
              c => (tipsSections[c] || []).some(x => x.slug === s.slug)),
            headExtra: `<script type="application/ld+json">${JSON.stringify({
              '@context': 'https://schema.org',
              '@graph': [
                {
                  '@type': 'Article',
                  headline: clean,
                  description: summary || undefined,
                  inLanguage: l.htmlLang,
                  author: authorLd(code),
                  publisher: { '@type': 'Organization', name: ORG_NAME },
                  mainEntityOfPage: secUrl,
                  isPartOf: { '@type': 'WebPage', name: pg.meta.title, url: `${SITE_URL}/${d}tips` }
                },
                {
                  '@type': 'BreadcrumbList',
                  itemListElement: [
                    { name: siteName(code),        item: `${SITE_URL}/${d}` },
                    { name: I18N[code].nav.tips,   item: `${SITE_URL}/${d}tips` },
                    { name: shortTitle(clean),     item: secUrl }
                  ].map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: c.item }))
                }
              ]
            })}</script>`,
            body: fill(T.page, {
              crumbs: crumb,
              title: escapeHtml(clean),
              updated: pg.meta.updated ? escapeHtml(pg.meta.updated) : '',
              content: markdown(secBody) + '\n' + back
            })
          }));
          if (indexed) urls.push({ loc: secOut, pri: '0.6', freq: 'monthly' });
        }
        continue;
      }

      // ---- 일반 문서 (소개 / 문의 / 개인정보처리방침) ----
      const out = d + `${pg.slug}.html`;
      writeFile(out, renderPage({
        out, code, current: pg.slug,
        title: `${pg.meta.title} — ${siteName(code)}`,
        description: pg.meta.description || I18N[code].siteDesc,
        availability: availFor(`${pg.slug}.html`, c => hasPage(pg.slug, c)),
        body: fill(T.page, {
          crumbs: '',
          title: escapeHtml(pg.meta.title || pg.slug),
          updated: pg.meta.updated ? escapeHtml(pg.meta.updated) : '',
          // Cloudflare 의 이메일 보호 기능이 주소를 '[email protected]'로 가려 자바스크립트 없이 읽으면
          // 연락처가 안 보였습니다. 문의·개인정보 페이지는 email_off 로 감싸 주소를 글자 그대로 둡니다 (Dec 2026).
          content: (pg.slug === 'contact' || pg.slug === 'privacy')
            ? '<!--email_off-->' + markdown(bodyMd) + '<!--/email_off-->'
            : markdown(bodyMd)
        })
      }));
      urls.push({ loc: out, pri: '0.3' });
    }

    /* ---- 모음글(가이드) — "명동 맛집 베스트" 처럼 이미 있는 글 여러 개를
       엮은 편집 콘텐츠. picks 프론트매터가 가리키는 글의 실제 데이터(사진·
       제목)를 그대로 가져다 쓰므로, 원본 글이 바뀌면 자동으로 반영됩니다. */
    const postsBySlug = {};
    posts.forEach(p => { postsBySlug[p.slug] = p; });
    const hasGuide = (slug, c) => (byLocale[c].guides || []).some(x => x.slug === slug);

    /* Dec 2026: 모음글은 동네 페이지 안으로 옮겼습니다(위 '동네 페이지' 참고). 따로 만들지 않습니다.
       되살리려면 GUIDE_PAGES 를 true 로 바꾸고 static/_redirects 의 /guides/ 줄을 지우세요. */
    const GUIDE_PAGES = false;
    for (const g of (GUIDE_PAGES ? (byLocale[code].guides || []) : [])) {
      const picks = (g.meta.picks || []).map(row => {
        const s = String(row);
        const i = s.indexOf('|');
        return i < 0 ? null : { slug: s.slice(0, i).trim(), note: s.slice(i + 1).trim() };
      }).filter(Boolean);

      const out = d + `guides/${g.slug}.html`;
      const base = baseOf(out);
      const rName = g.meta.region ? regionName(g.meta.region, code) : '';
      const aName = (g.meta.region && g.meta.area) ? areaName(g.meta.region, g.meta.area, code) : '';
      const label = [rName, aName].filter(Boolean).join(' / ');
      const backHref = (g.meta.region && g.meta.area) ? `${base}${d}${g.meta.region}/${g.meta.area}` : '';
      const backLink = backHref
        ? `\n    <p class="guide-back"><a href="${backHref}">${escapeHtml(aName || rName)} ${escapeHtml(t.guideBackSuffix)} →</a></p>`
        : '';

      const pageUrl = `${SITE_URL}/${cleanUrl(out)}`;
      const itemListLd = {
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        name: g.meta.title,
        url: pageUrl,
        itemListElement: picks.map((pick, i) => {
          const p = postsBySlug[pick.slug];
          return p ? { '@type': 'ListItem', position: i + 1, name: p.meta.title, url: `${SITE_URL}/${cleanUrl(d + 'posts/' + p.slug + '.html')}` } : null;
        }).filter(Boolean)
      };

      writeFile(out, renderPage({
        out, code, current: g.meta.region || 'guides',
        title: `${g.meta.title} — ${siteName(code)}`,
        description: g.meta.excerpt || I18N[code].siteDesc,
        availability: availFor(`guides/${g.slug}.html`, c => hasGuide(g.slug, c)),
        headExtra: `<script type="application/ld+json">${JSON.stringify(itemListLd)}</script>`,
        body: fill(T.page, {
          crumbs: '',
          title: escapeHtml(g.meta.title),
          updated: '',
          content: (label ? `<p class="guide-label">${escapeHtml(label)}</p>\n` : '')
            + markdown(g.body) + '\n'
            + guideListHTML(picks, postsBySlug, base, code, t)
            + backLink
        })
      }));
      urls.push({ loc: out, pri: '0.7', freq: 'monthly' });
    }

    /* ---- 저장한 곳 (즐겨찾기) ----
       무엇을 저장했는지는 방문자 기기(localStorage)에만 있습니다.
       빌드 때는 알 수 없으니 모든 카드를 넣어두고
       assets/saved.js 가 저장된 것만 보여줍니다.
       개인 목록이라 검색엔진에는 올리지 않습니다 (noindex · sitemap 제외). */
    const outSaved = d + 'saved.html';
    writeFile(outSaved, renderPage({
      out: outSaved, code, current: 'saved', noindex: true, noStrip: true,
      title: `${t.savedTitle} — ${siteName(code)}`,
      description: t.savedDesc,
      availability: availFor('saved.html', () => true),
      body: fill(T.saved, {
        title:    escapeHtml(t.savedTitle),
        presets:  presetsHTML(posts, code, t),
        desc:     escapeHtml(t.savedDesc),
        clear:    escapeHtml(t.savedClear),
        clearAsk: escapeHtml(t.savedClearAsk),
        empty:    escapeHtml(t.savedEmpty),
        others:   escapeHtml(t.savedOthers),
        // 동선 칸. hl 은 구글 지도 길찾기 링크의 표시 언어입니다 —
        // 한국어 주소를 넣어도 구글이 이 언어로 바꿔서 보여줍니다.
        hl:              escapeHtml(code),
        routeTitle:      escapeHtml(t.routeTitle),
        routeHint:       escapeHtml(t.routeHint),
        routeSort:       escapeHtml(t.routeSort),
        routeDir:        escapeHtml(t.routeDir),
        routeUp:         escapeHtml(t.routeUp),
        routeDown:       escapeHtml(t.routeDown),
        routeDrop:       escapeHtml(t.routeDrop),
        routeAddLabel:   escapeHtml(t.routeAddLabel),
        routeAddPh:      escapeHtml(t.routeAddPh),
        routeAdd:        escapeHtml(t.routeAdd),
        routeNameWarn:   escapeHtml(t.routeNameWarn),
        routeCopy:       escapeHtml(t.routeCopy),
        routeCopied:     escapeHtml(t.routeCopied),
        routeClosedWarn: escapeHtml(t.routeClosedWarn),
        routeDayNames:   escapeHtml(t.routeDayNames),
        routeUnknown:    escapeHtml(t.routeUnknown),
        routeClosedBadge: escapeHtml(t.routeClosedBadge),
        routeFinding:    escapeHtml(t.routeFinding),
        routeNoCoord:    escapeHtml(t.routeNoCoord),
        routeOrigin:     escapeHtml(t.routeOrigin),
        routeOriginPh:   escapeHtml(t.routeOriginPh),
        routeExport:     escapeHtml(t.routeExport),
        routeExportHint: escapeHtml(t.routeExportHint),
        routeSkipped:    escapeHtml(t.routeSkipped),
        routeMapNote:    escapeHtml(t.routeMapNote),
        cards:    posts.map(p => cardHTML(p, baseOf(outSaved), code, t)).join('\n')
      })
    }));

    /* ---- 404 (언어별) ---- */
    const out404 = d + '404.html';
    writeFile(out404, renderPage({
      out: out404, code, noindex: true,
      title: `${t.notFoundTitle} — ${siteName(code)}`,
      availability: {},
      body: `  <section class="hero">
    <div class="wrap">
      <h1>${escapeHtml(t.notFoundTitle)} 🧭</h1>
      <p>${escapeHtml(t.notFoundDesc)}</p>
      <p style="margin-top:20px;"><a class="more" href="${linkTo(baseOf(out404) + d)}">${escapeHtml(t.backHome)} →</a></p>
    </div>
  </section>`
    }));
  }

  /* ---- sitemap ---- */
  /* 다국어 사이트는 각 <url> 안에 형제 언어 링크(xhtml:link)를 넣는 것이 구글 권장사항입니다.
     u.alt 가 있으면 그대로, 없으면 loc 에서 로케일 접두어를 떼고 4개 언어를 재구성합니다
     (지역·장르·팁 등은 모든 언어에 생성되므로 재구성이 정확합니다). */
  const hreflangLinksFor = (loc, alt) => {
    let map = alt;
    if (!map) {
      const bare = String(loc).replace(/^(en|ja|zh)\//, '');
      map = {};
      for (const L of LOCALES) map[L.code] = (L.dir || '') + bare;
    }
    const rows = LOCALES
      .filter(L => !L.noindex && map[L.code] != null)
      .map(L => `    <xhtml:link rel="alternate" hreflang="${L.hreflang}" href="${SITE_URL}/${cleanUrl(map[L.code])}"/>`);
    const defCode = map[site.defaultLocale] != null ? site.defaultLocale : (LOCALES[0] || {}).code;
    if (map[defCode] != null) {
      rows.push(`    <xhtml:link rel="alternate" hreflang="x-default" href="${SITE_URL}/${cleanUrl(map[defCode])}"/>`);
    }
    return rows.join('\n');
  };
  // noindex 언어(예: zh)의 주소는 sitemap.xml 에서 뺍니다. 사이트맵에 noindex 주소를 넣으면 구글이 충돌로 봅니다.
  const noindexDirs = LOCALES.filter(L => L.noindex && L.dir).map(L => L.dir);
  const inNoindexLocale = loc => noindexDirs.some(dir => String(loc).indexOf(dir) === 0);
  writeFile('sitemap.xml',
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n` +
    urls.filter(u => !inNoindexLocale(u.loc)).map(u => {
      const hl = hreflangLinksFor(u.loc, u.alt);
      return `  <url>\n    <loc>${SITE_URL}/${cleanUrl(u.loc)}</loc>` +
        (u.lastmod ? `\n    <lastmod>${u.lastmod}</lastmod>` : '') +
        (u.freq ? `\n    <changefreq>${u.freq}</changefreq>` : '') +
        `\n    <priority>${u.pri}</priority>` +
        (hl ? `\n${hl}` : '') +
        `\n  </url>`;
    }).join('\n') + `\n</urlset>\n`
  );

  /* 태그 칩은 /?q=<이름> (홈 검색)으로 보냅니다. 이 주소는 홈과 내용이 같은
     매개변수 중복이라, 크롤러가 훑을 필요가 없습니다. canonical 로도 홈으로
     합쳐지지만, 크롤 예산 낭비·서치콘솔 잡음을 줄이려고 크롤 자체를 막습니다.
     (구글·빙·네이버 Yeti 모두 * 와일드카드를 지원. ?q= 는 페이지에만 쓰므로 안전) */
  writeFile('robots.txt', `User-agent: *\nAllow: /\nDisallow: /*?q=\nDisallow: /*?route=\n\nSitemap: ${SITE_URL}/sitemap.xml\n`);

  if (site.adsensePublisherId) {
    writeFile('ads.txt', `google.com, ${site.adsensePublisherId.replace(/^ca-/, '')}, DIRECT, f08c47fec0942fa0\n`);
  }

  /* ---- PWA: 웹 매니페스트 + 서비스워커 ----------------------------------
     "홈 화면에 추가" 하면 앱처럼 전체화면으로 실행됩니다. 아이콘은
     static/assets/icons/ 에 있습니다. 서비스워커는 페이지를 네트워크
     우선으로 가져오므로(오프라인일 때만 캐시), 콘텐츠가 낡지 않습니다. */
  writeFile('manifest.webmanifest', JSON.stringify({
    name:             siteName('en'),
    short_name:       'K-Food Trip',
    description:      (I18N.en && I18N.en.siteDesc) || siteName('en'),
    start_url:        '/',
    scope:           '/',
    display:         'standalone',
    background_color: '#fbf6ee',
    theme_color:     '#b5442a',
    lang:            'ko',
    icons: [
      { src: '/assets/icons/icon-192.png',          sizes: '192x192', type: 'image/png', purpose: 'any'      },
      { src: '/assets/icons/icon-512.png',          sizes: '512x512', type: 'image/png', purpose: 'any'      },
      { src: '/assets/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
    ]
  }, null, 2) + '\n');

  writeFile('sw.js', [
    "/* 자동 생성 (build.js). 캐시 버전은 에셋 해시와 함께 올라갑니다. */",
    "const V = 'kft-" + ASSET_V + "';",
    "const OFFLINE = '/offline.html';",
    "self.addEventListener('install', function (e) {",
    "  e.waitUntil(caches.open(V).then(function (c) { return c.add(OFFLINE); })",
    "    .then(function () { return self.skipWaiting(); }));",
    "});",
    "self.addEventListener('activate', function (e) {",
    "  e.waitUntil(caches.keys().then(function (ks) {",
    "    return Promise.all(ks.map(function (k) { return k === V ? null : caches.delete(k); }));",
    "  }).then(function () { return self.clients.claim(); }));",
    "});",
    "self.addEventListener('fetch', function (e) {",
    "  var req = e.request;",
    "  if (req.method !== 'GET') return;",
    "  if (new URL(req.url).origin !== self.location.origin) return;",
    "  if (req.mode === 'navigate') {",
    "    e.respondWith(fetch(req).then(function (r) {",
    "      var cp = r.clone(); caches.open(V).then(function (c) { c.put(req, cp); }); return r;",
    "    }).catch(function () {",
    "      return caches.match(req).then(function (r) { return r || caches.match(OFFLINE); });",
    "    }));",
    "    return;",
    "  }",
    "  e.respondWith(caches.match(req).then(function (cached) {",
    "    var net = fetch(req).then(function (r) {",
    "      if (r && r.ok && r.type === 'basic') {",
    "        var cp = r.clone(); caches.open(V).then(function (c) { c.put(req, cp); });",
    "      }",
    "      return r;",
    "    }).catch(function () { return cached; });",
    "    return cached || net;",
    "  }));",
    "});",
    ""
  ].join('\n'));

  /* ---- RSS 피드 (언어별) ---- */
  writeRssFeeds(byLocale);

  /* ---- "저장한 곳" 줄이 쓰는 글 색인 (언어별 JSON) ---- */
  for (const l of LOCALES) {
    writeFile(`assets/saved-index-${l.code}.json`, savedIndexJSON(byLocale[l.code].posts, l.code));
  }

  copyDir(STATIC, DIST);

  /* ---- 요약 ---- */
  console.log('\n✅ 빌드 완료');
  for (const l of LOCALES) {
    const ps = byLocale[l.code].posts;
    const demo = ps.filter(p => DEMO_POSTS.has(p.slug)).length;
    console.log(`   [${l.code}] 글 ${ps.length}개 (실제 ${ps.length - demo} · 예시 ${demo}) · 문서 ${byLocale[l.code].pages.length}개`);
  }
  console.log(`   지역 ${site.regions.length}개 · 주소 ${urls.length}개`);

  if (warnings.length) {
    console.log('\n⚠ 건너뛴 파일');
    warnings.forEach(w => console.log('   · ' + w));
  }
  if (!site.supabase.url) console.log('\n⚠ Supabase 미설정 — 리액션 버튼이 표시되지 않습니다');
  if (!site.adsensePublisherId) console.log('⚠ 애드센스 미설정 — 광고 코드가 들어가지 않았습니다');
  if (SITE_URL.includes('example')) console.log('⚠ site.config.js 의 url 이 아직 예시 주소입니다');
}

module.exports = { markdown, parseFrontMatter, inline, escapeHtml, fill, baseOf };

if (require.main === module) build().catch(err => { console.error(err); process.exit(1); });
