import { dist, findRoutes, sample } from './routes.js';
import { findPlace, walkingRoute } from './services.js';

const L = window.L;
const $ = (id) => document.getElementById(id);
const COLORS = ['#d9400f', '#1257c9', '#8a1fa8'];
const OPTIONS = ['shape', 'direction', 'surface', 'lights'];

const map = L.map('map', { zoomControl: false }).setView([52.1, 5.3], 7);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · <a href="https://brouter.de">BRouter</a>',
}).addTo(map);

const points = { start: null, end: null };
const markers = {};
let search = 0; // the newest search; older ones stop and are ignored
let shown = null; // the routes on the map, with the start and finish they belong to
const earlier = []; // results that were replaced, newest last
let lines = [];
let selected = 0;
let alone = false; // only the selected route is visible
const details = L.layerGroup().addTo(map); // kilometre marks and traffic lights of the selected route

const store = {
  get: (k) => { try { return JSON.parse(localStorage.getItem('loop.' + k)); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem('loop.' + k, JSON.stringify(v)); } catch { /* private mode */ } },
};

function say(text, error = false) {
  $('status').textContent = text;
  $('status').classList.toggle('error', error);
}

function el(tag, className, text) {
  const e = document.createElement(tag);
  e.className = className;
  if (text) e.textContent = text;
  if (tag === 'button') e.type = 'button';
  return e;
}

// ---- Start and finish

function stopSearch() {
  search++;
  $('go').disabled = false;
}

function place(which, point, label) {
  points[which] = point;
  $(which).value = label;
  $(which).dataset.label = label;
  markers[which]?.remove();
  markers[which] = L.circleMarker(point, {
    radius: 8, weight: 3, color: '#fff', fillOpacity: 1, fillColor: which === 'start' ? '#12372a' : '#d9400f', interactive: false,
  }).addTo(map);
  if (which === 'start') store.set('start', { point, label });
}

function setPoint(which, point, label) {
  stopSearch();
  shelve();
  say('');
  place(which, point, label);
}

function setFinishMode(on) {
  $('ab').checked = on;
  $('endRow').hidden = !on;
  document.querySelectorAll('.loopOnly').forEach((e) => { e.hidden = on; });
  if (on && points.end) markers.end.addTo(map);
  else markers.end?.remove();
}

function locate() {
  if (!navigator.geolocation) return say('Location is not available here. Type an address or click the map.', true);
  say('Finding you…');
  const before = search;
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => {
      if (search !== before) return; // you did something else meanwhile
      setPoint('start', [coords.latitude, coords.longitude], 'My location');
      map.setView(points.start, 14);
    },
    () => { if (search === before) say('Could not get your location. Type an address or click the map.', true); },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
  );
}

// Look up an address only if the text changed since the point was set.
async function resolve(which) {
  const text = $(which).value.trim();
  if (points[which] && text === $(which).dataset.label) return;
  const name = which === 'start' ? 'start' : 'finish';
  if (!text) throw new Error(`Set a ${name} first: type an address or click the map.`);
  const run = search;
  const hit = await findPlace(text).catch(() => { throw new Error('Address search is not responding. Click the map instead.'); });
  if (!hit) throw new Error(`Could not find “${text}”.`);
  if (run === search) setPoint(which, hit, text);
}

// A click fills an empty start or finish. Once they are set it only offers to
// move them, so a stray click never costs you your routes.
map.on('click', ({ latlng }) => {
  const point = [latlng.lat, latlng.lng];
  const ab = $('ab').checked;
  if (!points.start) return setPoint('start', point, 'Point on map');
  if (ab && !points.end) return setPoint('end', point, 'Point on map');
  const box = el('div', 'move');
  for (const [which, text] of ab ? [['start', 'Start here'], ['end', 'Finish here']] : [['start', 'Start here']]) {
    const button = el('button', '', text);
    button.onclick = () => { map.closePopup(); setPoint(which, point, 'Point on map'); };
    box.append(button);
  }
  L.popup({ closeButton: false, minWidth: 0 }).setLatLng(latlng).setContent(box).openOn(map);
});

// ---- Routes on the map and in the panel

function clearRoutes() {
  lines.forEach((l) => l.remove());
  lines = [];
  details.clearLayers();
  $('routes').replaceChildren();
  shown = null;
}

// Take the current routes off the map, but keep them within reach.
function shelve() {
  if (shown) earlier.push(shown);
  if (earlier.length > 10) earlier.shift();
  clearRoutes();
  $('back').hidden = !earlier.length;
  $('go').textContent = 'Find routes';
}

// The route's own outline, small, so you can tell the rows apart at a glance.
function outline(path, color) {
  const xy = path.map(([lat, lon]) => [lon * Math.cos((path[0][0] * Math.PI) / 180), -lat]);
  const xs = xy.map((p) => p[0]);
  const ys = xy.map((p) => p[1]);
  const [left, top] = [Math.min(...xs), Math.min(...ys)];
  const [w, h] = [Math.max(...xs) - left, Math.max(...ys) - top];
  const k = 30 / Math.max(w, h);
  const at = ([x, y]) => `${(18 + (x - left - w / 2) * k).toFixed(1)},${(18 + (y - top - h / 2) * k).toFixed(1)}`;
  const holder = el('span', 'shape');
  holder.innerHTML = `<svg viewBox="0 0 36 36" aria-hidden="true"><polyline points="${xy.map(at).join(' ')}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round"/></svg>`;
  return holder;
}

function lightsText(n) {
  return `${n || 'No'} traffic light${n === 1 ? '' : 's'}`;
}

function fit() {
  // Keep the routes clear of the panel: beside it on a desktop, above it on a phone.
  const phone = innerWidth <= 600;
  map.fitBounds(L.featureGroup(alone ? [lines[selected]] : lines).getBounds(), {
    paddingTopLeft: phone ? [20, 20] : [336, 20],
    paddingBottomRight: phone ? [20, $('panel').offsetHeight + 20] : [20, 20],
  });
}

function select(index) {
  selected = index;
  const route = shown.routes[index];
  lines.forEach((l, i) => {
    const on = i === index;
    l.setStyle({ opacity: on ? 0.95 : alone ? 0 : 0.35, weight: on ? 6 : 4 });
    if (on) l.bringToFront();
  });

  details.clearLayers();
  const every = route.distance > 25000 ? 5 : 1;
  sample(route.path, every * 1000).slice(1).forEach((p, i) => {
    const icon = L.divIcon({ className: 'mark', iconSize: [20, 20], html: String((i + 1) * every) });
    L.marker(p, { icon, interactive: false, keyboard: false }).addTo(details);
  });
  for (const p of route.lights) {
    L.marker(p, { icon: L.divIcon({ className: 'light', iconSize: [10, 18], html: '<i></i><i></i><i></i>' }), interactive: false, keyboard: false }).addTo(details);
  }

  [...$('routes').children].forEach((item, i) => {
    item.classList.toggle('on', i === index);
    item.querySelector('.route').setAttribute('aria-expanded', i === index);
    item.querySelector('.more').hidden = i !== index;
    item.querySelector('.link').textContent = alone ? 'Show all routes' : 'Show only this route';
  });
}

function show(result, index = 0) {
  clearRoutes();
  shown = result;
  alone = false;
  result.routes.forEach((r, i) => {
    // The wide invisible line makes a route easy to hit with a finger.
    const visible = L.polyline(r.path, { color: COLORS[i], interactive: false });
    const touch = L.polyline(r.path, { opacity: 0, weight: 26, bubblingMouseEvents: false })
      .on('click', () => { if (!alone) select(i); });
    const line = L.featureGroup([touch, visible]).addTo(map);
    line.setStyle = (style) => visible.setStyle(style);
    lines.push(line);

    const item = el('div', 'item');
    const row = el('button', 'route');
    row.append(outline(r.path, COLORS[i]), el('b', '', `${(r.distance / 1000).toFixed(1)} km`), el('small', '', lightsText(r.lights.length)));
    row.onclick = () => { select(i); if (alone) fit(); };
    const more = el('div', 'more');
    const only = el('button', 'link');
    only.onclick = () => { alone = !alone; select(i); fit(); };
    more.append(el('p', '', `${Math.round(r.unpaved * 100)}% unpaved, ${Math.round(r.climb)} m climbing`), only);
    item.append(row, more);
    $('routes').append(item);
  });
  select(index);
  fit();
  $('back').hidden = !earlier.length;
}

$('back').onclick = () => {
  stopSearch();
  say('');
  map.closePopup();
  const result = earlier.pop();
  setFinishMode(!!result.end);
  place('start', ...result.start);
  if (result.end) place('end', ...result.end);
  show(result);
  $('go').textContent = 'Try others';
};

// ---- Searching

async function find() {
  stopSearch();
  map.closePopup();
  $('go').disabled = true;
  let run = search;
  try {
    say('Looking…');
    const ab = $('ab').checked;
    for (const which of ab ? ['start', 'end'] : ['start']) {
      await resolve(which);
      run = search; // setting a point starts a new search number
      $('go').disabled = true;
    }

    const target = Number($('km').value) * 1000;
    const { start } = points;
    const end = ab ? points.end : null;
    if (end && dist(start, end) > target) throw new Error('The finish is further away than that distance.');
    const labels = { start: [start, $('start').value], end: end && [end, $('end').value] };

    say('Finding routes…');
    const routes = await findRoutes({
      start, end, target, route: walkingRoute,
      options: {
        shape: $('shape').value,
        direction: $('direction').value === '' ? null : Number($('direction').value),
        surface: $('surface').value,
        fewLights: $('lights').value === 'few',
      },
      stopped: () => run !== search,
      onProgress: (p) => { if (run === search) say(`Finding routes… ${Math.round(p * 100)}%`); },
    });
    if (run !== search) return;
    shelve(); // the old routes stay on the map until the new ones are here
    show({ routes, ...labels });
    say('');
    $('go').textContent = 'Try others';
  } catch (e) {
    console.error(e);
    if (run !== search) return;
    const known = /^(Set a|Could not find|Address search|The finish)/.test(e.message);
    const limited = /retry later/i.test(e.message);
    say(limited ? 'The route service needs a short break. Try again in a minute.' : known ? e.message : 'No routes found. The route service may be busy, or there are no paths here. Try again in a moment.', true);
  } finally {
    if (run === search) $('go').disabled = false;
  }
}

$('panel').onsubmit = (e) => { e.preventDefault(); find(); };
$('locate').onclick = locate;
for (const which of ['start', 'end']) $(which).onfocus = () => $(which).select();
$('ab').onchange = () => {
  stopSearch();
  say('');
  setFinishMode($('ab').checked);
  $('go').textContent = 'Find routes';
};
$('km').value = store.get('km') ?? 10;
$('km').oninput = () => { store.set('km', $('km').value); $('go').textContent = 'Find routes'; };
for (const [id, by] of [['less', -1], ['more', 1]]) $(id).onclick = () => {
  $('km').value = Math.min(50, Math.max(1, (Number($('km').value) || 10) + by));
  $('km').oninput();
};

const saved = store.get('options') ?? {};
for (const id of OPTIONS) {
  if (saved[id] !== undefined) $(id).value = saved[id];
  $(id).onchange = () => {
    store.set('options', Object.fromEntries(OPTIONS.map((o) => [o, $(o).value])));
    $('go').textContent = 'Find routes';
  };
}

// Open where you last started, otherwise ask for your location.
const last = store.get('start');
if (last?.point) {
  place('start', last.point, last.label);
  map.setView(last.point, 14);
}
if (!last?.point || last.label === 'My location') locate();
