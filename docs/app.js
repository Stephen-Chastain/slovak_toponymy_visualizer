// MapLibre 6.16.0, self-hosted in vendor/ (it loads vendor/maplibre-gl-worker.mjs itself)
import * as maplibregl from './vendor/maplibre-gl.mjs';

// ===========================================================================
// Settings:
// ===========================================================================
const DISTRICT   = 'bratislava';
const TILES_URL  = new URL(`data/${DISTRICT}.pmtiles`, location.href).href;
const POPUPS_URL = new URL(`data/${DISTRICT}_popups.json`, location.href).href;
const CATEGORIES_URL = new URL('data/categories.json', location.href).href;   // written by 09_export.sql

// Dark basemap: free, no API key. Only its water, buildings and place labels
// are kept (see HIDE_BASEMAP); every street line and street label is ours.
const BASEMAP = 'https://tiles.openfreemap.org/styles/dark';
const HIDE_BASEMAP = ['transportation', 'transportation_name'];   // OpenMapTiles layer names

// Categories come from your category sheet via data/categories.json.
// Each entry: [code, SK label, EN label, colour]. Edit them in Sheets, not here.
let CATEGORIES = [];
const FALLBACK = ['uncategorized', 'Nezaradené', 'Not categorised', '#5a5a5a']; // used when a street has no category

// ===========================================================================
// Data and state
// ===========================================================================
const active = new Set();                             // categories switched on (filled once categories load)
const popups = new Map();                             // feature_id -> card record
let hoveredId = null;
let selectedId = null;
let selectedProps = null;

fetch(POPUPS_URL)
  .then(r => (r.ok ? r.json() : []))
  .then(rows => { rows.forEach(r => popups.set(r.feature_id, r)); if (selectedId) renderCard(); })
  .catch(err => console.warn('Card data not loaded:', err));

const categoriesLoaded = fetch(CATEGORIES_URL)
  .then(r => (r.ok ? r.json() : []))
  .catch(err => { console.warn('Category list not loaded:', err); return []; })
  .then(rows => {
    CATEGORIES = rows.map(r => [r.category, r.label_sk, r.label_en, r.color]);
    if (!CATEGORIES.some(c => c[0] === FALLBACK[0])) CATEGORIES.push(FALLBACK);
    CATEGORIES.forEach(c => active.add(c[0]));
    renderLegend();
  });

// ===========================================================================
// Map and layers
// ===========================================================================
const protocol = new pmtiles.Protocol();
maplibregl.addProtocol('pmtiles', protocol.tile);

const map = new maplibregl.Map({
  container: 'map',
  style: BASEMAP,
  center: [17.1077, 48.1440],
  zoom: 15,
  minZoom: 11,
  maxZoom: 19,
  hash: true,                 // the URL keeps the current view, handy for sharing
});
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-left');

// ---- Banner: the arrow button collapses it to just the title ---------------
// The choice is remembered in this browser only; if storage is blocked it simply starts open.
const bannerToggle = document.getElementById('banner-toggle');
function setBanner(open) {
  bannerToggle.setAttribute('aria-expanded', String(open));
  document.getElementById('banner-more').hidden = !open;
  map.resize();                                   // the map area changes height
  try { localStorage.setItem('bannerOpen', open ? '1' : '0'); } catch {}
}
bannerToggle.addEventListener('click', () =>
  setBanner(bannerToggle.getAttribute('aria-expanded') !== 'true'));
try { if (localStorage.getItem('bannerOpen') === '0') setBanner(false); } catch {}

// ---- Contact button ---------------------------------------------------------
// The address is only assembled when someone clicks, so it never appears as text
// in the page for address-harvesting bots to find.
const CONTACT = ['stephen.g.chastain', 'pm.me'];
for (const b of document.querySelectorAll('#banner .contact')) {
  b.addEventListener('click', () => {
    location.href = 'mailto:' + CONTACT.join('@') + '?subject=' + encodeURIComponent('Slovak Toponymy Visualizer');
  });
}

const SRC = { source: 'streets', 'source-layer': 'streets' };   // for layer definitions
const FS  = { source: 'streets', sourceLayer: 'streets' };      // for setFeatureState()
const isLine = ['in', ['geometry-type'], ['literal', ['LineString', 'MultiLineString']]];
const isArea = ['in', ['geometry-type'], ['literal', ['Polygon', 'MultiPolygon']]];
const colour = () => ['match', ['get', 'category'], ...CATEGORIES.flatMap(c => [c[0], c[3]]), FALLBACK[3]];  // built after categories load
const inActive = () => ['in', ['get', 'category'], ['literal', [...active]]];
const hovered  = ['boolean', ['feature-state', 'hover'], false];
const selected = ['boolean', ['feature-state', 'selected'], false];
const byZoom = (a, b, c) => ['interpolate', ['linear'], ['zoom'], 12, a, 15, b, 18, c];

const mapLoaded = new Promise(resolve => map.once('load', resolve));
Promise.all([mapLoaded, categoriesLoaded]).then(() => {   // waits for both the map and the category list
  for (const layer of map.getStyle().layers) {
    if (HIDE_BASEMAP.includes(layer['source-layer'])) map.setLayoutProperty(layer.id, 'visibility', 'none');
  }
  // Our shapes go under the basemap's remaining labels (district and place names).
  const beforeId = map.getStyle().layers.find(l => l.type === 'symbol')?.id;

  map.addSource('streets', {
    type: 'vector',
    url: `pmtiles://${TILES_URL}`,
    promoteId: 'feature_id',      // lets hover/selection address a whole street at once
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · ' +
                 '<a href="https://www.wikidata.org">Wikidata</a>',
  });

  // Squares and other areas
  map.addLayer({ id: 'areas', type: 'fill', ...SRC, filter: ['all', isArea, inActive()],
    paint: { 'fill-color': colour(),
             'fill-opacity': ['case', selected, 0.7, hovered, 0.55, 0.35] } }, beforeId);

  // White halo under a street when hovered or selected
  map.addLayer({ id: 'halo', type: 'line', ...SRC, filter: ['all', isLine, inActive()],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#ffffff', 'line-width': byZoom(4, 7, 14),
             'line-opacity': ['case', selected, 1, hovered, 0.55, 0] } }, beforeId);

  // The coloured streets
  map.addLayer({ id: 'lines', type: 'line', ...SRC, filter: ['all', isLine, inActive()],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': colour(), 'line-width': byZoom(1, 2.5, 7) } }, beforeId);

  // Invisible wide line so thin streets are easy to hover, click or tap
  map.addLayer({ id: 'hit', type: 'line', ...SRC, filter: ['all', isLine, inActive()],
    paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 16 } });

  // Name labels: along each street, centred in each square. MapLibre drops
  // labels that would overlap, so the map never clutters.
  if (map.getStyle().glyphs) {
    // Reuse the basemap's own label font, so the glyphs are guaranteed to exist.
    const baseFonts = map.getStyle().layers
      .map(l => l.layout?.['text-font'])
      .filter(f => Array.isArray(f) && f.length && f.every(x => typeof x === 'string'));
    const LABEL_FONT = baseFonts.find(f => f.some(x => /Regular/.test(x))) || baseFonts[0] || ['Noto Sans Regular'];
    const AREA_FONT = baseFonts.find(f => f.some(x => /Italic/.test(x))) || LABEL_FONT;   // squares in italics if available
    const labelLayout = {
      'text-field': ['get', 'name'],
      'text-font': LABEL_FONT,
      'text-size': ['interpolate', ['linear'], ['zoom'], 14, 10, 17, 13, 19, 15],
      'text-padding': 4,
    };
    const labelPaint = { 'text-color': '#e6e6e6', 'text-halo-color': '#000', 'text-halo-width': 1.4 };
    map.addLayer({ id: 'labels-line', type: 'symbol', ...SRC, minzoom: 14, filter: ['all', isLine, inActive()],
      layout: { ...labelLayout, 'symbol-placement': 'line', 'text-max-angle': 30 }, paint: labelPaint });
    map.addLayer({ id: 'labels-area', type: 'symbol', ...SRC, minzoom: 14, filter: ['all', isArea, inActive()],
      layout: { ...labelLayout, 'text-font': AREA_FONT }, paint: labelPaint });
  }
});

// ---- Hover ----------------------------------------------------------------
function setHover(id) {
  if (hoveredId === id) return;
  if (hoveredId !== null) map.setFeatureState({ ...FS, id: hoveredId }, { hover: false });
  hoveredId = id;
  if (id !== null) map.setFeatureState({ ...FS, id }, { hover: true });
  map.getCanvas().style.cursor = id !== null ? 'pointer' : '';
}

const pickFeature = point =>
  map.getLayer('hit') ? map.queryRenderedFeatures(point, { layers: ['hit', 'areas'] })[0] : undefined;

map.on('mousemove', e => setHover(pickFeature(e.point)?.id ?? null));
map.on('mouseout', () => setHover(null));

// ---- Click ----------------------------------------------------------------
map.on('click', e => {
  const f = pickFeature(e.point);
  f ? select(f.id, f.properties) : closeCard();
});

function select(id, props) {
  if (selectedId !== null) map.setFeatureState({ ...FS, id: selectedId }, { selected: false });
  selectedId = id;
  selectedProps = props;
  map.setFeatureState({ ...FS, id }, { selected: true });
  renderCard();
}

function closeCard() {
  if (selectedId !== null) map.setFeatureState({ ...FS, id: selectedId }, { selected: false });
  selectedId = null;
  selectedProps = null;
  document.getElementById('card').hidden = true;
}

document.getElementById('close').addEventListener('click', closeCard);
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeCard(); });

// ===========================================================================
// Card: photo, name, small SK | EN table, then both blurbs
// ===========================================================================
const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text) n.textContent = text;
  if (cls) n.className = cls;
  return n;
};

function link(url, text) {
  // Only plain web links: blocks javascript:/data: URLs coming from data or the Commons API
  if (!url || !/^https?:\/\//i.test(url)) return el('span', url ? text : '–');
  const a = el('a', text);
  a.href = url; a.target = '_blank'; a.rel = 'noopener';
  return a;
}

// Words that differ per language area of the card
const LANG = {
  en: { namedAfter: 'NAMED AFTER', category: 'Category', missing: 'No description yet.',
        wiki: 'Wikipedia (English) ↗', catIndex: 2 },
  sk: { namedAfter: 'POMENOVANÁ PO', category: 'Kategória', missing: 'Popis zatiaľ chýba.',
        wiki: 'Wikipédia (slovenská) ↗', catIndex: 1 },
};

// One language area: namesake as a centred subheader, category line, bold blurb, link
function languageArea(lang, rec, cat) {
  const t = LANG[lang];
  const box = document.getElementById(`c-${lang}`);
  box.replaceChildren();

  const label = rec[`label_${lang}`];
  if (label) box.append(el('p', t.namedAfter, 'caption'), el('p', label, 'namesake'));

  box.append(el('p', `${t.category}: ${cat[t.catIndex]}`));

  const body = rec[`description_${lang}`];
  box.append(el('p', body || t.missing, body ? 'blurb' : 'blurb missing'));

  // Context notes are written in English, so they sit in the English area
  if (lang === 'en' && rec.context) box.append(el('h3', 'CONTEXT'), el('p', rec.context));

  const wiki = rec[`wikipedia_${lang}`];
  if (wiki) {
    const p = el('p', null, 'wiki');
    p.append(link(wiki, t.wiki));
    box.append(p);
  }
}

// ---- Image credit from Wikimedia Commons ------------------------------------
// Shows a generic "Wikimedia Commons" credit straight away, then replaces it
// with the author and licence from the Commons API when that answers.
const creditCache = new Map();   // file name -> { artist, license, licenseUrl }

function commonsFileName(url) {
  const m = /Special:FilePath\/([^?#]+)/.exec(url || '');
  return m ? decodeURIComponent(m[1]).replace(/_/g, ' ') : null;
}

// Commons returns the author as HTML. Drop hidden copies (display:none), strip every tag,
// then let DOMParser decode entities like &amp; on what is left (plain text, nothing to run).
const toText = html => {
  const noTags = (html || '')
    .replace(/<(\w+)[^>]*display:\s*none[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ');
  return new DOMParser().parseFromString(noTags, 'text/html')
    .body.textContent.replace(/\s+/g, ' ').trim();
};

function fetchCredit(file) {
  if (creditCache.has(file)) return creditCache.get(file);
  const api = 'https://commons.wikimedia.org/w/api.php?action=query&format=json&formatversion=2' +
              '&prop=imageinfo&iiprop=extmetadata&iiextmetadatafilter=Artist|LicenseShortName|LicenseUrl' +
              '&origin=*&titles=' + encodeURIComponent('File:' + file);
  const p = fetch(api)
    .then(r => r.json())
    .then(j => {
      const md = j?.query?.pages?.[0]?.imageinfo?.[0]?.extmetadata || {};
      let artist = toText(md.Artist?.value);
      if (artist.length > 80) artist = artist.slice(0, 77) + '…';
      return { artist, license: toText(md.LicenseShortName?.value), licenseUrl: md.LicenseUrl?.value || '' };
    })
    .catch(() => null);
  creditCache.set(file, p);
  return p;
}

function renderCredit(imageUrl) {
  const box = document.getElementById('c-credit');
  box.replaceChildren();
  if (!imageUrl) return;
  const file = commonsFileName(imageUrl);
  const page = file ? 'https://commons.wikimedia.org/wiki/' + encodeURIComponent('File:' + file.replace(/ /g, '_'))
                    : imageUrl;
  box.append('Image: ', link(page, 'Wikimedia Commons'));
  if (!file) return;

  fetchCredit(file).then(c => {
    // Only update if the same image is still showing and the API gave something useful
    if (!c || (!c.artist && !c.license) || document.getElementById('c-img').dataset.src !== imageUrl) return;
    box.replaceChildren('Image: ');
    if (c.artist) box.append(c.artist, ' · ');
    if (c.license) box.append(c.licenseUrl ? link(c.licenseUrl, c.license) : c.license, ' · ');
    box.append(link(page, 'Wikimedia Commons'));
  });
}

function renderCard() {
  if (!selectedId) return;
  const rec = popups.get(selectedId) || {};
  const $ = id => document.getElementById(id);

  // Photo
  const img = $('c-img');
  if (rec.image_url) {
    let src = rec.image_url.replace(/^http:\/\//, 'https://');   // Wikidata gives http:// links
    if (src.includes('Special:FilePath') && !src.includes('?')) src += '?width=720';  // Commons thumbnail
    img.src = src; img.alt = rec.label_en || rec.label_sk || ''; img.hidden = false;
    img.dataset.src = rec.image_url;
  } else {
    img.removeAttribute('src'); img.hidden = true;
    delete img.dataset.src;
  }
  renderCredit(rec.image_url);

  // Name: official street names stay Slovak
  $('c-name').textContent = rec.name || selectedProps?.name || '';
  const cat = CATEGORIES.find(c => c[0] === (rec.category || selectedProps?.category)) || FALLBACK;
  $('c-name').style.borderBottomColor = cat[3];   // header underline in the street's category colour

  // English area on top, Slovak area below
  languageArea('en', rec, cat);
  languageArea('sk', rec, cat);

  $('card').hidden = false;
}

// ===========================================================================
// Legend doubles as the category filter
// ===========================================================================
function renderLegend() {
  const box = document.getElementById('legend');
  box.replaceChildren();
  for (const [code, sk, en, col] of CATEGORIES) {
    const b = el('button');
    b.type = 'button';
    b.setAttribute('aria-pressed', active.has(code));
    const sw = el('span');
    sw.className = 'swatch';
    sw.style.background = col;
    b.append(sw, `${en} / ${sk}`);
    b.addEventListener('click', () => {
      active.has(code) ? active.delete(code) : active.add(code);
      applyFilters();
      renderLegend();
    });
    box.append(b);
  }
}

function applyFilters() {
  if (!map.getLayer('lines')) return;
  for (const id of ['halo', 'lines', 'hit', 'labels-line']) {
    if (map.getLayer(id)) map.setFilter(id, ['all', isLine, inActive()]);
  }
  for (const id of ['areas', 'labels-area']) {
    if (map.getLayer(id)) map.setFilter(id, ['all', isArea, inActive()]);
  }
}

renderLegend();
