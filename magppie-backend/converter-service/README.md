# DWG → DXF converter (microservice)

The one job a Vercel serverless function can't do: turn a **binary DWG** into DXF.
This is a tiny container that does exactly that and nothing else, so client floor
plans stay on **your** infrastructure.

```
POST /          body = raw DWG bytes        ->  ASCII DXF (text/plain)
GET  /health    ->  "ok"
```

It shells out to **`dwg2dxf`** from [LibreDWG](https://www.gnu.org/software/libredwg/)
(GNU, free, open source). The `Dockerfile` builds LibreDWG from a release tarball —
no third-party image to trust, no account, no license click-through.

## Run locally
```bash
docker build -t magppie-dwg-converter .
docker run -p 8080:8080 magppie-dwg-converter
# smoke test
curl --data-binary @"KITCHEN (5).dwg" http://localhost:8080/ > kitchen.dxf
head kitchen.dxf      # should start with DXF group codes (0 / SECTION ...)
```

## Deploy (any container host)
Render, Railway, Fly.io, Google Cloud Run, or a small VM — all work. Example (Fly):
```bash
fly launch --dockerfile Dockerfile   # pick a name, no DB
fly deploy
```
Then point the Vercel app at it:
```bash
# in the main backend project
vercel env add CONVERTER        # value: oda   (HTTP-microservice mode)
vercel env add CONVERTER_URL    # value: https://your-converter.fly.dev/
```

## Notes / tuning
- **CLI flags are version-specific.** `dwg2dxf plan.dwg` writes `plan.dxf` beside the
  input on recent LibreDWG. If your build differs, adjust the `run('dwg2dxf', …)` call
  in `server.mjs` (e.g. add `--as r2013`, or read from stdout).
- **Verify on deploy.** The build + conversion can't be exercised in an offline
  sandbox, so confirm one real DWG round-trips before going live. If LibreDWG ever
  struggles with a particular file, the same HTTP contract is satisfied by the
  **ODA File Converter** (run under `xvfb`) as a drop-in alternative engine.
- **Auth.** Put this behind a private network or a shared secret header if it's
  internet-facing; it should only be reachable by your Vercel function.
