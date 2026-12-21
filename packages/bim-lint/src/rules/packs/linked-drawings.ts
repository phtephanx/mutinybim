import { canonicalBytes, elementLevel, payloadDigest, elementsOfKind, prepareUnderlayAlignment, underlayHostLevelId, fineLengthText, isCalibrated, unitSystemOf, type DrawingUnderlay } from "@permitzip/bim-kernel";
import { clip, feet } from "../format";
import type { RuleContext, RuleDef } from "../registry";

/**
 * Coordination against linked discipline drawings (DWG, DXF, vector PDF
 * underlays): a wall or column that sits off the line the drawing shows for
 * it. The measurement is the Spaces panel's Check alignment
 * (`checkUnderlayAlignment`, its default 50 mm tolerance and 600 mm search),
 * so the panel and Manage › Coordination agree. Only "shifted" counts: an
 * element the drawing doesn't show ("unmatched") is not a finding. A plan
 * drawing linked on a level is compared with that level's elements only (the
 * check's plane band would otherwise reach the floor above), and beams are
 * left out: a plan draws them dashed or not at all, and their width is a
 * guess, so a beam over a wall reads as off the wall's face.
 *
 * The finding names the element and the drawing, and its subject is the
 * drawing's revision (its file or content digest, else a fingerprint of its
 * linework), so an acceptance covers that revision only and the finding
 * comes back when a new revision is linked.
 */

const KINDS = ["wall", "column"] as const;

/** Underlays the check can read: calibrated, visible, with linework. */
function checkable(elements: RuleContext["model"]["elements"]): DrawingUnderlay[] {
  return elementsOfKind(elements, "drawing_underlay").filter((u) => isCalibrated(u) && u.vectors !== undefined && u.hidden !== true);
}

const fingerprints = new WeakMap<object, string>();

/** The drawing revision a finding is about: the original file digest or content digest when the host recorded one, else a hash of its linework. */
function revisionOf(u: DrawingUnderlay): string {
  const page = u.source.page ? `#p${u.source.page}` : "";
  // The original file's bytes name the revision best; else the host's content digest.
  const digest = u.source.sourceFileDigest ?? u.source.sourceDigest;
  if (digest) return `${u.source.ref}${page}@${digest}`;
  const vectors = u.vectors;
  if (!vectors) return `${u.source.ref}${page}`;
  let hash = fingerprints.get(vectors);
  if (hash === undefined) {
    // Alignment projects both 2D and 3D linework. Preserve the existing fingerprint for a 2D-only link.
    hash = payloadDigest(canonicalBytes(vectors.segments3d?.length ? [vectors.segments, vectors.segments3d] : vectors.segments));
    fingerprints.set(vectors, hash);
  }
  return `${u.source.ref}${page}@${hash}`;
}

/** The host is part of edit scope, independent of the drawing's own revision. */
function frameInputs(ctx: RuleContext, underlay: DrawingUnderlay): readonly string[] {
  const placement = underlay.placement;
  if (placement?.kind === "view_plane") return [placement.viewId];
  if (placement?.kind === "reference_plane") {
    const plane = ctx.model.elements[placement.referencePlaneId];
    return plane?.kind === "reference_plane" && placement.baseElevationMm === undefined
      ? [plane.id, plane.levelId] : [placement.referencePlaneId];
  }
  const levelId = underlayHostLevelId(underlay);
  return levelId ? [levelId] : [];
}

/** Prepare once per run. The lint engine chooses the candidate walls and columns. */
function drawingChecks(ctx: RuleContext) {
  const out = [];
  for (const underlay of checkable(ctx.model.elements)) {
    let query: ReturnType<typeof prepareUnderlayAlignment>;
    try {
      query = prepareUnderlayAlignment(ctx.model, underlay.id);
    } catch {
      // Its host plane is gone or no layer is visible: nothing to compare against.
      continue;
    }
    const { frame, measure } = query;
    // Reviewing the source bytes does not cover a different alignment of those bytes.
    // Delay hashing a large file until there is a finding to identify.
    let subject: string | undefined;
    const subjectOf = () => {
      if (subject !== undefined) return subject;
      const basis = payloadDigest(canonicalBytes({
        origin: frame.origin, u: frame.uAxis, v: frame.vAxis, calibration: underlay.calibration,
        hidden: [...(underlay.hiddenLayers ?? [])].sort(),
        layers: underlay.vectors?.layers.map(layer => [layer.name, layer.visible !== false]),
      }));
      subject = `drawing:${revisionOf(underlay)}@frame:${basis}`;
      return subject;
    };
    out.push({ underlay, measure, subjectOf, levelId: underlayHostLevelId(underlay), dependencyIds: frameInputs(ctx, underlay) });
  }
  return out;
}

export const linkedDrawingRules: readonly RuleDef[] = [
  {
    id: "off-linked-drawing",
    version: 1,
    pack: "coordination",
    severity: "warning",
    title: "A wall or column off the line a linked CAD or PDF drawing shows for it",
    scope: "element",
    kinds: [...KINDS],
    // A section cut, reference plane or level can move a linked drawing without editing its record.
    reads: ["drawing_underlay", "level", "view", "reference_plane"],
    available: (a) => (checkable(a.model.elements).length > 0 ? null : "No scaled CAD or vector PDF drawing is linked"),
    run: (ctx, el) => {
      const checks = ctx.once("off-linked-drawing", () => drawingChecks(ctx));
      const level = elementLevel(ctx.model.elements, el);
      for (const { underlay, measure, subjectOf, levelId, dependencyIds } of checks) {
        if (levelId !== undefined && level?.id !== levelId) continue;
        const item = measure(el);
        if (item?.status !== "shifted" || item.offsetMm === null) continue;
        const units = unitSystemOf(ctx.model);
        const name = ctx.name(el.id);
        const box = ctx.body(el.id)?.box;
        const layer = item.nearestLayer ? ` (${item.nearestLayer})` : "";
        ctx.emit({
          rule: "off-linked-drawing",
          severity: "warning",
          elementIds: [el.id, underlay.id],
          dependencyIds,
          subject: subjectOf(),
          at: box
            ? { level: level?.name ?? ctx.levelNameOf(el), x_ft: feet((box.min.x + box.max.x) / 2), y_ft: feet((box.min.y + box.max.y) / 2), z_ft: feet((box.min.z + box.max.z) / 2) }
            : { level: level?.name ?? ctx.levelNameOf(el), x_ft: 0, y_ft: 0, z_ft: 0 },
          message: clip(`${name} is ${fineLengthText(item.offsetMm, units)} off ${underlay.source.name}${layer}`),
          fix: {
            tool: "bim_move_elements",
            hint: "Check the layer, matching faces and drawing alignment before moving anything. The nearest line may be a grid.",
          },
        });
      }
    },
  },
];
