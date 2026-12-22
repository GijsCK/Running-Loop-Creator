import test from 'node:test';
import assert from 'node:assert/strict';
import { dist, findLights, findRoutes, length, loopWaypoints, move, pick, retraced, trimSpurs } from './routes.js';
import { streetGrid } from './test-grid.js';

const home = [52.37, 4.9];
const at = (east, north) => move(move(home, 0, north), Math.PI / 2, east);

test('spurs are trimmed, the loop is kept', () => {
  const loop = [at(0, 0), at(500, 0), at(500, 200), at(500, 0), at(500, -500), at(0, -500), at(0, 0)];
  assert.ok(Math.abs(length(trimSpurs(loop)) - 2000) < 5);
});

test('a shared first and last kilometre is fine, an out-and-back is not', () => {
  const lollipop = [at(0, 0), at(0, 1000), at(2000, 1000), at(2000, 3000), at(0, 3000), at(0, 1000), at(0, 0)];
  assert.ok(retraced(lollipop) < 0.02);
  assert.ok(retraced([at(0, 0), at(0, 5000), at(1, 0)]) > 0.7);
});

test('lights at one junction count once, distant ones not at all', () => {
  assert.equal(findLights([at(0, 0), at(1000, 0)], [at(500, 5), at(515, -5), at(800, 3), at(500, 200)]).length, 2);
});

for (const km of [3, 5, 10, 21]) {
  test(`${km} km: three loops, close to distance, little retracing`, async () => {
    const route = streetGrid(home, km * 1000);
    for (const turn of [0, 0.3, 0.6, 0.9]) {
      const routes = await findRoutes({ start: home, target: km * 1000, route, turn });
      assert.equal(routes.length, 3);
      for (const r of routes) {
        assert.ok(Math.abs(r.distance / 1000 - km) < km * 0.1, `got ${r.distance}`);
        assert.ok(r.retraced < 0.1, `retraced ${r.retraced}`);
        assert.ok(dist(r.path[0], r.path.at(-1)) < 5);
      }
    }
  });
}

test('A to B lands on distance and ends at B', async () => {
  const end = at(3000, 1000);
  const routes = await findRoutes({ start: home, end, target: 8000, route: streetGrid(home, 8000), turn: 0.5 });
  assert.ok(routes.length >= 2);
  for (const r of routes) {
    assert.ok(Math.abs(r.distance - 8000) < 800, `got ${r.distance}`);
    assert.ok(dist(r.path.at(-1), end) < 120);
  }
});

test('A to B still lands on distance when the finish is nearly that far away', async () => {
  const far = at(6000, 4500);
  const routes = await findRoutes({ start: home, end: far, target: 12000, route: streetGrid(home, 12000), turn: 0.5 });
  for (const r of routes) assert.ok(Math.abs(r.distance - 12000) < 1450, `got ${r.distance}`);
});

test('stops asking once the server says to retry later', async () => {
  let asked = 0;
  const route = async () => { asked++; throw new Error('Please, retry later!'); };
  await assert.rejects(findRoutes({ start: home, target: 5000, route }), /retry later/);
  assert.equal(asked, 1);
});

test('failing directions are skipped; all failing is an error', async () => {
  const grid = streetGrid(home, 5000);
  const sea = async (pts) => { if (pts.some((p) => p[1] < home[1] - 0.01)) throw new Error('not mapped'); return grid(pts); };
  assert.ok((await findRoutes({ start: home, target: 5000, route: sea, turn: 0.2 })).length >= 1);
  await assert.rejects(findRoutes({ start: home, target: 5000, route: async () => { throw new Error('down'); } }), /down/);
});

test('routes far off the distance are dropped unless nothing is closer', () => {
  const r = (km) => ({ path: [at(0, 0), at(km * 1000, km * 300)], distance: km * 1000, retraced: 0, lights: [], unpaved: 0 });
  assert.deepEqual(pick([r(15), r(11.6)], 12000).map((x) => x.distance), [11600]);
  assert.equal(pick([r(15), r(16)], 12000)[0].distance, 15000);
});

test('a long loop goes about 40% out, 20% across, 40% back', () => {
  const [a, b] = loopWaypoints(home, 1, 10000, 'long');
  const total = dist(home, a) + dist(a, b) + dist(b, home);
  assert.ok(Math.abs(dist(home, a) / total - 0.4) < 0.01);
  assert.ok(Math.abs(dist(a, b) / total - 0.2) < 0.01);
});

test('long shape and direction are followed', async () => {
  const routes = await findRoutes({ start: home, target: 10000, route: streetGrid(home, 10000), options: { shape: 'long', direction: 90 }, turn: 0.5 });
  for (const r of routes) {
    assert.ok(Math.abs(r.distance - 10000) < 1200, `got ${r.distance}`);
    const far = r.path.reduce((m, p) => (dist(home, p) > dist(home, m) ? p : m));
    assert.ok(dist(home, far) > 2800, `only ${dist(home, far)} away`);
    assert.ok(far[1] > home[1], 'went west');
  }
});

test('preferences change the order', () => {
  const r = (north, lights, unpaved) => ({ path: [at(0, 0), at(2000, north)], distance: 5000, retraced: 0, lights: Array(lights).fill(home), unpaved });
  const woods = r(4000, 3, 1);
  const town = r(-4000, 0, 0);
  assert.equal(pick([woods, town], 5000, { surface: 'unpaved' })[0], woods);
  assert.equal(pick([woods, town], 5000, { surface: 'unpaved', fewLights: true })[0], woods);
  assert.equal(pick([woods, town], 5000, { fewLights: true })[0], town);
});

test('a search can be stopped', async () => {
  let asked = 0;
  const grid = streetGrid(home, 5000);
  await findRoutes({ start: home, target: 5000, route: (p) => { asked++; return grid(p); }, stopped: () => asked >= 2 });
  assert.equal(asked, 2);
});
