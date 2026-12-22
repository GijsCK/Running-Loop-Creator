// A made-up town for tests: a wobbly street grid with some streets missing,
// and shortest-path routing between points, standing in for the real service.
import { dist, move } from './routes.js';

export function streetGrid(centre, reach, spacing = Math.max(100, reach / 60)) {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const n = Math.ceil(reach / spacing);
  const w = 2 * n + 1;
  const nodes = [];
  for (let y = -n; y <= n; y++) for (let x = -n; x <= n; x++) {
    const j = x || y ? spacing * 0.3 : 0;
    nodes.push(move(move(centre, 0, y * spacing + (rnd() - 0.5) * j), Math.PI / 2, x * spacing + (rnd() - 0.5) * j));
  }
  const edges = nodes.map(() => []);
  const link = (a, b) => { if (rnd() > 0.12) { const d = dist(nodes[a], nodes[b]); edges[a].push([b, d]); edges[b].push([a, d]); } };
  nodes.forEach((_, i) => { if (i % w < w - 1) link(i, i + 1); if (i + w < nodes.length) link(i, i + w); });

  const nearest = (p) => {
    let best = -1, d = Infinity;
    nodes.forEach((q, i) => { const e = dist(p, q); if (edges[i].length > 1 && e < d) { d = e; best = i; } });
    return best;
  };
  const leg = (from, to) => {
    const cost = new Float64Array(nodes.length).fill(Infinity);
    const prev = new Int32Array(nodes.length).fill(-1);
    const heap = [[0, from]];
    cost[from] = 0;
    while (heap.length) {
      const [c, i] = heap[0];
      const last = heap.pop();
      if (heap.length) {
        let k = 0;
        for (;;) {
          let m = 2 * k + 1;
          if (m >= heap.length) break;
          if (m + 1 < heap.length && heap[m + 1][0] < heap[m][0]) m++;
          if (heap[m][0] >= last[0]) break;
          heap[k] = heap[m]; k = m;
        }
        heap[k] = last;
      }
      if (i === to) break;
      if (c > cost[i]) continue;
      for (const [j, d] of edges[i]) if (c + d < cost[j]) {
        cost[j] = c + d; prev[j] = i;
        let k = heap.length;
        const item = [cost[j], j];
        while (k > 0 && heap[(k - 1) >> 1][0] > item[0]) { heap[k] = heap[(k - 1) >> 1]; k = (k - 1) >> 1; }
        heap[k] = item;
      }
    }
    if (cost[to] === Infinity) throw new Error('target island');
    const path = [];
    for (let i = to; i !== -1; i = prev[i]) path.unshift(nodes[i]);
    return path;
  };
  return async (pts) => {
    const ids = pts.map(nearest);
    return { path: ids.slice(1).flatMap((id, i) => leg(ids[i], id)), lights: [], unpaved: 0, climb: 0 };
  };
}
