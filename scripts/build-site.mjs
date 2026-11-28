// Rebuilds Ebony Grace's site from data.json and content/posts/*.json.
// Same shape as Regina's builder: the admin console publishes data.json, Blog
// Desk publishes content/posts/*.json, and the GitHub Action runs this.
//
// Never touches read-chapter-one.html. That page is the subscriber gift, it is
// gated by its own access token, and it is deliberately excluded from the
// sitemap and disallowed in robots.txt.

import fs from 'node:fs';
import path from 'node:path';
import { md } from './md.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SITE = 'https://ebonygraceauthor.com';
const AUTHOR = 'Ebony Grace';
const TAGLINE = 'Contemporary Black romance. Grown love. Extraordinary happily ever afters.';
const READER = '/read-chapter-one.html';

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const write = (rel, content) => {
  const f = path.join(ROOT, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, content);
};

const data = JSON.parse(read('data.json'));
const DESC = fs.existsSync(path.join(ROOT, 'content/descriptions.json'))
  ? JSON.parse(read('content/descriptions.json')) : {};
const bookDesc = DESC.books || {};
const copy = data.copy || {};
const profile = data.profile || {};
const socials = data.socials || {};

const NEWSLETTER = read('scripts/newsletter-block.html');
const PAGE_SCRIPT = read('scripts/page-script.html');

// ---------- helpers ----------
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const slugify = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/&/g, ' and ').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'book';
const isoDate = (d) => {
  d = String(d || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(d)) return d.slice(0, 10);
  const us = d.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return us ? `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}` : '';
};
const fmt = (d, o = { month: 'long', day: 'numeric', year: 'numeric' }) =>
  (d ? new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { ...o, timeZone: 'UTC' }) : '');
const short = (d) => fmt(d, { month: 'short', day: 'numeric', year: 'numeric' });
const paras = (t, cls = '') => String(t || '').replace(/\\n/g, '\n').split(/\n+/)
  .map((x) => x.trim()).filter(Boolean)
  .map((x) => `<p${cls ? ` class="${cls}"` : ''}>${esc(x)}</p>`).join('');
const snippet = (t, n = 155) => {
  t = String(t || '').replace(/\s+/g, ' ').trim();
  if (t.length <= n) return t;
  t = t.slice(0, n);
  return t.slice(0, t.lastIndexOf(' ')).replace(/[,;:\-–—]+$/, '') + '…';
};
const abs = (u) => (/^https?:/.test(u || '') ? u : SITE + (u || ''));
const local = (u) => ((u || '').startsWith(SITE) ? u.slice(SITE.length) : (u || ''));
const thumb = (u) => {
  const m = /^\/images\/([^/]+\.(jpe?g|png|webp))$/i.exec(u || '');
  return m && fs.existsSync(path.join(ROOT, 'images/thumbs', m[1])) ? '/images/thumbs/' + m[1] : u;
};
const amazon = (u) => (/^https?:\/\//i.test(u || '') ? u : '');
// content/descriptions.json is keyed by book id or title and may hold either a
// plain string or { tagline, teaser, blurb, contentNote }.
const descFor = (b) => {
  const d = bookDesc[b.id] ?? bookDesc[b.title];
  if (!d) return {};
  return typeof d === 'string' ? { blurb: d } : d;
};
const today = new Date().toISOString().slice(0, 10);

// ---------- books ----------
const used = new Set();
const books = (data.catalog || []).filter((b) => b && b.title).map((b) => {
  let slug = slugify(b.title);
  while (used.has(slug)) slug += '-2';
  used.add(slug);
  const date = isoDate(b.publishDate);
  const d = descFor(b);
  return {
    ...b,
    slug,
    date,
    url: `/books/${slug}/`,
    released: !!date && date <= today,
    cover: local(b.coverUrl) || '',
    series: b.series || '',
    order: b.seriesOrder || 0,
    tagline: d.tagline || b.tagline || '',
    contentNote: d.contentNote || b.contentNote || '',
    description: d.blurb || d.teaser || b.description || ''
  };
});
const seriesLine = (b) => (b.series ? `${b.series}${b.order ? ', Book ' + b.order : ''}` : 'Standalone');
const statusPill = (b) => (b.released
  ? '<span class="pill now">Available now</span>'
  : `<span class="pill">Coming ${esc(short(b.date))}</span>`);

const released = books.filter((b) => b.released).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
const upcoming = books.filter((b) => !b.released).sort((a, b) => a.date.localeCompare(b.date));
const featured = books.find((b) => b.isFeatured) || released[0] || upcoming[0] || null;

// ---------- blog posts ----------
const POSTS_DIR = path.join(ROOT, 'content/posts');
const posts = (fs.existsSync(POSTS_DIR) ? fs.readdirSync(POSTS_DIR) : [])
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(fs.readFileSync(path.join(POSTS_DIR, f), 'utf8')))
  .filter((p) => p && p.title && p.status !== 'draft' && isoDate(p.date) <= today)
  .map((p) => ({ ...p, date: isoDate(p.date), slug: p.slug || slugify(p.title), url: `/blog/${p.slug || slugify(p.title)}/` }))
  .sort((a, b) => b.date.localeCompare(a.date));

// ---------- author photo from the admin (data: URL) ----------
if (/^data:image\/(png|jpe?g|webp);base64,/i.test(profile.photoUrl || '')) {
  const m = /^data:image\/(png|jpe?g|webp);base64,(.+)$/i.exec(profile.photoUrl);
  const ext = m[1].toLowerCase().replace('jpeg', 'jpg');
  write(`assets/author-photo.${ext}`, Buffer.from(m[2], 'base64'));
  profile.photoUrl = `/assets/author-photo.${ext}`;
}

// ---------- shared chrome ----------
const person = {
  '@type': 'Person', name: AUTHOR, url: SITE + '/',
  description: 'Author of contemporary Black romance celebrating love after fifty.',
  jobTitle: 'Author',
  ...(Object.values(socials).filter((u) => /^https?:\/\//.test(u || '')).length
    ? { sameAs: Object.values(socials).filter((u) => /^https?:\/\//.test(u || '')) } : {})
};

const NAV = [['/', 'Home', 'home'], ['/books/', 'Books', 'books'], ['/#about', 'About', ''],
  ['/blog/', 'Blog', 'blog'], ['/#newsletter', 'Newsletter', ''], ['/#connect', 'Contact', '']];

const header = (current) => `<a class="skip-link" href="#main">Skip to content</a>
<header class="site-head">
  <div class="head-inner">
    <a class="wordmark" href="/">Ebony Grace</a>
    <button class="nav-toggle" type="button" aria-expanded="false" aria-controls="nav-wrap" aria-label="Menu">&#9776;</button>
    <div class="nav-wrap" id="nav-wrap">
      <nav class="site-nav" aria-label="Main"><ul>${NAV.map(([h, l, k]) =>
        `<li><a href="${h}"${k && k === current ? ' aria-current="page"' : ''}>${l}</a></li>`).join('')}</ul></nav>
      <a class="nav-cta" href="/#newsletter">Join Grown &amp; Grace</a>
    </div>
  </div>
</header>`;

// Social buttons render only for links that actually exist, so nothing is
// fabricated while Ebony has no accounts.
const SOCIAL_LABELS = { amazon: 'Amazon Author Page', goodreads: 'Goodreads', facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok' };
const socialLinks = Object.keys(SOCIAL_LABELS).filter((k) => /^https?:\/\/[^/]+\/.+/.test(socials[k] || ''));

const FOOTER = `<footer>
  <img class="foot-logo" src="/assets/logo.png" alt="">
  <p class="foot-brand">Ebony Grace</p>
  <p class="foot-tag">${esc(TAGLINE)}</p>
  <nav class="foot-nav" aria-label="Footer"><a href="/">Home</a><a href="/books/">Books</a><a href="/#about">About</a><a href="/#newsletter">Grown &amp; Grace</a><a href="/#connect">Contact</a><a href="/privacy.html">Privacy Policy</a>${
    socialLinks.map((k) => `<a href="${esc(socials[k])}" target="_blank" rel="noopener">${SOCIAL_LABELS[k]}</a>`).join('')}</nav>
  <p class="foot-copy">&copy; <span id="yr">2026</span> Ebony Grace. All rights reserved.</p>
</footer>`;

const COUNTDOWN = `<script>(function(){var els=document.querySelectorAll('.cd[data-release]');if(!els.length)return;function p(n){return n<10?'0'+n:''+n}function u(n,l){return '<span class="cd-u"><b>'+n+'</b><i>'+l+'</i></span>'}function tick(){els.forEach(function(el){var d=new Date(el.dataset.release).getTime()-Date.now();if(d<=0){el.innerHTML='<span class="cd-now">Available now!</span>';return}el.innerHTML=u(Math.floor(d/864e5),'days')+u(p(Math.floor(d%864e5/36e5)),'hrs')+u(p(Math.floor(d%36e5/6e4)),'min')+u(p(Math.floor(d%6e4/1e3)),'sec')})}tick();setInterval(tick,1000)})();</script>`;

const head = ({ title, description, canonical, image, jsonld = [], type = 'website', noindex = false }) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${SITE}${canonical}">${noindex ? '\n<meta name="robots" content="noindex">' : ''}
<meta property="og:type" content="${type}">
<meta property="og:site_name" content="${AUTHOR}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${SITE}${canonical}">
<meta property="og:image" content="${esc(abs(image || '/assets/banner.jpg'))}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/assets/logo.png">${posts.length ? `\n<link rel="alternate" type="application/rss+xml" title="Ebony Grace Blog" href="${SITE}/blog/feed.xml">` : ''}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,400;0,500;0,600;1,400&family=Lora:ital,wght@0,400;0,500;1,400&family=Montserrat:wght@400;500;600&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/assets/site.css">
${jsonld.map((j) => `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', ...j }).replace(/</g, '\\u003c')}</script>`).join('\n')}
</head>
<body>
`;

const inner = (opts, current, body) => head(opts) + header(current) + '\n<main id="main">\n' + body
  + '\n</main>\n' + FOOTER + PAGE_SCRIPT + COUNTDOWN
  + '\n</body>\n</html>\n';

const card = (b) => `<a class="card" href="${b.url}"><img src="${esc(thumb(b.cover))}" alt="${esc(b.title)} by Ebony Grace, book cover" loading="lazy" width="400" height="640">${statusPill(b)}<span class="t">${esc(b.title)}</span><span class="m">${esc(seriesLine(b))}</span></a>`;

// ---------- homepage sections ----------
const featuredHtml = featured ? `<section id="books">
  <div class="section-inner featured-grid">
    <a href="${featured.url}"><img class="featured-cover" src="${esc(featured.cover)}" alt="${esc(featured.title)} by Ebony Grace, book cover" width="640" height="1024"></a>
    <div class="featured-text">
      <p class="section-label">${featured.released ? 'Out now' : 'The debut novel'}</p>
      <h2 class="section-title">${esc(featured.title)}</h2>
      <p class="featured-series">${esc(seriesLine(featured))}</p>
      <div class="section-divider"></div>
      ${paras(featured.description, 'blurb')}
      ${featured.released ? '' : `<div class="cd" data-release="${featured.date}T00:00:00"></div>
      <p class="section-label" style="margin-top:14px">Coming ${esc(fmt(featured.date))}</p>`}
      <div class="featured-actions">
        ${amazon(featured.amazonUrl) ? `<a class="btn-solid" href="${esc(featured.amazonUrl)}" target="_blank" rel="noopener" data-ev="preorder_click">${featured.released ? 'Buy on Amazon' : 'Preorder on Amazon'}</a>` : ''}
        <a class="btn-line" href="/#newsletter">Get Chapter One Free</a>
        <a class="link-more" href="${featured.url}">More about ${esc(featured.title)} &rarr;</a>
      </div>
      ${(featured.contentNote || copy.contentNote) ? `<p class="content-note">${esc(featured.contentNote || copy.contentNote)}</p>` : ''}
    </div>
  </div>
</section>` : '';

const bioParas = String(profile.bio || '').replace(/\\n/g, '\n').split(/\n\n+/).map((x) => x.trim()).filter(Boolean);
const aboutHtml = `<section id="about" class="tinted">
  <div class="section-inner">
    <div class="about-grid">
      <div class="about-portrait"><img src="${esc(local(profile.photoUrl) || '/assets/logo.png')}" alt="${profile.photoUrl ? 'Ebony Grace' : ''}"></div>
      <div class="about-text">
        <p class="section-label">About the author</p>
        <h2 class="section-title">Meet Ebony Grace</h2>
        <div class="section-divider"></div>
        ${bioParas.map((p) => `<p>${esc(p)}</p>`).join('\n        ')}
      </div>
    </div>
  </div>
</section>`;

const statementHtml = copy.statement ? `<section class="statement">
  <div class="section-inner"><p>${esc(copy.statement)}</p></div>
</section>` : '';

// Coming-soon cards carry no working titles and no covers. Only what is
// approved for the public: the month and a generic line.
const soon = (data.comingSoon || []).filter((c) => c && c.when);
const soonHtml = `<section id="coming-soon">
  <div class="section-inner centered">
    <p class="section-label">On the way</p>
    <h2 class="section-title">More love is coming</h2>
    <div class="section-divider"></div>
    ${copy.comingSoonIntro ? `<p class="lede" style="max-width:52ch;margin:0 auto 32px">${esc(copy.comingSoonIntro)}</p>` : ''}
    <div class="cards">
      ${upcoming.filter((b) => b !== featured).map(card).join('')}
      ${soon.map((c) => `<div class="soon-card"><p class="soon-when">${esc(c.when)}</p><p class="soon-what">${esc(c.what || 'A new Ebony Grace romance')}</p><span class="soon-tag">Coming soon</span></div>`).join('')}
    </div>
  </div>
</section>`;

const contactEmail = (profile.contactEmail || '').trim();
const connectHtml = (contactEmail || socialLinks.length) ? `<section id="connect" class="tinted">
  <div class="section-inner centered">
    <p class="section-label">Find me</p>
    <h2 class="section-title">Stay connected</h2>
    <div class="section-divider"></div>
    <p class="lede" style="max-width:48ch;margin:0 auto 24px">For reader correspondence, professional inquiries and opportunities to connect, Ebony would love to hear from you.</p>
    ${contactEmail ? `<p><a class="contact-mail" href="mailto:${esc(contactEmail)}">${esc(contactEmail)}</a></p>` : ''}
    ${socialLinks.length ? `<div class="connect-links">${socialLinks.map((k) => `<a class="connect-btn" href="${esc(socials[k])}" target="_blank" rel="noopener" data-ev="social_link_click">${SOCIAL_LABELS[k]}</a>`).join('')}</div>` : ''}
  </div>
</section>` : '';

const blogHomeHtml = `<section id="blog">
  <div class="section-inner centered">
    <p class="section-label">From the blog</p>
    <h2 class="section-title">Notes from Ebony</h2>
    <div class="section-divider"></div>
    ${posts.length
      ? `<div class="post-list" style="text-align:left">${posts.slice(0, 3).map(postCardFn).join('')}</div>
         ${posts.length > 3 ? '<p style="margin-top:32px"><a class="btn-line" href="/blog/">All posts</a></p>' : ''}`
      : `<div class="blog-empty"><p>The first note is on its way: letters about love, womanhood, desire and the beauty of growing older.</p><p><a class="btn-line" href="/#newsletter">Get them in your inbox</a></p></div>`}
  </div>
</section>`;

function postCardFn(p) {
  return `<a class="post-card" href="${p.url}">${p.cover ? `<span class="pc-img"><img src="${esc(p.cover)}" alt="" loading="lazy"></span>` : ''}<span class="pc-body"><span class="pc-date">${esc(fmt(p.date))}</span><span class="pc-title">${esc(p.title)}</span><span class="pc-ex">${esc(snippet(p.excerpt, 120))}</span><span class="link-more">Read more &rarr;</span></span></a>`;
}

// ---------- homepage ----------
const home = head({
  title: 'Ebony Grace | Contemporary Black Romance After Fifty',
  description: 'Discover Ebony Grace, author of contemporary Black romance celebrating love, desire and relationships after fifty. Preorder The Gentleman and join Grown & Grace for an exclusive first chapter.',
  canonical: '/', image: '/assets/banner.jpg',
  jsonld: [person, { '@type': 'WebSite', name: AUTHOR, url: SITE + '/' },
    ...(featured ? [{
      '@type': 'Book', name: featured.title, url: SITE + featured.url, author: person,
      image: abs(featured.cover), inLanguage: 'en',
      ...(featured.description ? { description: snippet(featured.description, 300) } : {}),
      ...(featured.date ? { datePublished: featured.date } : {}),
      ...(amazon(featured.amazonUrl) ? { sameAs: featured.amazonUrl } : {}),
      ...(featured.series ? { isPartOf: { '@type': 'BookSeries', name: featured.series }, ...(featured.order ? { position: featured.order } : {}) } : {})
    }] : [])]
}) + header('home') + `
<main id="main">

<div class="hero-banner"><img src="/assets/banner.jpg" alt="Ebony Grace, author" loading="eager" width="2000" height="666"></div>

<div class="hero-intro">
  <p class="eyebrow">Contemporary Black romance</p>
  <h1>${esc(copy.heroHeadline || 'Some things get better with age.')}</h1>
  <p class="promise">${esc(copy.heroSupport || '')}</p>
  <div class="ctas">
    <a class="btn-solid" href="#books">Discover The Gentleman</a>
    <a class="btn-line" href="#newsletter">Join Grown &amp; Grace</a>
  </div>
</div>

${featuredHtml}
${aboutHtml}
${statementHtml}
${NEWSLETTER}
${soonHtml}
${blogHomeHtml}
${connectHtml}

</main>
` + FOOTER + PAGE_SCRIPT + COUNTDOWN
  + '\n</body>\n</html>\n';
write('index.html', home);

// ---------- /books/ ----------
write('books/index.html', inner({
  title: 'Books by Ebony Grace | Contemporary Black Romance After Fifty',
  description: `Every book by Ebony Grace: contemporary Black romance about love, desire and relationships after fifty, with release dates.`,
  canonical: '/books/', image: featured?.cover,
  jsonld: [{ '@type': 'CollectionPage', name: 'Books by Ebony Grace', url: SITE + '/books/', author: person,
    mainEntity: { '@type': 'ItemList', numberOfItems: books.length, itemListElement: books.map((b, i) => ({ '@type': 'ListItem', position: i + 1, url: SITE + b.url, name: b.title })) } }]
}, 'books', `<div class="page">
  <p class="crumbs"><a href="/">Home</a> / Books</p>
  <h1>Books by Ebony Grace</h1>
  <p class="lede">Contemporary Black romance about grown people who know exactly what they want.</p>
  <div class="cards" style="margin-top:34px">${books.map(card).join('')}</div>
</div>`));

// ---------- /books/<slug>/ ----------
for (const b of books) {
  const buy = amazon(b.amazonUrl);
  write(`books/${b.slug}/index.html`, inner({
    title: `${b.title}${b.series ? ` (${b.series}${b.order ? ', Book ' + b.order : ''})` : ''} by Ebony Grace`,
    description: b.description ? snippet(b.description) : `${b.title} by Ebony Grace, ${seriesLine(b)}. ${b.released ? 'Available now' : 'Coming ' + fmt(b.date)} on Amazon.`,
    canonical: b.url, image: b.cover,
    jsonld: [{ '@type': 'Book', name: b.title, url: SITE + b.url, author: person, image: abs(b.cover), inLanguage: 'en',
      ...(b.description ? { description: snippet(b.description, 300) } : {}),
      ...(b.date ? { datePublished: b.date } : {}),
      ...(buy ? { sameAs: buy } : {}),
      ...(b.series ? { isPartOf: { '@type': 'BookSeries', name: b.series }, ...(b.order ? { position: b.order } : {}) } : {}) }]
  }, 'books', `<div class="page">
  <p class="crumbs"><a href="/">Home</a> / <a href="/books/">Books</a> / ${esc(b.title)}</p>
  <div class="book-detail">
    <img class="cover" src="${esc(b.cover)}" alt="${esc(b.title)} by Ebony Grace, book cover" width="640" height="1024">
    <div class="book-info">
      ${statusPill(b)}
      <h1 style="margin-top:12px">${esc(b.title)}</h1>
      <p class="featured-series">by Ebony Grace${b.series ? ` &middot; ${esc(seriesLine(b))}` : ''}</p>
      ${b.released ? '' : `<div class="cd" data-release="${b.date}T00:00:00"></div>`}
      ${b.description ? `<div class="synopsis">${paras(b.description)}</div>` : ''}
      <dl class="facts">
        <dt>Series</dt><dd>${b.series ? esc(seriesLine(b)) : 'Standalone'}</dd>
        ${b.date ? `<dt>${b.released ? 'Published' : 'Release date'}</dt><dd>${esc(fmt(b.date))}</dd>` : ''}
        ${b.genre ? `<dt>Genre</dt><dd>${esc(b.genre)}</dd>` : ''}
      </dl>
      ${(b.contentNote || copy.contentNote) ? `<p class="content-note">${esc(b.contentNote || copy.contentNote)}</p>` : ''}
      <div class="featured-actions">
        ${buy ? `<a class="btn-solid" href="${esc(buy)}" target="_blank" rel="noopener" data-ev="preorder_click">${b.released ? 'Buy on Amazon' : 'Preorder on Amazon'}</a>` : ''}
        <a class="btn-line" href="/#newsletter">Get Chapter One Free</a>
      </div>
    </div>
  </div>
</div>`));
}

// ---------- /blog/ ----------
const norm = (t) => String(t).replace(/[*#_\s]+/g, ' ').trim().toLowerCase();
const dropTitle = (body, title) => {
  const parts = String(body || '').replace(/\r\n?/g, '\n').split(/\n{2,}/);
  return parts.length > 1 && norm(parts[0]) === norm(title) ? parts.slice(1).join('\n\n') : body;
};
fs.rmSync(path.join(ROOT, 'blog'), { recursive: true, force: true });
{
  const PER = 3;
  const pageCount = Math.max(1, Math.ceil(posts.length / PER));
  for (let n = 1; n <= pageCount; n++) {
    const url = n === 1 ? '/blog/' : `/blog/page/${n}/`;
    const slice = posts.slice((n - 1) * PER, n * PER);
    const pager = pageCount > 1 ? `<nav class="pager" aria-label="More posts">${n > 1 ? `<a class="link-more" href="${n === 2 ? '/blog/' : `/blog/page/${n - 1}/`}">&larr; Newer posts</a>` : '<span></span>'}<span class="pager-n">Page ${n} of ${pageCount}</span>${n < pageCount ? `<a class="link-more" href="/blog/page/${n + 1}/">Older posts &rarr;</a>` : '<span></span>'}</nav>` : '';
    write(url.slice(1) + 'index.html', inner({
      title: n === 1 ? 'Blog | Ebony Grace' : `Blog, page ${n} | Ebony Grace`,
      description: 'Letters from Ebony Grace about love, womanhood, desire and the beauty of growing older.',
      canonical: url, image: slice.find((p) => p.cover)?.cover, noindex: !posts.length,
      jsonld: [{ '@type': 'Blog', name: 'Ebony Grace Blog', url: SITE + '/blog/', author: person,
        blogPost: slice.map((p) => ({ '@type': 'BlogPosting', headline: p.title, url: SITE + p.url, datePublished: p.date })) }]
    }, 'blog', `<div class="page">
  <p class="crumbs"><a href="/">Home</a> / ${n === 1 ? 'Blog' : `<a href="/blog/">Blog</a> / Page ${n}`}</p>
  <h1>Notes from Ebony</h1>
  ${n === 1 ? '<p class="lede">Letters about love, womanhood, desire and the beauty of growing older.</p>' : ''}
  ${slice.length ? `<div class="post-list" style="margin-top:32px">${slice.map(postCardFn).join('')}</div>` : '<div class="blog-empty"><p>The first note is on its way.</p><p><a class="btn-line" href="/#newsletter">Get it in your inbox</a></p></div>'}
  ${pager}
</div>`));
  }
  for (const p of posts) {
    const book = p.bookId ? books.find((b) => b.id === p.bookId) : null;
    const more = posts.filter((x) => x !== p).slice(0, 2);
    write(`blog/${p.slug}/index.html`, inner({
      title: `${p.title} | Ebony Grace`, description: snippet(p.excerpt), canonical: p.url,
      image: p.cover || book?.cover, type: 'article',
      jsonld: [{ '@type': 'BlogPosting', headline: p.title, url: SITE + p.url, datePublished: p.date,
        ...(p.updated ? { dateModified: isoDate(p.updated) } : {}),
        description: snippet(p.excerpt, 300), author: person, publisher: person,
        ...(p.cover ? { image: abs(p.cover) } : {}), mainEntityOfPage: SITE + p.url }]
    }, 'blog', `<div class="page post">
  <p class="crumbs"><a href="/">Home</a> / <a href="/blog/">Blog</a> / ${esc(p.title)}</p>
  <article>
    <p class="post-date"><time datetime="${p.date}">${esc(fmt(p.date))}</time></p>
    <h1>${esc(p.title)}</h1>
    ${p.cover ? `<img class="post-cover" src="${esc(p.cover)}" alt="${esc(p.coverAlt || p.title)}">` : ''}
    <div class="post-body">${md(dropTitle(p.body, p.title))}</div>
  </article>
  ${book ? `<aside class="post-book" style="margin-top:40px"><p class="section-label">The book</p><h2 class="section-title"><a href="${book.url}">${esc(book.title)}</a></h2><p class="featured-series">${esc(seriesLine(book))} &middot; ${book.released ? 'Available now' : 'Coming ' + esc(fmt(book.date))}</p>${amazon(book.amazonUrl) ? `<a class="btn-solid" href="${esc(book.amazonUrl)}" target="_blank" rel="noopener">${book.released ? 'Buy on Amazon' : 'Preorder on Amazon'}</a>` : ''}</aside>` : ''}
  <p style="margin-top:36px">Want the next letter in your inbox? <a class="link-more" href="/#newsletter">Join Grown &amp; Grace &rarr;</a></p>
  ${more.length ? `<section class="post-more"><h2 class="section-title">More from the blog</h2><div class="post-list">${more.map(postCardFn).join('')}</div></section>` : ''}
</div>`));
  }
  if (posts.length) {
    const x = (t) => esc(t).replace(/&#39;/g, "'");
    write('blog/feed.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>Ebony Grace Blog</title><link>${SITE}/blog/</link><description>Letters from Ebony Grace</description>\n${posts.slice(0, 20).map((p) => `<item><title>${x(p.title)}</title><link>${SITE}${p.url}</link><guid>${SITE}${p.url}</guid><pubDate>${new Date(p.date + 'T12:00:00Z').toUTCString()}</pubDate><description>${x(p.excerpt)}</description></item>`).join('\n')}\n</channel></rss>\n`);
  }
}

// ---------- drop pages for books that were removed ----------
{
  const keep = new Set(books.map((b) => b.slug));
  const base = path.join(ROOT, 'books');
  if (fs.existsSync(base)) {
    for (const name of fs.readdirSync(base)) {
      const p = path.join(base, name);
      if (fs.statSync(p).isDirectory() && !keep.has(name)) fs.rmSync(p, { recursive: true });
    }
  }
}

// ---------- sitemap + robots ----------
// The subscriber reader is deliberately absent from both.
const urls = ['/', '/books/', ...books.map((b) => b.url),
  ...(posts.length ? ['/blog/', ...Array.from({ length: Math.ceil(posts.length / 3) - 1 }, (_, i) => `/blog/page/${i + 2}/`), ...posts.map((p) => p.url)] : []),
  '/privacy.html'];
write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${SITE}${u}</loc></url>`).join('\n')}\n</urlset>\n`);
write('robots.txt', `User-agent: *\nAllow: /\nDisallow: ${READER}\n\nSitemap: ${SITE}/sitemap.xml\n`);

console.log(`Built homepage, /books/, ${books.length} book page(s), ${posts.length} blog post(s), sitemap (${urls.length} URLs).`);
