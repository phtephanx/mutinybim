import type { PartInstance, PartTypeElement } from "@permitzip/bim-kernel";
import { declaredWireway, distributionKindOf, type DistributionInfo } from "./systems";

const KIND_WORDS = [
  [/utility/i, "utility"],
  [/\bct\b|current transformer|ct cabinet/i, "ct_cabinet"],
  [/meter[\s_-]*(stack|center|bank)|multi-?meter/i, "switchboard"],
  [/meter/i, "meter"],
  [/transfer switch|\bats\b/i, "ats"],
  [/generator|genset/i, "generator"],
  [/fire pump controller|jockey pump controller|controller/i, "equipment"],
  [/non[- ]?fused/i, "disconnect"],
  [/fused/i, "fused_disconnect"],
  [/disconnect|safety switch/i, "disconnect"],
  [/variable frequency|\bvfd\b/i, "vfd"],
  [/\bups\b|uninterruptible/i, "ups"],
  [/motor control|\bmcc\b/i, "mcc"],
  [/tap box|tap can|gutter|splice/i, "tap_box"],
] as const;

/** The live graph, diagram builder and class registry share priority for named equipment.
 * Even where a UPS or CT cabinet carries a kVA rating it keeps its own role. */
export function equipmentRole(part: PartInstance, type: PartTypeElement, info?: DistributionInfo | null) {
  if (declaredWireway(type)) return "tap_box";
  const words = `${type.definition.familyName} ${type.definition.typeName}`;
  const named = KIND_WORDS.find(([re]) => re.test(words))?.[1];
  if (info?.kind === "disconnect" && (named === "disconnect" || named === "fused_disconnect")) {
    if (info.fused) return "fused_disconnect";
    return info.ocpdRole === "integral_ocpd" ? "breaker_disconnect" : "disconnect";
  }
  if (named) return named;
  const kind = info?.kind ?? distributionKindOf(type, part);
  return kind === "transformer" || kind === "tap_box" ? kind : undefined;
}
