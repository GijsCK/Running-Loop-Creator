// The free OpenStreetMap services the app talks to. None of them needs a key.

async function get(url, options = {}, seconds = 30) {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(seconds * 1000) });
  const text = await res.text();
  if (!res.ok) throw new Error(text.slice(0, 200) || `HTTP ${res.status}`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(text.slice(0, 200)); // BRouter reports errors as plain text
  }
}

const isLight = (tags) => /(^| )(highway|crossing)=(traffic_signals|pedestrian_signals)\b/.test(tags);

export async function walkingRoute(points) {
  const lonlats = points.map(([lat, lon]) => `${lon.toFixed(6)},${lat.toFixed(6)}`).join('|');
  const url = `https://brouter.de/brouter?lonlats=${lonlats}&profile=hiking-mountain&alternativeidx=0&format=geojson`;
  // The server sometimes cancels a request when it is busy; a second try usually works.
  const data = await get(url).catch(async (e) => {
    if (!/watchdog|timeout|busy/i.test(e.message)) throw e;
    await new Promise((done) => setTimeout(done, 1000));
    return get(url);
  });
  const { geometry, properties } = data.features[0];
  const [header, ...rows] = properties.messages;
  const [lon, lat, tags] = ['Longitude', 'Latitude', 'NodeTags'].map((name) => header.indexOf(name));
  return {
    path: geometry.coordinates.map(([x, y]) => [y, x]),
    lights: rows.filter((row) => isLight(row[tags])).map((row) => [row[lat] / 1e6, row[lon] / 1e6]),
  };
}

export async function findPlace(text) {
  const [hit] = await get(
    `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(text)}`,
  );
  return hit ? [Number(hit.lat), Number(hit.lon)] : null;
}
