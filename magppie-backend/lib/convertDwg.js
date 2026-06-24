// lib/convertDwg.js — produce DXF text from an uploaded buffer.
// DXF passes straight through. DWG is converted via a pluggable strategy so the
// rest of the pipeline never sees the binary format. Pick a strategy with the
// CONVERTER env var; DXF needs nothing configured.

export function looksLikeDwg(buf) {
  return buf.slice(0, 6).toString('latin1').startsWith('AC10'); // AC1021 = R2007, etc.
}
export function looksLikeDxf(buf) {
  const head = buf.slice(0, 1024).toString('latin1');
  return /(^|\n)\s*0\s*\r?\nSECTION/.test(head) || (/\bSECTION\b/.test(head) && /\bENTITIES\b|\bHEADER\b/.test(head));
}

export async function toDxf(buffer, filename = '') {
  const ext = (filename.split('.').pop() || '').toLowerCase();
  if (ext === 'dwg' || (ext !== 'dxf' && looksLikeDwg(buffer))) return dwgToDxf(buffer, filename);
  return buffer.toString('latin1'); // already DXF
}

async function dwgToDxf(buffer, filename) {
  const mode = (process.env.CONVERTER || 'oda').toLowerCase();
  if (mode === 'oda' || mode === 'service') return odaConvert(buffer, filename);
  if (mode === 'cloudconvert') return cloudConvert(buffer, filename);
  if (mode === 'wasm') return wasmConvert(buffer);
  throw new Error('DWG received but no converter configured. Set CONVERTER=oda|cloudconvert|wasm.');
}

// RECOMMENDED: the tiny self-hosted converter in ../converter-service (LibreDWG in
// Docker — free, open source, client files never leave your infra). It accepts a DWG
// body and returns DXF text; point CONVERTER_URL at it. ODA File Converter under xvfb
// is a drop-in alternative engine behind the same HTTP contract.
async function odaConvert(buffer, filename) {
  const url = process.env.CONVERTER_URL || process.env.ODA_CONVERTER_URL;
  if (!url) throw new Error('Set CONVERTER_URL to your DWG→DXF microservice endpoint (see converter-service/).');
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-filename': filename }, body: buffer });
  if (!res.ok) throw new Error(`ODA converter ${res.status}: ${await res.text().catch(() => '')}`);
  return res.text();
}

// EASIEST, but sends the file to a third party — confirm IP/privacy policy first.
async function cloudConvert(buffer, filename) {
  if (!process.env.CLOUDCONVERT_KEY) throw new Error('Set CLOUDCONVERT_KEY to use CloudConvert.');
  throw new Error('CloudConvert path stubbed: implement job (import/raw → task dwg→dxf → export/url) + poll against your account.');
}

// ALL-ON-VERCEL: LibreDWG compiled to WASM, runs inside the function (no native
// binary, no external call). Confirm the exact package + API when wiring.
async function wasmConvert(buffer) {
  const mod = await import('libredwg-web').catch((e) => { throw new Error('WASM LibreDWG not installed/wired: ' + e.message); });
  const doc = await mod.readDwg(buffer);   // <-- verify against the package you choose
  return await mod.toDxf(doc);
}
