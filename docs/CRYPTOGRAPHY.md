# MutinyBIM Cryptography & Post-Quantum Policy

> **Urgent Policy (December 2026):** Aligned with **NSA Cybersecurity Advisory
> PP-26-4956** (*Immediate Actions to Push Toward Post-Quantum*, Dec. 2026
> Ver. 1.0, EO 14412) and **CNSS Policy 15 (CNSA 2.0 / CNSA 1.0)**. Algorithms
> not approved in either CNSA 2.0 or CNSA 1.0 — specifically **`P-256` (`ES256`),
> `Ed25519` (`EdDSA`), `X25519`, `DSA`, and `RSA-2048`** — are **forbidden for
> new designs** and slated for immediate remediation across existing surfaces.

## Scope: Issued Record Drawings & Formal Deliverables Only

In real AEC practice, licensed professionals sign and seal **issued record
drawings, formal calculations, and signed engineering reports** — **never** a
live, editable BIM model and **never** Git commits or pull requests.

- **Professional signing / sealing:** Applies strictly to immutable issued
  record deliverables (issued PDF drawing sets, sealed calculation packages,
  and formal engineering reports).
- **Working BIM model records:** Authorship, provenance, and review records on
  the editable BIM model (`packages/bim-kernel/src/authorship/`) are internal
  design-history and QA attribution — not a PE seal on the model.
- **Git `Signed-off-by` (`git commit -s`):** Purely the Apache-2.0 Developer
  Certificate of Origin (DCO) contributor attestation — never an engineering
  stamp or professional sign-off.

---

## Mandatory Algorithm Rules (NSA PP-26-4956 / CNSA 2.0 & Interim CNSA 1.0)

| Purpose | CNSA 2.0 Target (Preferred) | Approved Interim Fallback (CNSA 1.0 — PKI/CA Roots & Legacy Hardware Only) | Forbidden for New Code (Neither CNSA 2.0 nor 1.0) |
| --- | --- | --- | --- |
| **Digital signatures** (issued record drawings, formal calc/report deliverables, key-log checkpoints) | **NIST FIPS 204 `ML-DSA-87`** (or `ML-DSA-65` / `SLH-DSA` where constrained; **LMS/XMSS** per NIST SP 800-208 for software/firmware signing) | **ECDSA `P-384` (`ES384`)** or **`RSA-3072+` ("RSA 3K")** only where pure PQC is not yet supported by browser/CA hardware, paired with server-side `ML-DSA-87` counter-signing | Standalone `Ed25519` (`EdDSA`), `ECDSA P-256` (`ES256`), `secp256k1`, `DSA`, `RSA-2048` |
| **Certificate Authorities & roots of trust** (Step 3 of PP-26-4956) | PQC-capable CAs issuing `ML-DSA-87` chains | Verify **`RSA 3K` (≥ 3072-bit)** or **`P-384`** as the minimum base root size when updating CA/TLS providers | `RSA-2048` (legacy-only exception), `P-256` roots |
| **TLS & key establishment** (Step 2 of PP-26-4956) | **TLS 1.3** with **NIST FIPS 203 `ML-KEM-1024`** or **IETF RFC 10024** PQ/T hybrid (`SecP384r1MLKEM1024` / `X25519MLKEM768`) | **ECDH `P-384`** / **DH ≥ 3072-bit** (remove weaker curves & deprecated DH groups) | Classical-only `X25519`, `P-256 ECDH`, `RSA-2048`, TLS < 1.2 |
| **Symmetric encryption & content hashing** (evidence anchors, deliverables, cost snapshots) | **`AES-256`** (FIPS 197); **`SHA-384` or `SHA-512`** (FIPS 180-4, algorithm-agile `<alg>:<hex>`) | `sha256` accepted for legacy content-addressed digests during transition | `md5`, `sha1`, unprefixed bare hashes |

---

## Codebase Inventory & Immediate Migration Status (PP-26-4956 Steps 1–6)

| Surface | File(s) | Current Algorithm | Status & Action |
| --- | --- | --- | --- |
| **Canonical hashing & digest parser** | `packages/bim-kernel/src/authorship/canonical.ts` | `contentDigestOf()` computes `sha256`, `sha384`, or `sha512` and defaults to `sha512` for new archival pins. `matchesContentDigest()` uses the pin’s recorded algorithm. | **Compatible.** `payloadDigest()` keeps the historical synchronous `sha256` envelope format. `parseDigest()` still reads arbitrary wire names without claiming they are supported. |
| **Evidence anchors, deliverables & cost pins** | `packages/bim-kernel/src/graph/document-evidence.ts`, `drawing/deliverable-matrix.ts`, `cost/reconciliation.ts` | Shared `CONTENT_DIGEST_RE` accepts SHA-256/384/512 pins. `resolvePinnedDocumentEvidence()` computes the recorded digest against host-authorized source bytes and checks the locator. | **Document evidence byte verification is algorithm-agile.** Historical callers can keep the synchronous SHA-256 opener. SHA-384/512 verification requires Web Crypto and has no SHA-256 fallback. Other pins accepting this syntax does not, by itself, verify their bytes. |
| **Signature envelope wire format** | `packages/bim-kernel/src/authorship/envelope.ts` | Open `alg` token, up to 65,536 base64url signature characters, and exact `sha256`/`sha384`/`sha512` digest formats | **Wire format accepts stronger digests.** This does not enable signers or grant acceptance. The identity registry still reports stronger payload digests as unverifiable until hashing and provider verification are migrated. Existing SHA-256 envelopes can still be read and written. |
| **Host key-log checkpoints** | `packages/bim-kernel/src/authorship/checkpoint.ts` | `CHECKPOINT_ALG = "ed25519"` *(not approved in CNSA 1.0 or 2.0)* | **HIGH PRIORITY MIGRATION:** Add native **FIPS 204 `ml-dsa-87`** (supported natively in Node 26 / OpenSSL 3.5+) checkpoint signing & verification and deprecate standalone `ed25519`. |
| **Browser passkey sign-off** | `packages/bim-kernel/src/authorship/webauthn.ts`, `packages/bim-editor/src/contracts/bim/signing/client.ts` | `webauthn-es256` (`COSE -7`, `P-256` — *not approved in CNSA 1.0 or 2.0*) | **HIGH PRIORITY MIGRATION:** Prefer **`ES384` (`COSE -35`, `P-384`)** where authenticator hardware supports it, pair passkey assertions with mandatory **server-side `ML-DSA-87` counter-signing / timestamped PQC envelopes** immediately, and adopt PQC WebAuthn algorithms as OS/browser support ships. |
| **Add-on bundle verification** | `docs/ADD-ON-CONTRACT.md`, `packages/bim-kernel/src/packs/` | `sha256` content digests + envelope signatures | **Migrate verifier** to require `ML-DSA-87` (or NIST SP 800-208 `LMS`/`XMSS`) + `sha384`/`sha512` for newly signed packages. |
| **Render machine requests** | `packages/bim-mcp/src/render/service.ts`, `packages/bim-mcp/src/machine/signing.ts` | HMAC-SHA-384 over each request (method, path, time, time left, SHA-384 of the body) and each answer, under a shared secret of 32+ characters (with optional `MUTINYBIM_RENDER_SECRET_PREVIOUS` overlap during rotation) that never crosses the wire; compared with `timingSafeEqual` | **Compliant (CNSA 2.0 hash/MAC).** No public-key primitive is introduced. The transport is Fly's private network (provider-managed WireGuard), listed with the infrastructure row below. |
| **Script machine requests** | `packages/bim-mcp/src/machine/scripts.ts`, `packages/bim-mcp/src/machine/signing.ts` | HMAC-SHA-384 over each request (protocol name, method, path, time, SHA-384 of the body) and each answer (bound to the request's signature), under a shared secret of 32+ characters (with optional `MUTINYBIM_SCRIPT_SECRET_PREVIOUS` overlap during rotation) that never crosses the wire; compared with `timingSafeEqual`. The protocol name in each signed text keeps a render machine request from being taken as a script machine request under a shared secret. | **Compliant (CNSA 2.0 hash/MAC).** No public-key primitive is introduced. The transport is Fly's private network (provider-managed WireGuard), listed with the infrastructure row below. |
| **TLS, CAs & infrastructure** | Hosted deployment (`app.mutinybim.com`, sync servers, CI/CDN providers) | Provider-managed TLS/PKI | **PP-26-4956 Steps 2–5:** Enforce **TLS 1.3** with PQC / RFC 10024 hybrid key exchange, verify **`RSA 3K` (≥ 3072-bit) or `P-384`** CA roots with infrastructure providers, disable non-PQC weak curve defaults, and monitor for residual weak crypto (Step 6). |

---

## Rules for Contributors & Coding Agents

1. **Never add new standalone `Ed25519`, `P-256` (`ES256`), `X25519`, `DSA`, or `RSA-2048` primitives** anywhere in `packages/`, `services/`, or `apps/` — none of them are approved under CNSA 2.0 or CNSA 1.0.
2. **Default to CNSA 2.0 (`ML-DSA-87`, `ML-KEM-1024`, `SHA-384`/`SHA-512`, `AES-256`)** for all new signing, key-exchange, and archival integrity code; use **`P-384` / `RSA-3072+`** only as a documented CNSA 1.0 interim fallback for PKI/CA roots or browser/hardware endpoints that do not yet expose PQC.
3. **Always keep digests and signature algorithms agile:** validate `<alg>:<hex>` digests with `CONTENT_DIGEST_RE` / `parseDigest()` rather than hardcoding a single hash algorithm, and route all signatures through `SignatureEnvelope` so PQC algorithms (`ml-dsa-87`, `ml-dsa-65`, `slh-dsa-*`) work without schema changes.
4. **Treat `checkpoint.ts` (`ed25519`) and `webauthn.ts` (`ES256`) as active PQC remediation items**, not acceptable templates to copy for new features.
