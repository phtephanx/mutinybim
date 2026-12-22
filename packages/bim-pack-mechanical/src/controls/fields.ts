// SPDX-License-Identifier: Apache-2.0
import { levelOf, locked, roomOf, roomText, type BimElement, type ElementKind, type FieldProvider, type ProviderField } from "@permitzip/bim-kernel";
import { CONTROL_POINT_KIND, isHardwarePoint, trendText } from "./points";
import { controlName, controlsIndexOf, deviceText, interlockText, NO_CONTROLLER, type ControlsIndex, type ResolvedControlPoint } from "./resolve";

/**
 * What a control point's row says beyond its own values, read from its device
 * and its control link: change those and every points list follows.
 */

type Elements = Readonly<Record<string, BimElement>>;
/** An add-on's kind on the kernel's dependency list, which is typed by the kernel's own kinds. */
const POINT_KIND = CONTROL_POINT_KIND as ElementKind;
const DEPS = { elementKinds: [POINT_KIND, "part", "part_type", "service_link", "mep_system", "zone", "space", "room", "level"] as ElementKind[] };

const derived = (path: string, label: string, why: string, read: (r: ResolvedControlPoint, elements: Elements, index: ControlsIndex) => string): ProviderField => ({
  path,
  label,
  classes: [CONTROL_POINT_KIND],
  valueType: "text",
  group: "Control point",
  writer: locked(why),
  deps: DEPS,
  read: (el, ctx) => {
    const index = controlsIndexOf(ctx.elements);
    const r = index.byId.get(el.id);
    return r ? read(r, ctx.elements, index) || null : null;
  },
});

/** Where the device stands: its room, else its level. */
function locationText(elements: Elements, r: ResolvedControlPoint): string {
  if (!r.host) return "";
  const room = roomOf(elements, r.host);
  return (room ? roomText(room) : null) ?? levelOf(elements, r.host)?.name ?? "";
}

export const CONTROL_POINT_FIELD_PROVIDER: FieldProvider = {
  id: "mechanical.control_points",
  fields: [
    derived("control.system", "System", "The unit or fan its device belongs to. Change what it serves, or the unit's mark.", (r) => r.system),
    derived("control.system_id", "System id", "The element its system is.", (r) => r.systemId),
    derived("control.device", "Device", "The element it belongs to. Change that element's mark.", (r, elements) => deviceText(elements, r)),
    derived("control.controller", "Controller", "The controller at the other end of its control link.", (r, elements) => (r.controller ? controlName(elements, r.controller.id) : NO_CONTROLLER)),
    derived("control.wiring", "Wired or network", "Read from the point type: AI, AO, BI and BO are wired to a terminal; AV, BV and MSV come over the network.", (r) => (isHardwarePoint(r.point.type) ? "Wired" : "Network")),
    derived("control.trend", "Trended", "Read from Trend, Trend interval and Trend on change of. Change those in Properties, or add them as columns.", (r) => {
      const text = trendText(r.point);
      return text === "Yes" || text === "No" ? text.toUpperCase() : text; // as the list prints its other yes/no columns
    }),
    derived("control.interlock", "Interlocked to", "The points that start, stop or release it.", (r, elements, index) => interlockText(elements, index, r)),
    derived("control.location", "Location", "The room or level its device is in.", (r, elements) => locationText(elements, r)),
    derived("control.problem", "Problem", "What the control point checks found.", (r) => r.problems.map((p) => p.message).join("; ")),
  ],
};
