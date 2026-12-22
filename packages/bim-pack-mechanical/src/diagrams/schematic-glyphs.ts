// SPDX-License-Identifier: Apache-2.0
import type {
  OneLineItem,
  PartSection,
  Pen,
  SchematicBox,
  SchematicGlyphContext,
  SchematicRoleGlyphDef,
  Vec2,
} from "@permitzip/bim-kernel";
import { CASING_GLYPHS } from "./casing-glyphs";

/**
 * Mechanical & hydronic schematic section glyphs contributed on
 * `SCHEMATIC_ROLE_GLYPH_POINT`.
 *
 * When a modular HVAC or hydronic part type declares ordered `sections` (and
 * optional `sectionLinks`) without custom hand-drawn primitives, the kernel's
 * `composePartSchematic` resolves each section's `role` through these glyphs
 * to render an ASHRAE / ISA-style cutaway cabinet automatically.
 */

const r2 = (v: number): number => Math.round(v * 100) / 100;
const pt = (x: number, y: number): Vec2 => ({ x: r2(x), y: r2(y) });

function rectPoints(center: Vec2, w: number, h: number): Vec2[] {
  const hw = w / 2;
  const hh = h / 2;
  return [
    pt(center.x - hw, center.y - hh),
    pt(center.x + hw, center.y - hh),
    pt(center.x + hw, center.y + hh),
    pt(center.x - hw, center.y + hh),
  ];
}

function frameItem(box: SchematicBox, nodeId: string, weight: Pen = "thin", dashed = false): OneLineItem {
  return {
    shape: "polyline",
    points: rectPoints(box.center, box.widthMm, box.heightMm),
    closed: true,
    weight,
    nodeId,
    ...(dashed ? { dashed: true } : {}),
  };
}

function lineItem(a: Vec2, b: Vec2, nodeId: string, weight: Pen = "thin", dashed = false): OneLineItem {
  return {
    shape: "line",
    points: [a, b],
    weight,
    nodeId,
    ...(dashed ? { dashed: true } : {}),
  };
}

function bottomTag(box: SchematicBox, text: string, nodeId: string): OneLineItem {
  const short = text.slice(0, 10);
  return {
    shape: "text",
    // Just below the section box (text hangs down from `at`), inside the cabinet's bottom padding.
    at: pt(box.center.x - box.widthMm / 2, box.center.y - box.heightMm / 2 - 0.5),
    widthMm: box.widthMm,
    lines: [{ text: short }],
    nodeId,
    align: "center",
  };
}

function centerTag(box: SchematicBox, text: string, nodeId: string, yOffset = 1.2): OneLineItem {
  const short = text.slice(0, 10);
  return {
    shape: "text",
    at: pt(box.center.x - box.widthMm / 2, box.center.y + yOffset),
    widthMm: box.widthMm,
    lines: [{ text: short, bold: true }],
    nodeId,
    align: "center",
  };
}

function chevron(tip: Vec2, dir: 1 | -1, nodeId: string, size = 1.6, weight: Pen = "medium"): OneLineItem {
  return {
    shape: "polyline",
    points: [
      pt(tip.x - dir * size, tip.y + size * 0.6),
      tip,
      pt(tip.x - dir * size, tip.y - size * 0.6),
    ],
    weight,
    nodeId,
  };
}

function labelFor(section: PartSection, fallback: string): string {
  const explicit = section.schematic?.label?.trim();
  return explicit && explicit.length > 0 ? explicit : fallback;
}

function stringParam(values: Readonly<Record<string, unknown>>, ...keys: readonly string[]): string | null {
  for (const k of keys) {
    const v = values[k];
    if (typeof v === "string" && v.trim().length > 0) return v.trim();
  }
  return null;
}

function numberParam(values: Readonly<Record<string, unknown>>, ...keys: readonly string[]): number | null {
  for (const k of keys) {
    const v = values[k];
    if (typeof v === "number" && Number.isFinite(v)) return v;
  }
  return null;
}

/**
 * ASHRAE finned-tube serpentine coil centered in `box`: horizontal tube passes joined by
 * smooth 180-degree semicircular return bends, with supply/return header dots on the left.
 */
function serpentineCoil(
  box: SchematicBox,
  nodeId: string,
  passes: number,
  options: { readonly filledHeaders?: boolean; readonly drainPan?: boolean; readonly yOffset?: number } = {},
): OneLineItem[] {
  const { center: c, widthMm: w, heightMm: h } = box;
  const cy = c.y + (options.yOffset ?? 0);
  const availH = h * (options.drainPan ? 0.56 : 0.64);
  const pitch = availH / Math.max(1, passes - 1);
  const bendR = pitch / 2;
  const straightHalf = Math.max(1.2, w * 0.34 - bendR);
  const leftX = c.x - straightHalf;
  const rightX = c.x + straightHalf;
  const topY = cy + availH / 2;
  const out: OneLineItem[] = [];

  for (let i = 0; i < passes; i++) {
    const y = topY - i * pitch;
    out.push(lineItem(pt(leftX, y), pt(rightX, y), nodeId, "medium"));
    if (i < passes - 1) {
      const midY = y - bendR;
      const onRight = i % 2 === 0;
      out.push({
        shape: "arc",
        center: pt(onRight ? rightX : leftX, midY),
        radiusMm: r2(bendR),
        startDeg: onRight ? -90 : 90,
        sweepDeg: 180,
        weight: "medium",
        nodeId,
      });
    }
  }

  // Supply (top-left) and return (bottom-left or bottom-right) header connection dots
  const botY = topY - (passes - 1) * pitch;
  const botHeaderX = passes % 2 === 1 ? rightX : leftX;
  const dotR = 0.48;
  out.push(
    {
      shape: "circle",
      center: pt(leftX, topY),
      radiusMm: dotR,
      weight: "thin",
      nodeId,
      ...(options.filledHeaders ? { fill: "solid" as const } : { fill: "mask" as const }),
    },
    {
      shape: "circle",
      center: pt(botHeaderX, botY),
      radiusMm: dotR,
      weight: "thin",
      nodeId,
      ...(options.filledHeaders ? { fill: "solid" as const } : { fill: "mask" as const }),
    },
  );

  // Optional condensate drain pan tray below cooling coils
  if (options.drainPan) {
    const panTop = botY - 1.05;
    const panBot = panTop - 0.75;
    const panHalf = w * 0.36;
    out.push({
      shape: "polyline",
      points: [
        pt(c.x - panHalf, panTop),
        pt(c.x - panHalf + 0.65, panBot),
        pt(c.x + panHalf - 0.65, panBot),
        pt(c.x + panHalf, panTop),
      ],
      weight: "thin",
      nodeId,
    });
  }
  return out;
}

/** Crisp resistor-style electric heating element centered between two bus bars. */
function electricHeaterElement(box: SchematicBox, nodeId: string): OneLineItem[] {
  const { center: c, widthMm: w, heightMm: h } = box;
  const hw = w * 0.24;
  const hh = h * 0.33;
  const turns = 5;
  const pts: Vec2[] = [pt(c.x, c.y + hh)];
  for (let i = 0; i < turns; i++) {
    const t = (i + 0.5) / turns;
    const y = c.y + hh - t * (hh * 2);
    pts.push(pt(c.x + (i % 2 === 0 ? hw : -hw), y));
  }
  pts.push(pt(c.x, c.y - hh));
  return [
    { shape: "polyline", points: pts, weight: "medium", nodeId },
    lineItem(pt(c.x - hw, c.y + hh), pt(c.x + hw, c.y + hh), nodeId, "thin"),
    lineItem(pt(c.x - hw, c.y - hh), pt(c.x + hw, c.y - hh), nodeId, "thin"),
  ];
}

/**
 * Classic ASHRAE centrifugal fan scroll: concentric wheel + hub + four impeller blades +
 * watertight top-horizontal discharge housing tangent to the scroll circle.
 */
function fanSymbol(center: Vec2, radius: number, nodeId: string): OneLineItem[] {
  const r = r2(radius);
  const hubR = r2(Math.max(0.65, r * 0.26));
  const bladeIn = hubR;
  const bladeOut = r * 0.76;
  const throatFrac = 0.14;
  const throatX = center.x + Math.sqrt(1 - throatFrac * throatFrac) * r;
  const throatY = center.y + throatFrac * r;
  const outletX = center.x + r * 1.28;

  const out: OneLineItem[] = [
    { shape: "circle", center, radiusMm: r, weight: "medium", nodeId },
    { shape: "circle", center, radiusMm: hubR, weight: "thin", nodeId },
    // Watertight top-horizontal tangential discharge housing
    {
      shape: "polyline",
      points: [
        pt(center.x, center.y + r),
        pt(outletX, center.y + r),
        pt(outletX, throatY),
        pt(throatX, throatY),
      ],
      weight: "medium",
      nodeId,
    },
  ];

  // Four crisp 45-degree radial wheel ticks inside the scroll
  for (const deg of [45, 135, 225, 315]) {
    const rad = (deg * Math.PI) / 180;
    const cs = Math.cos(rad);
    const sn = Math.sin(rad);
    out.push(
      lineItem(
        pt(center.x + bladeIn * cs, center.y + bladeIn * sn),
        pt(center.x + bladeOut * cs, center.y + bladeOut * sn),
        nodeId,
        "thin",
      ),
    );
  }
  return out;
}

/** Horizontal rounded-end shell-and-tube barrel centered in `box`. */
function shellAndTubeBarrel(box: SchematicBox, nodeId: string, tubeCount = 3): OneLineItem[] {
  const { center: c, widthMm: w, heightMm: h } = box;
  const capR = Math.min(h * 0.28, w * 0.22);
  const straightHalf = Math.max(1.2, w * 0.38 - capR);
  const leftX = c.x - straightHalf;
  const rightX = c.x + straightHalf;
  const out: OneLineItem[] = [
    lineItem(pt(leftX, c.y + capR), pt(rightX, c.y + capR), nodeId, "medium"),
    lineItem(pt(leftX, c.y - capR), pt(rightX, c.y - capR), nodeId, "medium"),
    { shape: "arc", center: pt(leftX, c.y), radiusMm: r2(capR), startDeg: 90, sweepDeg: 180, weight: "medium", nodeId },
    { shape: "arc", center: pt(rightX, c.y), radiusMm: r2(capR), startDeg: -90, sweepDeg: 180, weight: "medium", nodeId },
  ];
  for (let i = 0; i < tubeCount; i++) {
    const frac = tubeCount === 1 ? 0 : (i / (tubeCount - 1) - 0.5) * 1.15;
    const ty = c.y + frac * capR;
    out.push(lineItem(pt(leftX - capR * 0.45, ty), pt(rightX + capR * 0.45, ty), nodeId, "thin"));
  }
  return out;
}

function renderTank(section: PartSection, box: SchematicBox, ctx: SchematicGlyphContext, fallbackTag: string): OneLineItem[] {
  const { center: c, widthMm: w, heightMm: h } = box;
  const rx = Math.min(w * 0.34, h * 0.28);
  const bodyH = Math.max(2, h * 0.42);
  const topBodyY = c.y + bodyH / 2;
  const botBodyY = c.y - bodyH / 2;
  return [
    lineItem(pt(c.x - rx, botBodyY), pt(c.x - rx, topBodyY), ctx.nodeId, "medium"),
    lineItem(pt(c.x + rx, botBodyY), pt(c.x + rx, topBodyY), ctx.nodeId, "medium"),
    { shape: "arc", center: pt(c.x, topBodyY), radiusMm: r2(rx), startDeg: 0, sweepDeg: 180, weight: "medium", nodeId: ctx.nodeId },
    { shape: "arc", center: pt(c.x, botBodyY), radiusMm: r2(rx), startDeg: 180, sweepDeg: 180, weight: "medium", nodeId: ctx.nodeId },
    lineItem(pt(c.x - rx * 0.72, c.y), pt(c.x + rx * 0.72, c.y), ctx.nodeId, "thin", true),
    bottomTag(box, labelFor(section, fallbackTag), ctx.nodeId),
  ];
}

const CUTAWAY_GLYPHS: readonly SchematicRoleGlyphDef[] = [
  // ------------------------------------------------------------------ Air-side sections
  {
    role: "intake",
    label: "Outdoor air intake",
    defaultWidthMm: 10,
    defaultHeightMm: 11,
    render(section, box, ctx) {
      const { center: c, widthMm: w, heightMm: h } = box;
      // Clean ASHRAE weather louver: left & right vertical jamb rails + 4 parallel angled blades
      const jambX = w * 0.28;
      const topY = c.y + h * 0.34;
      const botY = c.y - h * 0.34;
      const blades = 4;
      const span = topY - botY - 1.1;
      const out: OneLineItem[] = [
        frameItem(box, ctx.nodeId, "thin"),
        lineItem(pt(c.x - jambX, botY), pt(c.x - jambX, topY), ctx.nodeId, "thin"),
        lineItem(pt(c.x + jambX, botY), pt(c.x + jambX, topY), ctx.nodeId, "thin"),
      ];
      for (let i = 0; i < blades; i++) {
        const yLeft = topY - (span * i) / (blades - 1);
        out.push(lineItem(pt(c.x - jambX, yLeft), pt(c.x + jambX, yLeft - 1.1), ctx.nodeId, "medium"));
      }
      out.push(bottomTag(box, labelFor(section, "OA"), ctx.nodeId));
      return out;
    },
  },
  {
    role: "return",
    label: "Return air plenum",
    defaultWidthMm: 10,
    defaultHeightMm: 11,
    render(section, box, ctx) {
      const { center: c, widthMm: w } = box;
      return [
        frameItem(box, ctx.nodeId, "thin"),
        lineItem(pt(c.x - w * 0.3, c.y), pt(c.x + w * 0.3, c.y), ctx.nodeId, "medium", true),
        chevron(pt(c.x + w * 0.3, c.y), 1, ctx.nodeId, 1.7),
        bottomTag(box, labelFor(section, "RA"), ctx.nodeId),
      ];
    },
  },
  {
    role: "exhaust",
    label: "Exhaust air section",
    defaultWidthMm: 10,
    defaultHeightMm: 11,
    render(section, box, ctx) {
      const { center: c, widthMm: w, heightMm: h } = box;
      const powered = ctx.values["powered"] === true;
      return [
        frameItem(box, ctx.nodeId, "thin"),
        ...(powered
          ? fanSymbol(pt(c.x - 0.5, c.y), Math.min(w, h) * 0.27, ctx.nodeId)
          : [
              lineItem(pt(c.x - w * 0.3, c.y), pt(c.x + w * 0.3, c.y), ctx.nodeId, "medium", true),
              chevron(pt(c.x - w * 0.3, c.y), -1, ctx.nodeId, 1.7),
            ]),
        bottomTag(box, labelFor(section, powered ? "PE" : "EA"), ctx.nodeId),
      ];
    },
  },
  {
    role: "powered_exhaust",
    label: "Powered exhaust section",
    defaultWidthMm: 12,
    defaultHeightMm: 11,
    render(section, box, ctx) {
      const { center: c, widthMm: w, heightMm: h } = box;
      const r = Math.min(w, h) * 0.27;
      return [
        frameItem(box, ctx.nodeId, "thin"),
        ...fanSymbol(pt(c.x - 0.5, c.y), r, ctx.nodeId),
        bottomTag(box, labelFor(section, "PE"), ctx.nodeId),
      ];
    },
  },
  {
    role: "supply",
    label: "Supply discharge plenum",
    defaultWidthMm: 10,
    defaultHeightMm: 11,
    render(section, box, ctx) {
      const { center: c, widthMm: w } = box;
      return [
        frameItem(box, ctx.nodeId, "thin"),
        lineItem(pt(c.x - w * 0.3, c.y), pt(c.x + w * 0.3, c.y), ctx.nodeId, "medium"),
        chevron(pt(c.x + w * 0.3, c.y), 1, ctx.nodeId, 1.7),
        bottomTag(box, labelFor(section, "SA"), ctx.nodeId),
      ];
    },
  },
  {
    role: "relief",
    label: "Relief air damper",
    defaultWidthMm: 10,
    defaultHeightMm: 11,
    render(section, box, ctx) {
      const { center: c, widthMm: w, heightMm: h } = box;
      const hw = w * 0.28;
      const ys = [c.y + h * 0.24, c.y, c.y - h * 0.24];
      const out: OneLineItem[] = [frameItem(box, ctx.nodeId, "thin")];
      for (const y of ys) {
        out.push(
          lineItem(pt(c.x - hw, y), pt(c.x + hw, y - 0.9), ctx.nodeId, "medium"),
          { shape: "circle", center: pt(c.x - hw, y), radiusMm: 0.42, weight: "thin", nodeId: ctx.nodeId },
        );
      }
      out.push(bottomTag(box, labelFor(section, "RLA"), ctx.nodeId));
      return out;
    },
  },
  {
    role: "mixing_box",
    label: "Mixing box / economizer",
    defaultWidthMm: 12,
    defaultHeightMm: 11,
    render(section, box, ctx) {
      const { center: c, widthMm: w, heightMm: h } = box;
      const hw = w * 0.3;
      const hh = h * 0.28;
      return [
        frameItem(box, ctx.nodeId, "thin"),
        // Opposed-blade OA + RA dampers meeting cleanly at center pivot
        lineItem(pt(c.x - hw, c.y + hh), pt(c.x + hw, c.y - hh), ctx.nodeId, "medium"),
        lineItem(pt(c.x - hw, c.y - hh), pt(c.x + hw, c.y + hh), ctx.nodeId, "medium"),
        { shape: "circle", center: c, radiusMm: 0.65, weight: "medium", nodeId: ctx.nodeId, fill: "mask" },
        bottomTag(box, labelFor(section, "MIX"), ctx.nodeId),
      ];
    },
  },
  {
    role: "damper",
    label: "Control / volume damper",
    defaultWidthMm: 9,
    defaultHeightMm: 11,
    render(section, box, ctx) {
      const { center: c, widthMm: w, heightMm: h } = box;
      const hw = w * 0.28;
      const hh = h * 0.3;
      return [
        frameItem(box, ctx.nodeId, "thin"),
        lineItem(pt(c.x - hw, c.y - hh), pt(c.x + hw, c.y + hh), ctx.nodeId, "medium"),
        { shape: "circle", center: c, radiusMm: 0.65, weight: "medium", nodeId: ctx.nodeId, fill: "mask" },
        bottomTag(box, labelFor(section, "DMP"), ctx.nodeId),
      ];
    },
  },
  {
    role: "filter",
    label: "Air filter bank",
    defaultWidthMm: 10,
    defaultHeightMm: 11,
    render(section, box, ctx) {
      const { center: c, widthMm: w, heightMm: h } = box;
      // Clean ASHRAE V-bank pleated filter: solid crisp symmetrical pleats inside thin rack rails
      const railX = w * 0.28;
      const pleatX = w * 0.2;
      const topY = c.y + h * 0.35;
      const botY = c.y - h * 0.35;
      const pleats = 6;
      const pts: Vec2[] = [];
      for (let i = 0; i <= pleats; i++) {
        const y = topY - ((topY - botY) * i) / pleats;
        const x = c.x + (i % 2 === 0 ? -pleatX : pleatX);
        pts.push(pt(x, y));
      }
      const merv = numberParam(ctx.values, "merv", "merv_rating");
      const tag = labelFor(section, merv !== null ? `M${Math.round(merv)}` : "FLT");
      return [
        frameItem(box, ctx.nodeId, "thin"),
        lineItem(pt(c.x - railX, botY), pt(c.x - railX, topY), ctx.nodeId, "thin"),
        lineItem(pt(c.x + railX, botY), pt(c.x + railX, topY), ctx.nodeId, "thin"),
        { shape: "polyline", points: pts, weight: "medium", nodeId: ctx.nodeId },
        bottomTag(box, tag, ctx.nodeId),
      ];
    },
  },
  {
    role: "preheat",
    label: "Preheat coil",
    defaultWidthMm: 10,
    defaultHeightMm: 11,
    render(section, box, ctx) {
      return [
        frameItem(box, ctx.nodeId, "thin"),
        ...serpentineCoil(box, ctx.nodeId, 3, { filledHeaders: false }),
        bottomTag(box, labelFor(section, "PH"), ctx.nodeId),
      ];
    },
  },
  {
    role: "cooling_coil",
    label: "Cooling coil",
    defaultWidthMm: 11,
    defaultHeightMm: 11,
    render(section, box, ctx) {
      const medium = stringParam(ctx.values, "medium", "coil_type", "cooling_type")?.toLowerCase();
      const tag = labelFor(section, medium === "dx" || medium === "refrigerant" ? "DX" : "CC");
      return [
        frameItem(box, ctx.nodeId, "thin"),
        ...serpentineCoil(box, ctx.nodeId, 4, { filledHeaders: true, drainPan: true, yOffset: 0.5 }),
        bottomTag(box, tag, ctx.nodeId),
      ];
    },
  },
  {
    role: "heating_coil",
    label: "Heating coil",
    defaultWidthMm: 11,
    defaultHeightMm: 11,
    render(section, box, ctx) {
      const medium = stringParam(ctx.values, "medium", "coil_type", "heating_type")?.toLowerCase();
      const tag = labelFor(section, medium === "electric" ? "EL" : medium === "gas" ? "GAS" : "HC");
      return [
        frameItem(box, ctx.nodeId, "thin"),
        ...(medium === "electric"
          ? electricHeaterElement(box, ctx.nodeId)
          : serpentineCoil(box, ctx.nodeId, 3, { filledHeaders: false })),
        bottomTag(box, tag, ctx.nodeId),
      ];
    },
  },
  {
    role: "reheat",
    label: "Reheat coil",
    defaultWidthMm: 10,
    defaultHeightMm: 11,
    render(section, box, ctx) {
      const kw = numberParam(ctx.values, "kw", "heater_kw");
      const tag = labelFor(section, kw !== null && kw > 0 ? `${Math.round(kw * 10) / 10}kW` : "RH");
      return [
        frameItem(box, ctx.nodeId, "thin"),
        ...(kw !== null && kw > 0
          ? electricHeaterElement(box, ctx.nodeId)
          : serpentineCoil(box, ctx.nodeId, 3, { filledHeaders: false })),
        bottomTag(box, tag, ctx.nodeId),
      ];
    },
  },
  {
    role: "fan",
    label: "Centrifugal fan",
    defaultWidthMm: 12,
    defaultHeightMm: 11,
    render(section, box, ctx) {
      const { center: c, widthMm: w, heightMm: h } = box;
      const r = Math.min(w, h) * 0.28;
      return [
        frameItem(box, ctx.nodeId, "thin"),
        ...fanSymbol(pt(c.x - r * 0.18, c.y), r, ctx.nodeId),
        bottomTag(box, labelFor(section, "FAN"), ctx.nodeId),
      ];
    },
  },
  {
    role: "heat_recovery",
    label: "Heat / energy recovery core",
    defaultWidthMm: 12,
    defaultHeightMm: 11,
    render(section, box, ctx) {
      const { center: c, widthMm: w, heightMm: h } = box;
      const kind = stringParam(ctx.values, "recovery_type", "core_type")?.toLowerCase();
      if (kind === "wheel" || kind === "enthalpy_wheel") {
        const r = Math.min(w, h) * 0.32;
        const out: OneLineItem[] = [
          frameItem(box, ctx.nodeId, "thin"),
          { shape: "circle", center: c, radiusMm: r2(r), weight: "medium", nodeId: ctx.nodeId },
          { shape: "circle", center: c, radiusMm: r2(r * 0.24), weight: "thin", nodeId: ctx.nodeId },
        ];
        for (const deg of [0, 60, 120, 180, 240, 300]) {
          const rad = (deg * Math.PI) / 180;
          out.push(
            lineItem(
              pt(c.x + r * 0.24 * Math.cos(rad), c.y + r * 0.24 * Math.sin(rad)),
              pt(c.x + r * Math.cos(rad), c.y + r * Math.sin(rad)),
              ctx.nodeId,
              "thin",
            ),
          );
        }
        out.push(bottomTag(box, labelFor(section, "ERV"), ctx.nodeId));
        return out;
      }
      // True 45-degree cross-flow plate exchanger diamond with exact interior plate intersections
      const d = Math.min(w, h) * 0.34;
      const mid = d * 0.5;
      return [
        frameItem(box, ctx.nodeId, "thin"),
        {
          shape: "polyline",
          points: [pt(c.x, c.y + d), pt(c.x + d, c.y), pt(c.x, c.y - d), pt(c.x - d, c.y)],
          closed: true,
          weight: "medium",
          nodeId: ctx.nodeId,
        },
        // Cross-flow plates terminating squarely on the diamond edges
        lineItem(pt(c.x - mid, c.y + mid), pt(c.x + mid, c.y - mid), ctx.nodeId, "thin"),
        lineItem(pt(c.x - mid, c.y - mid), pt(c.x + mid, c.y + mid), ctx.nodeId, "thin"),
        bottomTag(box, labelFor(section, "HRV"), ctx.nodeId),
      ];
    },
  },
  {
    role: "humidifier",
    label: "Humidifier grid",
    defaultWidthMm: 10,
    defaultHeightMm: 11,
    render(section, box, ctx) {
      const { center: c, widthMm: w, heightMm: h } = box;
      const topY = c.y + h * 0.32;
      const botY = c.y - h * 0.32;
      const headerX = c.x - w * 0.22;
      const tipX = c.x + w * 0.26;
      return [
        frameItem(box, ctx.nodeId, "thin"),
        lineItem(pt(headerX, botY), pt(headerX, topY), ctx.nodeId, "medium"),
        lineItem(pt(headerX, topY - 0.6), pt(tipX, topY - 0.6), ctx.nodeId, "thin"),
        lineItem(pt(headerX, c.y), pt(tipX, c.y), ctx.nodeId, "thin"),
        lineItem(pt(headerX, botY + 0.6), pt(tipX, botY + 0.6), ctx.nodeId, "thin"),
        bottomTag(box, labelFor(section, "HUM"), ctx.nodeId),
      ];
    },
  },
  {
    role: "attenuator",
    label: "Sound attenuator",
    defaultWidthMm: 11,
    defaultHeightMm: 11,
    render(section, box, ctx) {
      const { center: c, widthMm: w, heightMm: h } = box;
      const hw = w * 0.34;
      const podH = h * 0.1;
      const y1 = c.y + h * 0.18;
      const y2 = c.y - h * 0.18;
      const pod = (py: number): OneLineItem => ({
        shape: "polyline",
        points: [pt(c.x - hw, py), pt(c.x - hw * 0.55, py + podH), pt(c.x + hw * 0.55, py + podH), pt(c.x + hw, py), pt(c.x + hw * 0.55, py - podH), pt(c.x - hw * 0.55, py - podH)],
        closed: true,
        weight: "medium",
        nodeId: ctx.nodeId,
      });
      return [
        frameItem(box, ctx.nodeId, "thin"),
        pod(y1),
        pod(y2),
        bottomTag(box, labelFor(section, "ATT"), ctx.nodeId),
      ];
    },
  },

  // ------------------------------------------------------------------ Hydronic & central plant sections
  {
    role: "chiller",
    label: "Chiller",
    defaultWidthMm: 16,
    defaultHeightMm: 12,
    render(section, box, ctx) {
      const { center: c, widthMm: w, heightMm: h } = box;
      const barrelW = w * 0.72;
      const barrelH = h * 0.22;
      return [
        frameItem(box, ctx.nodeId, "medium"),
        { shape: "polyline", points: rectPoints(pt(c.x, c.y + h * 0.22), barrelW, barrelH), closed: true, weight: "thin", nodeId: ctx.nodeId },
        { shape: "polyline", points: rectPoints(pt(c.x, c.y - h * 0.22), barrelW, barrelH), closed: true, weight: "thin", nodeId: ctx.nodeId },
        { shape: "circle", center: pt(c.x + barrelW * 0.22, c.y), radiusMm: 1.5, weight: "medium", nodeId: ctx.nodeId, fill: "mask" },
        bottomTag(box, labelFor(section, "CH"), ctx.nodeId),
      ];
    },
  },
  {
    role: "boiler",
    label: "Boiler",
    defaultWidthMm: 14,
    defaultHeightMm: 12,
    render(section, box, ctx) {
      const { center: c, widthMm: w, heightMm: h } = box;
      const hw = w * 0.28;
      const flameBase = c.y - h * 0.3;
      return [
        frameItem(box, ctx.nodeId, "medium"),
        lineItem(pt(c.x - hw, c.y + h * 0.26), pt(c.x + hw, c.y + h * 0.26), ctx.nodeId, "medium"),
        lineItem(pt(c.x - hw, c.y + h * 0.08), pt(c.x + hw, c.y + h * 0.08), ctx.nodeId, "medium"),
        {
          shape: "polyline",
          points: [pt(c.x - hw * 0.65, flameBase), pt(c.x, flameBase + h * 0.28), pt(c.x + hw * 0.65, flameBase)],
          closed: true,
          weight: "thin",
          nodeId: ctx.nodeId,
        },
        bottomTag(box, labelFor(section, "BLR"), ctx.nodeId),
      ];
    },
  },
  {
    role: "pump",
    label: "Hydronic pump",
    defaultWidthMm: 11,
    defaultHeightMm: 11,
    render(section, box, ctx) {
      const { center: c, widthMm: w, heightMm: h } = box;
      const r = Math.min(w, h) * 0.32;
      // Classic ISA centrifugal pump: circle + exact inscribed equilateral triangle (0, 120, 240 deg) + base
      const s60 = Math.sqrt(3) / 2;
      return [
        frameItem(box, ctx.nodeId, "thin"),
        { shape: "circle", center: c, radiusMm: r2(r), weight: "medium", nodeId: ctx.nodeId },
        {
          shape: "polyline",
          points: [pt(c.x + r, c.y), pt(c.x - r * 0.5, c.y + r * s60), pt(c.x - r * 0.5, c.y - r * s60)],
          closed: true,
          weight: "thin",
          nodeId: ctx.nodeId,
        },
        lineItem(pt(c.x - r * 0.8, c.y - r), pt(c.x + r * 0.8, c.y - r), ctx.nodeId, "medium"),
        bottomTag(box, labelFor(section, "P"), ctx.nodeId),
      ];
    },
  },
  {
    role: "cooling_tower",
    label: "Cooling tower / fluid cooler",
    defaultWidthMm: 15,
    defaultHeightMm: 12,
    render(section, box, ctx) {
      const { center: c, widthMm: w, heightMm: h } = box;
      const hw = w * 0.38;
      const topY = c.y + h * 0.36;
      const botY = c.y - h * 0.36;
      return [
        {
          shape: "polyline",
          points: [pt(c.x - hw, botY), pt(c.x - hw * 0.72, topY), pt(c.x + hw * 0.72, topY), pt(c.x + hw, botY)],
          closed: true,
          weight: "medium",
          nodeId: ctx.nodeId,
        },
        lineItem(pt(c.x - hw * 0.55, c.y + h * 0.1), pt(c.x + hw * 0.55, c.y + h * 0.1), ctx.nodeId, "thin", true),
        lineItem(pt(c.x - hw * 0.72, c.y - h * 0.14), pt(c.x + hw * 0.72, c.y - h * 0.14), ctx.nodeId, "thin"),
        { shape: "circle", center: pt(c.x, topY - 1.1), radiusMm: 1.0, weight: "thin", nodeId: ctx.nodeId },
        bottomTag(box, labelFor(section, "CT"), ctx.nodeId),
      ];
    },
  },
  {
    role: "heat_exchanger",
    label: "Heat exchanger",
    defaultWidthMm: 12,
    defaultHeightMm: 11,
    render(section, box, ctx) {
      const { center: c, widthMm: w, heightMm: h } = box;
      const r = Math.min(w, h) * 0.32;
      return [
        frameItem(box, ctx.nodeId, "thin"),
        { shape: "circle", center: c, radiusMm: r2(r), weight: "medium", nodeId: ctx.nodeId },
        // Classic ISA heat-transfer wave landing cleanly on left/right circle endpoints
        {
          shape: "polyline",
          points: [
            pt(c.x - r, c.y),
            pt(c.x - r * 0.35, c.y + r * 0.55),
            pt(c.x + r * 0.35, c.y - r * 0.55),
            pt(c.x + r, c.y),
          ],
          weight: "medium",
          nodeId: ctx.nodeId,
        },
        bottomTag(box, labelFor(section, "HX"), ctx.nodeId),
      ];
    },
  },
  {
    role: "buffer_tank",
    label: "Buffer / thermal storage tank",
    defaultWidthMm: 12,
    defaultHeightMm: 12,
    render(section, box, ctx) {
      return renderTank(section, box, ctx, "TNK");
    },
  },
  {
    role: "storage_tank",
    label: "Thermal storage tank",
    defaultWidthMm: 12,
    defaultHeightMm: 12,
    render(section, box, ctx) {
      return renderTank(section, box, ctx, "STG");
    },
  },
  {
    role: "expansion_tank",
    label: "Expansion tank",
    defaultWidthMm: 10,
    defaultHeightMm: 11,
    render(section, box, ctx) {
      const { center: c, widthMm: w, heightMm: h } = box;
      const r = Math.min(w, h) * 0.32;
      return [
        frameItem(box, ctx.nodeId, "thin"),
        { shape: "circle", center: c, radiusMm: r2(r), weight: "medium", nodeId: ctx.nodeId },
        lineItem(pt(c.x - r, c.y), pt(c.x + r, c.y), ctx.nodeId, "thin", true),
        bottomTag(box, labelFor(section, "ET"), ctx.nodeId),
      ];
    },
  },
  {
    role: "air_separator",
    label: "Air & dirt separator",
    defaultWidthMm: 10,
    defaultHeightMm: 11,
    render(section, box, ctx) {
      const { center: c, widthMm: w, heightMm: h } = box;
      const rw = w * 0.56;
      const rh = h * 0.54;
      const cy = c.y - h * 0.06;
      return [
        { shape: "polyline", points: rectPoints(pt(c.x, cy), rw, rh), closed: true, weight: "medium", nodeId: ctx.nodeId },
        lineItem(pt(c.x, cy + rh / 2), pt(c.x, cy + rh / 2 + 1.5), ctx.nodeId, "thin"),
        lineItem(pt(c.x - 1.3, cy + rh / 2 + 1.5), pt(c.x + 1.3, cy + rh / 2 + 1.5), ctx.nodeId, "thin"),
        lineItem(pt(c.x - rw * 0.38, cy - rh * 0.32), pt(c.x + rw * 0.38, cy + rh * 0.32), ctx.nodeId, "thin", true),
        bottomTag(box, labelFor(section, "AS"), ctx.nodeId),
      ];
    },
  },
  {
    role: "valve",
    label: "Control / balancing valve",
    defaultWidthMm: 10,
    defaultHeightMm: 11,
    render(section, box, ctx) {
      const { center: c, widthMm: w, heightMm: h } = box;
      const hw = w * 0.32;
      const hh = h * 0.16;
      const cy = c.y - h * 0.06;
      const ways = numberParam(ctx.values, "ways", "ports");
      const valveType = stringParam(ctx.values, "valve_type")?.toLowerCase();
      const isThreeWay = ways === 3 || valveType === "3way" || valveType === "3-way" || valveType === "mixing" || valveType === "diverting";
      const out: OneLineItem[] = [
        {
          shape: "polyline",
          points: [
            pt(c.x - hw, cy + hh),
            pt(c.x - hw, cy - hh),
            pt(c.x + hw, cy + hh),
            pt(c.x + hw, cy - hh),
          ],
          closed: true,
          weight: "medium",
          nodeId: ctx.nodeId,
        },
        lineItem(pt(c.x, cy), pt(c.x, cy + hh * 1.9), ctx.nodeId, "thin"),
        { shape: "arc", center: pt(c.x, cy + hh * 1.9), radiusMm: r2(hw * 0.48), startDeg: 0, sweepDeg: 180, weight: "thin", nodeId: ctx.nodeId },
      ];
      if (isThreeWay) {
        out.push({
          shape: "polyline",
          points: [pt(c.x, cy), pt(c.x - hh, cy - hw * 0.72), pt(c.x + hh, cy - hw * 0.72)],
          closed: true,
          weight: "medium",
          nodeId: ctx.nodeId,
        });
      }
      out.push(bottomTag(box, labelFor(section, isThreeWay ? "3WV" : "CV"), ctx.nodeId));
      return out;
    },
  },
  {
    role: "compressor",
    label: "Refrigeration compressor",
    defaultWidthMm: 11,
    defaultHeightMm: 11,
    render(section, box, ctx) {
      const { center: c, widthMm: w, heightMm: h } = box;
      const r = Math.min(w, h) * 0.33;
      // Classic ISA rotary/centrifugal compressor: exact converging chords landing squarely on the circle
      const aL = (125 * Math.PI) / 180;
      const aR = (22 * Math.PI) / 180;
      const lx = r * Math.cos(aL);
      const ly = r * Math.sin(aL);
      const rx = r * Math.cos(aR);
      const ry = r * Math.sin(aR);
      return [
        frameItem(box, ctx.nodeId, "thin"),
        { shape: "circle", center: c, radiusMm: r2(r), weight: "medium", nodeId: ctx.nodeId },
        lineItem(pt(c.x + lx, c.y + ly), pt(c.x + rx, c.y + ry), ctx.nodeId, "thin"),
        lineItem(pt(c.x + lx, c.y - ly), pt(c.x + rx, c.y - ry), ctx.nodeId, "thin"),
        bottomTag(box, labelFor(section, "COMP"), ctx.nodeId),
      ];
    },
  },
  {
    role: "condenser",
    label: "Condenser coil",
    defaultWidthMm: 11,
    defaultHeightMm: 11,
    render(section, box, ctx) {
      return [
        frameItem(box, ctx.nodeId, "thin"),
        ...serpentineCoil(box, ctx.nodeId, 3, { filledHeaders: false }),
        bottomTag(box, labelFor(section, "COND"), ctx.nodeId),
      ];
    },
  },
  {
    role: "evaporator",
    label: "Evaporator coil",
    defaultWidthMm: 12,
    defaultHeightMm: 11,
    render(section, box, ctx) {
      return [
        frameItem(box, ctx.nodeId, "thin"),
        ...shellAndTubeBarrel(box, ctx.nodeId, 3),
        bottomTag(box, labelFor(section, "EVAP"), ctx.nodeId),
      ];
    },
  },

  // ------------------------------------------------------------------ Controls & instrumentation
  {
    role: "controls",
    label: "DDC controller / VFD",
    defaultWidthMm: 11,
    defaultHeightMm: 11,
    render(section, box, ctx) {
      const { center: c, widthMm: w, heightMm: h } = box;
      const r = Math.min(w, h) * 0.3;
      const kind = stringParam(ctx.values, "control_kind", "controller_type")?.toUpperCase();
      return [
        frameItem(box, ctx.nodeId, "thin", true),
        { shape: "circle", center: c, radiusMm: r2(r), weight: "medium", nodeId: ctx.nodeId },
        lineItem(pt(c.x - r, c.y), pt(c.x + r, c.y), ctx.nodeId, "thin"),
        bottomTag(box, labelFor(section, kind ?? "DDC"), ctx.nodeId),
      ];
    },
  },
  {
    role: "sensor",
    label: "Field sensor",
    defaultWidthMm: 9,
    defaultHeightMm: 10,
    render(section, box, ctx) {
      const { center: c, widthMm: w, heightMm: h } = box;
      const r = Math.min(w, h) * 0.34;
      const kind = stringParam(ctx.values, "sensor_kind", "measurement")?.toUpperCase();
      const short = labelFor(section, kind ? kind.slice(0, 3) : "T");
      return [
        { shape: "circle", center: c, radiusMm: r2(r), weight: "medium", nodeId: ctx.nodeId },
        centerTag(box, short, ctx.nodeId, 1.2),
      ];
    },
  },
  {
    role: "smoke_detector",
    label: "Duct smoke detector",
    defaultWidthMm: 10,
    defaultHeightMm: 11,
    render(section, box, ctx) {
      const { center: c, widthMm: w, heightMm: h } = box;
      const r = r2(h * 0.17);
      const head = pt(c.x, c.y + h * 0.24);
      const tube = c.y - h * 0.24;
      return [
        frameItem(box, ctx.nodeId, "thin"),
        // The airstream passes the housing's sampling tube.
        lineItem(pt(c.x - w * 0.5, c.y), pt(c.x + w * 0.5, c.y), ctx.nodeId, "thin"),
        lineItem(pt(head.x, head.y - r), pt(c.x, tube), ctx.nodeId, "medium"),
        lineItem(pt(c.x - 1.2, tube), pt(c.x + 1.2, tube), ctx.nodeId, "medium"),
        { shape: "circle", center: head, radiusMm: r, weight: "medium", nodeId: ctx.nodeId, fill: "mask" },
        { shape: "circle", center: head, radiusMm: 0.5, weight: "medium", nodeId: ctx.nodeId, fill: "solid" },
        bottomTag(box, labelFor(section, "SD"), ctx.nodeId),
      ];
    },
  },
];

export const MECHANICAL_SCHEMATIC_GLYPHS: readonly SchematicRoleGlyphDef[] = CUTAWAY_GLYPHS.map((g) => {
  const renderInCasing = CASING_GLYPHS[g.role];
  return renderInCasing ? { ...g, renderInCasing } : g;
});

export const MECHANICAL_SCHEMATIC_GLYPH_BY_ROLE: ReadonlyMap<string, SchematicRoleGlyphDef> = new Map(
  MECHANICAL_SCHEMATIC_GLYPHS.map((g) => [g.role, g] as const),
);

/** Look up a mechanical schematic role glyph by `PartSection.role`. */
export function mechanicalSchematicGlyph(role: string): SchematicRoleGlyphDef | null {
  return MECHANICAL_SCHEMATIC_GLYPH_BY_ROLE.get(role) ?? null;
}
