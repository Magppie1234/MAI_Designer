// converter-service/server.mjs
// Tiny dependency-free DWG → DXF microservice.
// Contract (matches the Vercel function's convertDwg.js):
//   POST /            body = raw DWG bytes (application/octet-stream)
//                     -> 200 text/plain  = ASCII DXF
//   GET  /health      -> 200 "ok"
// Runs `dwg2dxf` from LibreDWG under the hood (see Dockerfile). Files are written
// to a private temp dir and deleted after each request — nothing is retained.

import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = process.env.PORT || 8080;
const MAX_BYTES = Number(process.env.MAX_BYTES || 64 * 1024 * 1024); // 64 MB

function run(cmd, args, cwd) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { cwd, maxBuffer: 256 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(String(stderr || err.message).slice(0, 2000)));
      else resolve({ stdout, stderr });
    });
  });
}

const server = createServer(async (req, res) => {
  if (req.method === 'GET') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('ok'); // health check
    return;
  }
  if (req.method !== 'POST') {
    res.writeHead(405, { 'content-type': 'text/plain' });
    res.end('POST a DWG file as the request body.');
    return;
  }

  let dir;
  try {
    const chunks = [];
    let total = 0;
    for await (const c of req) {
      total += c.length;
      if (total > MAX_BYTES) { res.writeHead(413); res.end('file too large'); req.destroy(); return; }
      chunks.push(c);
    }
    const buf = Buffer.concat(chunks);
    if (!buf.length) { res.writeHead(400); res.end('empty body'); return; }

    dir = await mkdtemp(join(tmpdir(), 'dwg-'));
    const inPath = join(dir, 'plan.dwg');
    const outPath = join(dir, 'plan.dxf');
    await writeFile(inPath, buf);

    // LibreDWG: `dwg2dxf plan.dwg` writes plan.dxf beside it (ASCII DXF by default).
    // If your libredwg build differs, adjust these args (e.g. add `--as r2013`).
    await run('dwg2dxf', ['plan.dwg'], dir);

    const dxf = await readFile(outPath, 'utf8');
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(dxf);
  } catch (e) {
    res.writeHead(500, { 'content-type': 'text/plain' });
    res.end('conversion failed: ' + (e.message || String(e)));
  } finally {
    if (dir) rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

server.listen(PORT, () => console.log(`DWG→DXF converter listening on :${PORT}`));
