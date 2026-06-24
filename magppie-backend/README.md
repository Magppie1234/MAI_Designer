# Magppie — Kitchen Plan Extractor (backend)

Turns a client floor plan (**always DWG**) into a clean, structured kitchen the
planner can consume: the kitchen room is **located inside the larger plan by its
label**, its walls are traced, and doors / windows / fixture-hints are pulled out
— normalized to **millimetres at origin**.

## Pipeline
```
DWG ──(convert)──> DXF ──(parse)──> entities ──(extract)──> kitchen JSON
       convertDwg.js     dxf.js                 extractKitchen.js
```
- **convertDwg.js** — DXF passes through untouched; DWG is converted via a
  pluggable strategy (below). The rest of the code never sees binary DWG.
- **dxf.js** — dependency-free ASCII-DXF reader: `$INSUNITS`, `ENTITIES`
  (LINE / LWPOLYLINE / legacy POLYLINE / TEXT / MTEXT / INSERT / ARC / CIRCLE),
  and BLOCK definitions with bounding boxes.
- **extractKitchen.js** — finds the `kitchen` label (lists all candidates for
  multi-kitchen plans), traces the room two ways — **(1)** the smallest closed
  polyline containing the label, or **(2)** ray-cast to the nearest long walls —
  infers units, then emits walls, openings, and fixture hints.

## DWG → DXF conversion (pick one, set `CONVERTER`)
DWG is binary and can't be parsed in Node or the browser, so a conversion step is
required. Strategies, in order of recommendation:

1. **`oda` / `service` (recommended)** — the tiny self-hosted converter in
   [`converter-service/`](./converter-service) (**LibreDWG in Docker** — free, open
   source, **files never leave your infra**). Deploy it, then set `CONVERTER=oda` and
   `CONVERTER_URL` to its URL. (ODA File Converter under `xvfb` is a drop-in alternative
   engine behind the same HTTP contract.)
2. **`wasm`** — LibreDWG compiled to WASM, runs **inside** the Vercel function
   (all-on-Vercel, no external call). Confirm the exact package/API when wiring.
3. **`cloudconvert`** — easiest to switch on, but **sends client files to a third
   party** — confirm IP/privacy policy. Set `CLOUDCONVERT_KEY`.

DXF uploads work with **no converter configured**.

## API
`POST /api/extract` — body = raw file bytes (`content-type: application/octet-stream`),
header `x-filename` (e.g. `plan.dwg`), optional `x-select` to choose among multiple
kitchens. Returns the JSON contract below.

### JSON contract
```jsonc
{
  "units": "mm",
  "detected": { "label": "WET KITCHEN", "dimsText": "12'-0\" x 8'-0\"", "insUnits": 4, "unitScale": 1 },
  "candidates": [ { "label": "WET KITCHEN", "x": 0, "y": 0 } ],
  "room": {
    "polygon": [[0,0],[3658,0],[3658,2438],[0,2438]],
    "walls":  [ { "a":[0,0], "b":[3658,0], "length":3658, "thickness":115 } ],
    "bbox":   { "w":3658, "h":2438 },
    "strategy": "polyline" | "raycast"
  },
  "openings": [ { "type":"door"|"window", "wallIndex":0, "center":[2900,0], "width":900 } ],
  "fixtures": [ { "type":"hob"|"sink"|"fridge", "center":[600,0] } ],
  "warnings": [ "…" ]
}
```

## Deploy
**1 — Vercel (parser + extractor + test page):**
```bash
npm i -g vercel
vercel            # static test page at /, API at /api/extract
```
Open `/` and drop a **DXF** to see extraction immediately (no converter needed).

**2 — Converter (to accept DWG):** deploy [`converter-service/`](./converter-service)
to any container host (Fly / Render / Railway / Cloud Run), then:
```bash
vercel env add CONVERTER       # value: oda
vercel env add CONVERTER_URL   # value: https://your-converter.example.com/
```
Now DWG uploads convert automatically before extraction.

Note: Vercel serverless request bodies cap ~4.5 MB; very large DWGs should upload to
Vercel Blob first (later enhancement).

## Test
```bash
npm test   # synthetic kitchen DXF, asserts walls / door / window / fixtures / units
```

## Status & tuning
- Parser + extractor: **implemented and passing** on synthetic plans (lines and
  polyline rooms).
- Conversion: wire one strategy on deploy (DXF path already works end-to-end).
- Heuristics (`WALL`-ish layers, `DOOR`/`WINDOW` block names, `kitchen` label) match
  common CAD conventions; **tune once against a real Magppie DXF** — only the
  semantic mapping is project-specific, the geometry is universal.
