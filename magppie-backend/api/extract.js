// api/extract.js — Vercel serverless function.
// POST the floor-plan file as the raw request body (content-type:
// application/octet-stream) with header x-filename. Returns the extracted
// kitchen JSON. Optional header x-select picks among multiple kitchen rooms.
import { toDxf } from '../lib/convertDwg.js';
import { parseDxf } from '../lib/dxf.js';
import { extractKitchen } from '../lib/extractKitchen.js';

export const config = { api: { bodyParser: false } };

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'content-type, x-filename, x-select');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST a DWG/DXF file as the request body.' });
  try {
    let buf;
    if (Buffer.isBuffer(req.body)) buf = req.body;
    else if (req.body && req.body.type === 'Buffer') buf = Buffer.from(req.body.data);
    else buf = await readBody(req);
    if (!buf || !buf.length) return res.status(400).json({ error: 'Empty body — send the file bytes with header x-filename.' });

    const filename = req.headers['x-filename'] || 'upload.dwg';
    const select = parseInt(req.headers['x-select'] || '0', 10) || 0;
    const dxf = await toDxf(buf, filename);
    const parsed = parseDxf(dxf);
    const result = extractKitchen(parsed, { select });
    if (result.error) return res.status(422).json(result);
    return res.status(200).json(result);
  } catch (e) {
    return res.status(500).json({ error: e.message || String(e) });
  }
}
