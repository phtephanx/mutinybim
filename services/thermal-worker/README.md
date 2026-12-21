# `@permitzip/thermal-worker`

Stateless headless simulation worker for `"EnergyPlus version 26.1.0" software`, built for MutinyBIM thermal load calculations (`@permitzip/bim-pack-thermal`).

Each request executes inside an isolated temporary working directory (`mkdtemp`) that is always removed in a `finally` block, keeping the worker safe for local Docker, Google Cloud Run, Fly.io, and scale-to-zero AWS Lambda Container Images.

## HTTP API

### `GET /health`

Reports server readiness and whether the native `"EnergyPlus version 26.1.0" software` binary is installed and executable.

```json
{
  "ok": true,
  "service": "thermal-worker",
  "energyPlusAvailable": true,
  "energyPlusVersion": "26.1.0",
  "engine": "energyplus_native"
}
```

### `POST /v1/run`

Accepts the JSON payload produced by `HttpThermalSolver` (up to 10 MB):

```json
{
  "epJson": { "Version": { "Version 1": { "version_identifier": "26.1" } } },
  "epw": "<optional EPW weather file text>",
  "options": {
    "designDayOnly": true,
    "timeoutMs": 60000
  }
}
```

Returns JSON directly consumable by `HttpThermalSolver` and `parseEnergyPlusSummaryOutput`:

```json
{
  "ok": true,
  "status": "succeeded",
  "engine": "energyplus_native",
  "engineVersion": "26.1.0",
  "summaryJson": { "HVACSizingSummary": { "...": "..." } },
  "tabularCsv": "...",
  "variablesEso": "...",
  "errText": "...",
  "durationMs": 420,
  "warnings": [],
  "exitCode": 0
}
```

`variablesEso` is the text of `eplusout.eso`. It is returned only when the document asks for report variables (`Output:Variable`), as a design-day ideal-loads document from `@permitzip/bim-pack-thermal` does. The caller reads each zone's coil loads and outdoor air from it: sensible, latent and the outdoor-air flow at the cooling peak. Without it the caller has the sizing tables only, which hold the room's sensible load, so it reports the latent load as unknown and does not write the result back.

The file is left out, with a warning, when it is larger than `THERMAL_WORKER_MAX_ESO_BYTES` (default 4 MiB, about 90 zones on three design days). Raise the limit for larger models where the host's response size allows it (an AWS Lambda response is limited to 6 MB).

| Status | Meaning |
| --- | --- |
| `200` | Simulation completed and produced `eplustbl.json` and/or `eplustbl.csv`. |
| `400` | Invalid JSON body or missing `epJson` object. |
| `401` | Missing or invalid Bearer token (when `THERMAL_WORKER_API_KEY` or `THERMAL_WORKER_REQUIRE_AUTH=true` is configured). |
| `413` | Request body exceeded the 10 MB limit. |
| `500` | Simulation exited non-zero, timed out, or failed to emit tabular output. |
| `503` | Native `energyplus` binary is unavailable or the dynamic authentication key provider failed under `THERMAL_WORKER_REQUIRE_AUTH=true`. |

### Authentication & Rotation (CNSA 2.0)

`POST /v1/run` verifies Bearer tokens in constant time using **SHA-512** digests (`crypto.timingSafeEqual`, aligned with `docs/CRYPTOGRAPHY.md` / CNSA 2.0) across all active key slots without short-circuiting:

- `THERMAL_WORKER_API_KEY`: primary active Bearer token (recommended: ≥256-bit CSPRNG secret).
- `THERMAL_WORKER_API_KEY_PREVIOUS`: optional outgoing Bearer token accepted concurrently during zero-downtime key rotation.
- `THERMAL_WORKER_REQUIRE_AUTH=true`: fail closed with `401 Unauthorized` if no active keys are configured (recommended for all hosted deployments).
- Programmatic hosts can pass `resolveApiKeys: () => Promise<readonly string[]>` to `createThermalWorkerServer` / `createLambdaHandler` to load `{ current, previous }` dynamically from a KMS/AES-256 secret manager with short TTL caching. Outbound HTTPS clients should require TLS 1.3 (`minVersion: "TLSv1.3"`).

## Local Docker Quickstart

Build from the repository root and start the worker on port `8090`:

```bash
docker build -f services/thermal-worker/Dockerfile -t mutinybim-thermal-worker .
docker run --rm -p 8090:8090 mutinybim-thermal-worker
```

Verify health:

```bash
curl -s http://127.0.0.1:8090/health
```

The Dockerfile inspects `TARGETARCH` and downloads the official Linux release archive for `linux/amd64` (`Linux-Ubuntu24.04-x86_64`) or `linux/arm64` (`Linux-Ubuntu24.04-arm64`). Build arguments `BASE_IMAGE`, `ENERGYPLUS_VERSION`, `ENERGYPLUS_SHA`, `ENERGYPLUS_OS`, and `ENERGYPLUS_URL` can be overridden if you target a different Linux distro or internal artifact mirror (for hosts requiring GLIBC 2.38+, pass `--build-arg BASE_IMAGE=node:22-trixie-slim`).

## Connecting `bim-devserver`

Point `bim-devserver` at a running worker container:

```bash
THERMAL_WORKER_URL=http://127.0.0.1:8090 npm run demo
```

When `THERMAL_WORKER_URL` is unset, hosts can also use `detectEnergyPlusBinary()` from `@permitzip/thermal-worker` to check for a locally installed `energyplus` binary (`engine: "energyplus_native"`) and fall back gracefully to `AnalyticalDesignDaySolver` (`engine: "ashrae_design_day_reference"`).

## Cloud Deployment

### AWS Lambda Container Image (Scale-to-Zero)

`src/lambda.ts` exports a zero-dependency `handler(event)` compatible with AWS Lambda Function URLs and API Gateway HTTP API v2 (`GET /health` and `POST /v1/run`).

To package the image for AWS Lambda, layer `aws-lambda-ric` on top of the base image and override the container entrypoint and command:

```dockerfile
FROM mutinybim-thermal-worker

USER root
RUN npm install --no-audit --no-fund aws-lambda-ric
USER node

ENTRYPOINT ["node", "--import", "tsx", "node_modules/aws-lambda-ric/bin/index.mjs"]
CMD ["src/lambda.handler"]
```

Recommended Lambda settings:
- Memory: `2048 MB`–`3008 MB` (faster single-core simulation latency)
- Ephemeral storage (`/tmp`): `512 MB` (isolated per-request temp dirs are cleaned in `finally`)
- Timeout: `60 s`–`120 s`
- Function URL auth: `AWS_IAM` or Bearer token via `THERMAL_WORKER_API_KEY`

### Google Cloud Run & Fly.io

The default container image listens on `0.0.0.0:8090` (respecting `PORT`) and serves `GET /health`:

```bash
# Google Cloud Run
gcloud run deploy thermal-worker \
  --image <registry>/mutinybim-thermal-worker:latest \
  --port 8090 \
  --memory 2Gi \
  --min-instances 0

# Fly.io (with fly.toml internal_port = 8090, auto_stop_machines = "stop")
fly deploy --dockerfile services/thermal-worker/Dockerfile
```

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `8090` | HTTP server listen port. |
| `HOST` | `0.0.0.0` | HTTP server bind address. |
| `ENERGYPLUS_BIN` | `energyplus` | Path or executable name for `"EnergyPlus version 26.1.0" software`. |
| `THERMAL_WORKER_API_KEY` | *(unset)* | Optional Bearer token required for `POST /v1/run`. |
| `THERMAL_WORKER_TIMEOUT_MS` | `60000` | Default simulation timeout in milliseconds. |
| `THERMAL_WORKER_TMPDIR` | `os.tmpdir()` | Base directory for isolated per-request temporary directories. |

## License & Third-Party Attribution

- This service (`@permitzip/thermal-worker`) is licensed under the **Apache License, Version 2.0** (see [`LICENSE`](./LICENSE)).
- This worker invokes `"EnergyPlus version 26.1.0" software`, distributed under a BSD-3-Clause license by the Alliance for Sustainable Energy, LLC and the U.S. Department of Energy. Neither the U.S. Department of Energy nor the Alliance for Sustainable Energy endorses or sponsors this service.
