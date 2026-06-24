// lib/dxf.js — dependency-free ASCII-DXF reader.
// Parses $INSUNITS, the ENTITIES section, and BLOCK definitions (with bbox)
// into a flat structure the kitchen extractor can reason about.

export function parseDxf(text) {
  const pairs = tokenize(text);
  const header = parseHeader(pairs);
  const sections = splitSections(pairs);
  const blocks = parseBlocks(sections.BLOCKS || []);
  const entities = parseEntities(sections.ENTITIES || []);
  return { header, entities, blocks };
}

function tokenize(text) {
  const lines = text.split(/\r\n|\r|\n/);
  const pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt((lines[i] || '').trim(), 10);
    if (Number.isNaN(code)) { i -= 1; continue; } // resync on stray line
    pairs.push({ code, value: (lines[i + 1] ?? '').trim() });
  }
  return pairs;
}

function splitSections(pairs) {
  const out = {};
  let i = 0;
  while (i < pairs.length) {
    if (pairs[i].code === 0 && pairs[i].value === 'SECTION') {
      const name = pairs[i + 1] && pairs[i + 1].code === 2 ? pairs[i + 1].value : 'UNKNOWN';
      let j = i + 2; const slice = [];
      while (j < pairs.length && !(pairs[j].code === 0 && pairs[j].value === 'ENDSEC')) { slice.push(pairs[j]); j++; }
      out[name] = slice; i = j + 1;
    } else i++;
  }
  return out;
}

function parseHeader(pairs) {
  let insUnits = 0, measurement = null;
  for (let i = 0; i < pairs.length; i++) {
    if (pairs[i].code === 9 && pairs[i].value === '$INSUNITS') insUnits = parseInt((pairs[i + 1] || {}).value, 10) || 0;
    if (pairs[i].code === 9 && pairs[i].value === '$MEASUREMENT') measurement = parseInt((pairs[i + 1] || {}).value, 10);
  }
  return { insUnits, measurement };
}

const getv = (pairs, code) => { const p = pairs.find(p => p.code === code); return p ? p.value : undefined; };
const num = (pairs, code, def = 0) => { const n = parseFloat(getv(pairs, code)); return Number.isFinite(n) ? n : def; };
const allv = (pairs, code) => pairs.filter(p => p.code === code).map(p => p.value);

function groupEntities(slice) {
  const groups = []; let cur = null;
  for (const p of slice) {
    if (p.code === 0) { if (cur) groups.push(cur); cur = { type: p.value, pairs: [] }; }
    else if (cur) cur.pairs.push(p);
  }
  if (cur) groups.push(cur);
  return groups;
}

function cleanMText(s) {
  return (s || '').replace(/\\P/g, ' ').replace(/\\[A-Za-z][^;]*;/g, '').replace(/[{}]/g, '').trim();
}

function interpret(g) {
  const layer = getv(g.pairs, 8) || '0';
  switch (g.type) {
    case 'LINE':
      return { type: 'LINE', layer, x1: num(g.pairs, 10), y1: num(g.pairs, 20), x2: num(g.pairs, 11), y2: num(g.pairs, 21) };
    case 'LWPOLYLINE': {
      const flags = num(g.pairs, 70, 0);
      const xs = allv(g.pairs, 10).map(parseFloat), ys = allv(g.pairs, 20).map(parseFloat);
      const pts = xs.map((x, i) => [x, ys[i]]).filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1]));
      return { type: 'LWPOLYLINE', layer, closed: (flags & 1) === 1, pts };
    }
    case 'TEXT':
      return { type: 'TEXT', layer, x: num(g.pairs, 10), y: num(g.pairs, 20), h: num(g.pairs, 40), text: (getv(g.pairs, 1) || '').trim() };
    case 'MTEXT':
      return { type: 'MTEXT', layer, x: num(g.pairs, 10), y: num(g.pairs, 20), h: num(g.pairs, 40), text: cleanMText(allv(g.pairs, 3).join('') + (getv(g.pairs, 1) || '')) };
    case 'INSERT':
      return { type: 'INSERT', layer, name: (getv(g.pairs, 2) || '').trim(), x: num(g.pairs, 10), y: num(g.pairs, 20), sx: num(g.pairs, 41, 1), sy: num(g.pairs, 42, 1), rot: num(g.pairs, 50, 0) };
    case 'ARC':
      return { type: 'ARC', layer, x: num(g.pairs, 10), y: num(g.pairs, 20), r: num(g.pairs, 40), a1: num(g.pairs, 50), a2: num(g.pairs, 51) };
    case 'CIRCLE':
      return { type: 'CIRCLE', layer, x: num(g.pairs, 10), y: num(g.pairs, 20), r: num(g.pairs, 40) };
    default: return null;
  }
}

// handle modern LWPOLYLINE plus legacy POLYLINE/VERTEX/SEQEND
function parseEntities(slice) {
  const groups = groupEntities(slice); const out = []; let poly = null;
  for (const g of groups) {
    if (g.type === 'POLYLINE') { const flags = num(g.pairs, 70, 0); poly = { type: 'LWPOLYLINE', layer: getv(g.pairs, 8) || '0', closed: (flags & 1) === 1, pts: [] }; continue; }
    if (g.type === 'VERTEX' && poly) { poly.pts.push([num(g.pairs, 10), num(g.pairs, 20)]); continue; }
    if (g.type === 'SEQEND') { if (poly) { out.push(poly); poly = null; } continue; }
    const e = interpret(g); if (e) out.push(e);
  }
  if (poly) out.push(poly);
  return out;
}

export function bboxOf(ents) {
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  const upd = (x, y) => { if (Number.isFinite(x) && Number.isFinite(y)) { minx = Math.min(minx, x); miny = Math.min(miny, y); maxx = Math.max(maxx, x); maxy = Math.max(maxy, y); } };
  for (const e of ents) {
    if (e.type === 'LINE') { upd(e.x1, e.y1); upd(e.x2, e.y2); }
    else if (e.type === 'LWPOLYLINE') for (const p of e.pts) upd(p[0], p[1]);
    else if (e.type === 'CIRCLE' || e.type === 'ARC') { upd(e.x - e.r, e.y - e.r); upd(e.x + e.r, e.y + e.r); }
    else upd(e.x, e.y);
  }
  if (!Number.isFinite(minx)) return null;
  return { minx, miny, maxx, maxy, w: maxx - minx, h: maxy - miny };
}

function parseBlocks(slice) {
  const groups = groupEntities(slice); const blocks = {};
  let name = null, ents = [], poly = null;
  for (const g of groups) {
    if (g.type === 'BLOCK') { name = (getv(g.pairs, 2) || '').trim(); ents = []; poly = null; continue; }
    if (g.type === 'ENDBLK') { if (name) blocks[name] = { entities: ents, bbox: bboxOf(ents) }; name = null; continue; }
    if (!name) continue;
    if (g.type === 'POLYLINE') { const flags = num(g.pairs, 70, 0); poly = { type: 'LWPOLYLINE', layer: '0', closed: (flags & 1) === 1, pts: [] }; continue; }
    if (g.type === 'VERTEX' && poly) { poly.pts.push([num(g.pairs, 10), num(g.pairs, 20)]); continue; }
    if (g.type === 'SEQEND') { if (poly) { ents.push(poly); poly = null; } continue; }
    const e = interpret(g); if (e) ents.push(e);
  }
  return blocks;
}
