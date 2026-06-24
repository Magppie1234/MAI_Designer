// lib/extractKitchen.js — find the kitchen inside a larger plan and return a
// clean room (walls + openings + fixture hints), normalized to mm at origin.
import { bboxOf } from './dxf.js';

const UNIT_MM = { 1: 25.4, 2: 304.8, 4: 1, 5: 10, 6: 1000 };
const KITCHEN_RE = /kitchen/i;
const FIX = [
  { type: 'hob', re: /\b(hob|cook\s*top|cooktop|stove|gas|burner)\b/i },
  { type: 'sink', re: /\b(sink|wash\s*basin)\b/i },
  { type: 'fridge', re: /\b(fridge|refrig|refrigerator|\bref\b)\b/i },
];

// ---- small geometry helpers ------------------------------------------------
const isV = (s) => Math.abs(s.x1 - s.x2) < Math.max(1e-6, 0.01 * Math.abs(s.y1 - s.y2));
const isH = (s) => Math.abs(s.y1 - s.y2) < Math.max(1e-6, 0.01 * Math.abs(s.x1 - s.x2));
const segLen = (s) => Math.hypot(s.x2 - s.x1, s.y2 - s.y1);

function segmentsOf(entities) {
  const segs = [];
  for (const e of entities) {
    if (e.type === 'LINE') segs.push({ x1: e.x1, y1: e.y1, x2: e.x2, y2: e.y2 });
    else if (e.type === 'LWPOLYLINE' && e.pts.length >= 2) {
      for (let i = 0; i < e.pts.length - 1; i++) segs.push({ x1: e.pts[i][0], y1: e.pts[i][1], x2: e.pts[i + 1][0], y2: e.pts[i + 1][1] });
      if (e.closed) { const a = e.pts[e.pts.length - 1], b = e.pts[0]; segs.push({ x1: a[0], y1: a[1], x2: b[0], y2: b[1] }); }
    }
  }
  return segs;
}

function polyArea(pts) {
  let a = 0; for (let i = 0; i < pts.length; i++) { const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length]; a += x1 * y2 - x2 * y1; }
  return Math.abs(a) / 2;
}
function pointInPoly(pt, pts) {
  let inside = false; const [x, y] = pt;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}
function projToSeg(p, a, b) {
  const vx = b[0] - a[0], vy = b[1] - a[1], wx = p[0] - a[0], wy = p[1] - a[1];
  const L2 = vx * vx + vy * vy || 1; let t = (wx * vx + wy * vy) / L2; t = Math.max(0, Math.min(1, t));
  const fx = a[0] + t * vx, fy = a[1] + t * vy; return { foot: [fx, fy], dist: Math.hypot(p[0] - fx, p[1] - fy), t };
}

function inferScale(insUnits, sizeRaw) {
  if (UNIT_MM[insUnits]) return UNIT_MM[insUnits];
  const cands = [1, 25.4, 304.8, 10, 1000]; let best = 1, bestErr = Infinity;
  for (const s of cands) { const v = sizeRaw * s; if (v < 1200 || v > 15000) continue; const err = Math.abs(v - 3500); if (err < bestErr) { bestErr = err; best = s; } }
  if (!Number.isFinite(bestErr)) for (const s of cands) { const v = sizeRaw * s; const err = v < 1200 ? 1200 - v : (v > 15000 ? v - 15000 : 0); if (err < bestErr) { bestErr = err; best = s; } }
  return best;
}

// ---- main ------------------------------------------------------------------
export function extractKitchen(parsed, opts = {}) {
  const warnings = [];
  const ents = parsed.entities || [];
  const texts = ents.filter(e => e.type === 'TEXT' || e.type === 'MTEXT');

  // 1) kitchen label candidates
  const candidates = texts.filter(t => KITCHEN_RE.test(t.text)).map(t => ({ label: t.text, x: t.x, y: t.y }));
  if (candidates.length === 0) { return { units: 'mm', error: 'No room labelled "kitchen" found in the drawing.', candidates: [], warnings }; }
  const sel = Math.max(0, Math.min(candidates.length - 1, opts.select ?? 0));
  const label = candidates[sel];
  if (candidates.length > 1) warnings.push(`${candidates.length} kitchen-type rooms found; extracted "${label.label}". Pass opts.select to choose another.`);

  // dims string near the label (e.g. 12'-0" x 8'-0")
  let dimsText = null;
  for (const t of texts) { if (t === label) continue; if (Math.hypot(t.x - label.x, t.y - label.y) < 2500 && /\d['xX\-]/.test(t.text) && /x/i.test(t.text)) { dimsText = t.text; break; } }

  // 2) room boundary — strategy 1: smallest closed polyline containing the label
  const polys = ents.filter(e => e.type === 'LWPOLYLINE' && e.closed && e.pts.length >= 3);
  let polygon = null, strategy = null;
  const containing = polys.filter(p => pointInPoly([label.x, label.y], p.pts)).sort((a, b) => polyArea(a.pts) - polyArea(b.pts));
  if (containing.length) { polygon = containing[0].pts.map(p => [p[0], p[1]]); strategy = 'polyline'; }

  // strategy 2: ray-cast nearest long axis-aligned walls -> rectangle
  if (!polygon) {
    const segs = segmentsOf(ents).filter(s => isV(s) || isH(s));
    const lens = segs.map(segLen).sort((a, b) => a - b);
    const minLen = lens.length ? lens[Math.floor(lens.length * 0.6)] : 0; // 60th pct = "long"
    const walls = segs.filter(s => segLen(s) >= minLen);
    const P = [label.x, label.y];
    const V = walls.filter(isV), H = walls.filter(isH);
    const yIn = (s) => Math.min(s.y1, s.y2) <= P[1] && P[1] <= Math.max(s.y1, s.y2);
    const xIn = (s) => Math.min(s.x1, s.x2) <= P[0] && P[0] <= Math.max(s.x1, s.x2);
    const right = Math.min(...V.filter(s => s.x1 > P[0] && yIn(s)).map(s => s.x1), Infinity);
    const left = Math.max(...V.filter(s => s.x1 < P[0] && yIn(s)).map(s => s.x1), -Infinity);
    const top = Math.min(...H.filter(s => s.y1 > P[1] && xIn(s)).map(s => s.y1), Infinity);
    const bot = Math.max(...H.filter(s => s.y1 < P[1] && xIn(s)).map(s => s.y1), -Infinity);
    const wb = bboxOf(walls.flatMap(s => [{ type: 'LINE', ...s }]));
    const L = Number.isFinite(left) ? left : wb.minx, R = Number.isFinite(right) ? right : wb.maxx;
    const B = Number.isFinite(bot) ? bot : wb.miny, T = Number.isFinite(top) ? top : wb.maxy;
    if (![L, R, B, T].every(Number.isFinite)) return { units: 'mm', error: 'Found the kitchen label but could not trace its walls.', candidates, warnings };
    if (!Number.isFinite(right) || !Number.isFinite(left) || !Number.isFinite(top) || !Number.isFinite(bot)) warnings.push('Some kitchen walls were inferred from the drawing extent (open-plan edge?).');
    polygon = [[L, B], [R, B], [R, T], [L, T]]; strategy = 'raycast';
  }

  // 3) units
  const bb = { minx: Math.min(...polygon.map(p => p[0])), miny: Math.min(...polygon.map(p => p[1])), maxx: Math.max(...polygon.map(p => p[0])), maxy: Math.max(...polygon.map(p => p[1])) };
  const sizeRaw = Math.max(bb.maxx - bb.minx, bb.maxy - bb.miny);
  const scale = inferScale(parsed.header?.insUnits || 0, sizeRaw);
  if (!UNIT_MM[parsed.header?.insUnits]) warnings.push(`Drawing units not tagged ($INSUNITS); inferred scale ×${scale} (room ${Math.round(sizeRaw * scale)} mm). Verify.`);

  // 4) normalize to mm at origin
  const sc = ([x, y]) => [Math.round((x - bb.minx) * scale), Math.round((y - bb.miny) * scale)];
  const poly = polygon.map(sc);
  const walls = poly.map((a, i) => { const b = poly[(i + 1) % poly.length]; return { a, b, length: Math.round(Math.hypot(b[0] - a[0], b[1] - a[1])), thickness: 115 }; });
  const wbb = { w: Math.max(...poly.map(p => p[0])), h: Math.max(...poly.map(p => p[1])) };
  warnings.push('Wall thickness assumed 115 mm (refine from drawing layers).');

  const nearestWall = (c) => { let bi = -1, bd = Infinity, bf = c; walls.forEach((w, i) => { const r = projToSeg(c, w.a, w.b); if (r.dist < bd) { bd = r.dist; bi = i; bf = r.foot; } }); return { wallIndex: bi, dist: bd, foot: bf }; };

  // 5) openings — door/window blocks (fallback: arcs as doors)
  const classify = (n) => { n = (n || '').toUpperCase(); if (/SLD|SLID/.test(n)) return 'door'; if (/DOOR|^D\d|^DR/.test(n)) return 'door'; if (/WIN|GLAZ|^W\d/.test(n)) return 'window'; return null; };
  const inserts = ents.filter(e => e.type === 'INSERT');
  const openings = [];
  for (const ins of inserts) {
    const kind = classify(ins.name); if (!kind) continue;
    const c = sc([ins.x, ins.y]); const nw = nearestWall(c);
    if (nw.dist > 900) continue; // must sit on a kitchen wall
    const bb2 = parsed.blocks?.[ins.name]?.bbox;
    const width = bb2 ? Math.round(Math.max(bb2.w, bb2.h) * Math.abs(ins.sx || 1) * scale) : (kind === 'door' ? 900 : 1200);
    openings.push({ type: kind, wallIndex: nw.wallIndex, center: nw.foot, width });
  }
  if (!openings.some(o => o.type === 'door')) {
    for (const arc of ents.filter(e => e.type === 'ARC')) {
      const c = sc([arc.x, arc.y]); const nw = nearestWall(c); if (nw.dist > 1200) continue;
      const width = Math.round(arc.r * scale); if (width < 400 || width > 1500) continue;
      openings.push({ type: 'door', wallIndex: nw.wallIndex, center: nw.foot, width }); break;
    }
  }

  // 6) fixture hints (hob/sink/fridge) -> snapped to nearest wall
  const fixtures = [];
  const seen = new Set();
  const consider = (name, x, y) => {
    for (const f of FIX) if (f.re.test(name)) { const c = sc([x, y]); const nw = nearestWall(c); if (!seen.has(f.type)) { seen.add(f.type); fixtures.push({ type: f.type, center: nw.foot }); } return; }
  };
  for (const ins of inserts) consider(ins.name, ins.x, ins.y);
  for (const t of texts) if (pointInPoly([t.x, t.y], polygon)) consider(t.text, t.x, t.y);

  return {
    units: 'mm',
    detected: { label: label.label, dimsText, insUnits: parsed.header?.insUnits || 0, unitScale: scale },
    candidates,
    room: { polygon: poly, walls, bbox: wbb, strategy },
    openings,
    fixtures,
    warnings,
  };
}
