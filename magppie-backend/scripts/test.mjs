import { parseDxf } from '../lib/dxf.js';
import { extractKitchen } from '../lib/extractKitchen.js';

// --- tiny DXF builder -------------------------------------------------------
const P = (code, val) => `${code}\n${val}`;
function dxf({ entities, blocks = [] }) {
  const L = [];
  L.push(P(0, 'SECTION'), P(2, 'HEADER'), P(9, '$INSUNITS'), P(70, 4), P(0, 'ENDSEC'));
  L.push(P(0, 'SECTION'), P(2, 'BLOCKS'));
  for (const b of blocks) { L.push(P(0, 'BLOCK'), P(2, b.name), P(10, 0), P(20, 0)); for (const e of b.ents) L.push(e); L.push(P(0, 'ENDBLK')); }
  L.push(P(0, 'ENDSEC'));
  L.push(P(0, 'SECTION'), P(2, 'ENTITIES'), ...entities, P(0, 'ENDSEC'), P(0, 'EOF'));
  return L.join('\n') + '\n';
}
const line = (x1, y1, x2, y2) => [P(0, 'LINE'), P(8, 'WALL'), P(10, x1), P(20, y1), P(11, x2), P(21, y2)].join('\n');
const text = (x, y, s) => [P(0, 'TEXT'), P(8, 'TEXT'), P(10, x), P(20, y), P(40, 100), P(1, s)].join('\n');
const insert = (name, x, y) => [P(0, 'INSERT'), P(8, 'FURN'), P(2, name), P(10, x), P(20, y)].join('\n');
const lwpoly = (pts, layer = 'WALL') => [P(0, 'LWPOLYLINE'), P(8, layer), P(90, pts.length), P(70, 1), ...pts.flatMap(([x, y]) => [P(10, x), P(20, y)])].join('\n');

// kitchen 3658 x 2438 mm, offset to (10000,5000)
const X0 = 10000, Y0 = 5000, W = 3658, H = 2438;
const doorBlk = { name: 'DOOR', ents: [P(0, 'LINE'), P(10, 0), P(20, 0), P(11, 900), P(21, 0)].join('\n') };
const winBlk = { name: 'WINDOW', ents: [P(0, 'LINE'), P(10, 0), P(20, 0), P(11, 1200), P(21, 0)].join('\n') };

const common = [
  text(X0 + W / 2, Y0 + H / 2, 'WET KITCHEN'),
  text(X0 + W / 2, Y0 + H / 2 - 150, "12'-0\" x 8'-0\""),
  insert('HOB', X0 + 600, Y0),               // bottom wall
  insert('SINK', X0 + 1900, Y0),             // bottom wall
  insert('REFRIGERATOR', X0 + W, Y0 + 1200), // right wall
  insert('DOOR', X0 + 2900, Y0),             // bottom wall, ~900
  insert('WINDOW', X0 + W / 2, Y0 + H),      // top wall, ~1200
];

function run(name, wallEnts) {
  const src = dxf({ entities: [...wallEnts, ...common], blocks: [doorBlk, winBlk] });
  const parsed = parseDxf(src);
  const out = extractKitchen(parsed);
  console.log(`\n=== ${name} ===`);
  console.log('strategy   :', out.room?.strategy, '| units:', out.units, '| scale x', out.detected?.unitScale);
  console.log('label      :', out.detected?.label, '| dims:', out.detected?.dimsText);
  console.log('candidates :', out.candidates.map(c => c.label));
  console.log('bbox(mm)   :', out.room?.bbox);
  console.log('walls      :', out.room?.walls.map(w => w.length).join(', '));
  console.log('openings   :', JSON.stringify(out.openings));
  console.log('fixtures   :', JSON.stringify(out.fixtures.map(f => f.type)));
  if (out.warnings.length) console.log('warnings   :', out.warnings.join(' | '));

  const A = [];
  A.push(['kitchen label', /kitchen/i.test(out.detected?.label || '')]);
  A.push(['4 walls', out.room?.walls.length === 4]);
  A.push(['bbox W~3658', Math.abs(out.room.bbox.w - W) < 30]);
  A.push(['bbox H~2438', Math.abs(out.room.bbox.h - H) < 30]);
  A.push(['1 door ~900', out.openings.filter(o => o.type === 'door').length === 1 && Math.abs(out.openings.find(o => o.type === 'door').width - 900) < 60]);
  A.push(['1 window ~1200', out.openings.filter(o => o.type === 'window').length === 1 && Math.abs(out.openings.find(o => o.type === 'window').width - 1200) < 60]);
  A.push(['hob+sink+fridge', ['hob', 'sink', 'fridge'].every(t => out.fixtures.some(f => f.type === t))]);
  A.push(['units mm', out.units === 'mm']);
  let ok = true;
  for (const [n, pass] of A) { console.log(`   ${pass ? 'PASS' : 'FAIL'}  ${n}`); ok = ok && pass; }
  return ok;
}

const linesWalls = [
  line(X0, Y0, X0 + W, Y0), line(X0 + W, Y0, X0 + W, Y0 + H),
  line(X0 + W, Y0 + H, X0, Y0 + H), line(X0, Y0 + H, X0, Y0),
];
const polyWall = [lwpoly([[X0, Y0], [X0 + W, Y0], [X0 + W, Y0 + H], [X0, Y0 + H]])];

const ok1 = run('A · walls as 4 LINES (ray-cast)', linesWalls);
const ok2 = run('B · walls as closed LWPOLYLINE (polyline)', polyWall);
console.log(`\nRESULT: ${ok1 && ok2 ? 'ALL PASS ✅' : 'FAILURES ❌'}`);
process.exit(ok1 && ok2 ? 0 : 1);
