# Structural Code of Record

Model settings record the Structural code basis in the existing model-wide
`code_of_record.*` determinations. The Codes dialog has independent slots for:

| Code family | Determination key | Example reader key |
| --- | --- | --- |
| IBC | `code_of_record.structural` | `structural` |
| ASCE 7 | `code_of_record.structural.asce7` | `structural.asce7` |
| AISC 360 | `code_of_record.structural.aisc360` | `structural.aisc360` |
| ACI 318 | `code_of_record.structural.aci318` | `structural.aci318` |

Each record uses the kernel's existing `CodeOfRecord` fields and determination
history. The source or project reference is saved in the determination's
`source_reference` input. A recorded determination is the confirmed current
entry for that slot; saving an unconfirmed entry writes a `draft` determination
and leaves the current code of record unchanged. A missing recorded entry is
unresolved. The form requires a source reference when recording a new
Structural entry; older records without one remain readable and are shown as
stored.

Future calculations can use the existing kernel readers without a Structural
registry or kernel extension:

```ts
readRecordedCode(model.elements, "structural.aisc360")
```

The returned `code` contains the recorded instrument and edition. A consumer
that also needs provenance can read the corresponding model determination's
`source_reference` input. In `@permitzip/bim-script`, declare
`reads: { kinds: ["determination"] }` and read the same keys through
`ctx.model.ofKind("determination")` or `ctx.decisions.query`.
`packages/bim-script/examples/structural-code-of-record.ts` demonstrates the
read-only path.

Recording an edition does not validate its adoption, resolve conflicts with
the jurisdiction, create Model Settings design criteria, choose LRFD or ASD,
or authorize a calculation. Structural consumers must explicitly require the
specific confirmed code family and any other design inputs they need.
