// Village polygons: Survey of India / National Water Informatics Centre.
// https://nwdp.nwic.gov.in/dataset/village-boundary/resource/5e83ba19-b3bc-4dbc-be5f-33b0d229b1b3
import tileIndex from "./hpVillageTiles.json";

const VALID = new Set(tileIndex);
const cache = new Map();
const VERSION = "2025-05";
const ROOT = "/village-boundaries-hp/" + VERSION + "/";
const near = (a, b) => a.toLowerCase() === b.toLowerCase();

async function readTile(id) {
  if (!VALID.has(id)) return [];
  if (cache.has(id)) return cache.get(id);
  const promise = (async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    try {
      const response = await fetch(ROOT + id + ".bin", { signal: controller.signal });
      if (!response.ok) return null;
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes[0] === 31 && bytes[1] === 139) {
        if (typeof DecompressionStream !== "function") return null;
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
        const rows = await new Response(stream).json();
        return Array.isArray(rows) ? rows : null;
      }
      const rows = JSON.parse(new TextDecoder().decode(bytes));
      return Array.isArray(rows) ? rows : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  })();
  if (cache.size >= 8) cache.delete(cache.keys().next().value);
  cache.set(id, promise);
  if (!await promise && cache.get(id) === promise) cache.delete(id);
  return promise;
}

// Ray casting with projected metre distances for each ring, including holes.
function inspectRing(ring, x, y, mx, my) {
  let inside = false, edge = Infinity;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const a = (ring[j] - x) * mx, b = (ring[j + 1] - y) * my;
    const dx = (ring[i] - ring[j]) * mx, dy = (ring[i + 1] - ring[j + 1]) * my;
    const len = dx * dx + dy * dy;
    if (!len) continue;
    const t = Math.max(0, Math.min(1, -(a * dx + b * dy) / len));
    edge = Math.min(edge, Math.hypot(a + t * dx, b + t * dy));
    if ((b > 0) !== (b + dy > 0) && a - (dx * b) / dy > 0) inside = !inside;
  }
  return { inside, edge };
}

export function matchMappedVillage(rows, { longitude: x, latitude: y, accuracy }) {
  if (![x, y, accuracy].every(Number.isFinite) || accuracy < 0 || accuracy > 50) return null;
  const margin = Math.max(18, accuracy + 8);
  const mx = 111200 * Math.cos(y * Math.PI / 180), my = 111200;
  const matches = [];
  let close = false;
  for (const [name, box, polys] of rows) {
    if (!name || /^(uninhabited|unpopulated|forest|reserved forest|unknown|data partially available|data not available|n\/?a)(\s|$)/i.test(name) ||
        x < box[0] || x > box[2] || y < box[1] || y > box[3]) continue;
    for (const [outer, ...holes] of polys) {
      const main = inspectRing(outer, x, y, mx, my);
      if (!main.inside) continue;
      const inner = holes.map((ring) => inspectRing(ring, x, y, mx, my));
      if (inner.some((r) => r.inside)) continue;
      if (main.edge <= margin || inner.some((r) => r.edge <= margin)) close = true;
      if (!matches.some((other) => near(other, name))) matches.push(name);
    }
  }
  return !matches.length ? null :
    matches.length === 1 ? { name: matches[0], nearBoundary: close } :
      { name: "", nearBoundary: true };
}

export async function mappedVillageForGps(point) {
  if (![point?.longitude, point?.latitude, point?.accuracy].every(Number.isFinite) || point.accuracy > 50 || point.accuracy < 0) return null;
  const id = Math.floor(point.longitude * 2) + "-" + Math.floor(point.latitude * 2);
  const rows = await readTile(id);
  return rows ? matchMappedVillage(rows, point) : null;
}
