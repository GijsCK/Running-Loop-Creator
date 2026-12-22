// Route finding. No DOM in here, so it runs in the browser and in Node tests.
// Points are [lat, lon]; distances are metres.

const R = 6371000;
const rad = Math.PI / 180;

export function dist(a, b) {
  const x = (b[1] - a[1]) * rad * Math.cos(((a[0] + b[0]) / 2) * rad);
  const y = (b[0] - a[0]) * rad;
  return Math.hypot(x, y) * R;
}

export function length(path) {
  let d = 0;
  for (let i = 1; i < path.length; i++) d += dist(path[i - 1], path[i]);
  return d;
}

export function move(p, bearing, metres) {
  return [
    p[0] + (metres * Math.cos(bearing)) / R / rad,
    p[1] + (metres * Math.sin(bearing)) / (R * Math.cos(p[0] * rad)) / rad,
  ];
}

// Corner points of a loop that leaves `start` towards `bearing`. `size` is
// roughly how long the loop gets, allowing for streets not being straight.
export function loopWaypoints(start, bearing, size, shape = 'round') {
  if (shape === 'long') {
    // About 40% out, 20% across, 40% back.
    const out = size / 3.2;
    return [-1, 1].map((side) => move(start, bearing + side * Math.asin(0.25), out));
  }
  const radius = size / 7.2;
  const centre = move(start, bearing, radius);
  return [90, 180, 270].map((deg) => move(centre, bearing + Math.PI + deg * rad, radius));
}

// One detour point beside the straight line a-b, so that a-point-b measures `total`.
export function detourWaypoint(a, b, side, total) {
  const direct = dist(a, b);
  const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const height = Math.sqrt(Math.max(0, total * total - direct * direct)) / 2;
  const bearing = Math.atan2((b[1] - a[1]) * Math.cos(mid[0] * rad), b[0] - a[0]);
  return move(mid, bearing + side, height);
}

// Remove dead-end spurs: places where the path goes out and straight back again.
export function trimSpurs(path) {
  const same = (p, q) => dist(p, q) < 1;
  const out = [];
  for (const p of path) {
    if (out.length && same(out[out.length - 1], p)) continue;
    if (out.length > 1 && same(out[out.length - 2], p)) out.pop();
    else out.push(p);
  }
  return out;
}

export function sample(path, step = 20) {
  const out = [];
  let travelled = 0;
  let next = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const d = dist(a, b);
    while (d > 0 && next <= travelled + d) {
      const t = (next - travelled) / d;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      next += step;
    }
    travelled += d;
  }
  return out;
}

// Buckets points so "what is near here?" does not scan everything.
function grid(points, cell) {
  const dLat = cell / R / rad;
  const dLon = dLat / Math.cos((points[0]?.[0] ?? 0) * rad);
  const key = (y, x) => y + ':' + x;
  const cells = new Map();
  points.forEach((p, i) => {
    const k = key(Math.floor(p[0] / dLat), Math.floor(p[1] / dLon));
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(i);
  });
  return (p) => {
    const y = Math.floor(p[0] / dLat);
    const x = Math.floor(p[1] / dLon);
    const found = [];
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++)
        for (const i of cells.get(key(y + dy, x + dx)) ?? [])
          if (dist(p, points[i]) <= cell) found.push(i);
    return found;
  };
}

// Share of the route run twice. The first and last 10% are free: sharing the
// way out of and back into your own neighbourhood is fine.
export function retraced(path) {
  const step = 20;
  const pts = sample(path, step);
  if (!pts.length) return 0;
  const near = grid(pts, 20);
  const free = pts.length * 0.1;
  let repeats = 0;
  pts.forEach((p, i) => {
    if (i < free || i >= pts.length - free) return;
    if (near(p).some((j) => Math.abs(i - j) * step > 150)) repeats++;
  });
  return repeats / pts.length;
}

// Traffic lights passed. One junction often has several mapped lights, so
// lights within 40 m of each other count once.
export function findLights(path, lights) {
  const pts = sample(path, 10);
  if (!pts.length || !lights.length) return [];
  const near = grid(pts, 15);
  const junctions = [];
  for (const l of lights)
    if (near(l).length && !junctions.some((j) => dist(j, l) < 40)) junctions.push(l);
  return junctions;
}

// Share of route a that also lies on route b.
export function overlap(a, b) {
  const pts = sample(a, 40);
  const other = sample(b, 20);
  if (!pts.length || !other.length) return 0;
  const near = grid(other, 25);
  return pts.filter((p) => near(p).length).length / pts.length;
}

// Lower is better.
export function score(route, target, { fewLights = false, surface = 'any' } = {}) {
  const off = Math.abs(route.distance - target) / target;
  const lightsPerKm = route.lights.length / (route.distance / 1000);
  const wrongSurface = surface === 'any' ? 0 : surface === 'paved' ? route.unpaved : 1 - route.unpaved;
  return off * 10 + route.retraced * 15 + lightsPerKm * (fewLights ? 4 : 1) + wrongSurface * 5;
}

// Best first, skipping routes that are mostly the same as one already picked.
export function pick(routes, target, options = {}, count = 3) {
  // Two good routes beat three when the third is far off the distance.
  const off = (r) => Math.abs(r.distance - target) / target;
  const allowed = Math.max(0.12, Math.min(...routes.map(off)));
  const better = (a, b) => score(a, target, options) - score(b, target, options);
  const ranked = routes.filter((r) => off(r) <= allowed).sort(better);
  const chosen = [];
  for (const limit of [0.5, 0.75]) {
    for (const r of ranked) {
      if (chosen.length === count) break;
      if (!chosen.includes(r) && chosen.every((c) => overlap(r.path, c.path) < limit)) chosen.push(r);
    }
  }
  return chosen.sort(better);
}

// Which ways to try. Loops get a compass direction and a shape; routes to
// another finish get a detour to one side.
function plan({ end, turn, shape, direction }) {
  if (end) return [90, 60, 120].flatMap((angle) => [1, -1].map((s) => ({ shape: 'detour', side: s * (angle + (turn - 0.5) * 20) * rad })));
  const count = 8;
  return Array.from({ length: count }, (_, i) => ({
    shape: shape === 'any' ? ['long', 'round'][i % 2] : shape,
    bearing: direction === null
      ? ((i + turn) / count) * 2 * Math.PI
      : (direction - 45 + ((i + turn) / count) * 90) * rad, // fan out around the chosen direction
  }));
}

// Route one way, resized until it is close to the target distance.
async function attempt({ start, end, target, bearing, side, shape, route, learned, stopped }) {
  let size = target * (learned[shape] ?? (end ? 0.8 : 1));
  let low = end ? dist(start, end) : 0; // sizes known to come out too short and too long
  let high = Infinity;
  let best = null;
  for (let i = 0; i < (end ? 5 : 3) && !stopped(); i++) {
    const via = end ? [detourWaypoint(start, end, side, size)] : loopWaypoints(start, bearing, size, shape);
    const answer = await route([start, ...via, end ?? start]);
    const path = trimSpurs(answer.path);
    const distance = length(path);
    if (distance < target * 0.2) break; // collapsed into one long out-and-back
    if (!best || Math.abs(distance - target) < Math.abs(best.distance - target)) {
      best = { path, distance, lights: findLights(path, answer.lights), unpaved: answer.unpaved, climb: answer.climb };
    }
    if (Math.abs(distance - target) < target * 0.05) {
      learned[shape] = size / distance; // streets nearby bend about as much, so start the next one here
      break;
    }
    if (distance < target) low = Math.max(low, size);
    else high = Math.min(high, size);
    size *= Math.min(1.6, Math.max(0.6, target / distance));
    if (size <= low || size >= high) size = high < Infinity ? (low + high) / 2 : low * 1.2;
  }
  return best;
}

// route(points) -> Promise<{ path, lights, unpaved, climb }>: lights are the points
// of traffic lights on it, unpaved is a share from 0 to 1, climb is in metres.
// options: shape 'any' | 'round' | 'long', direction in degrees or null,
// fewLights, surface 'any' | 'paved' | 'unpaved'.
export async function findRoutes({
  start, end = null, target, route, options = {}, turn = Math.random(), onProgress = () => {}, stopped = () => false,
}) {
  const jobs = plan({ end, turn, shape: options.shape ?? 'any', direction: options.direction ?? null });
  const learned = {};
  const found = [];
  let failure = null;
  let done = 0;
  // One at a time: the free public server cancels parallel requests.
  for (const job of jobs) {
    if (stopped()) return [];
    try {
      const r = await attempt({ start, end, target, route, learned, stopped, ...job });
      if (r) found.push({ ...r, retraced: retraced(r.path) });
    } catch (e) {
      failure = e; // one bad direction (say, open water) should not end the search
      if (/retry later/i.test(e.message)) break; // over the server's limit, so stop asking
    }
    onProgress(++done / jobs.length);
  }
  if (stopped()) return [];
  if (!found.length) throw failure ?? new Error('No route found here');

  return pick(found, target, options);
}
