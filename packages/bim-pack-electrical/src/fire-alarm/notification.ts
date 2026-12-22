import { elementsOfKind, isPlaced, pushTo, type BimElement, type PartInstance } from "@permitzip/bim-kernel";
import { spaceLabel, spaceOf } from "@permitzip/bim-kernel/spaces";
import { FIRE_ALARM_AUDIBLE_DBA_PARAM, FIRE_ALARM_VISUAL_CD_PARAM, declaredNumber, fireAlarmRoleOf } from "./model";

/**
 * Where the notification appliances are, and what each one declares.
 *
 * This is an inventory by space, not a coverage check. Whether a space needs
 * visual or audible notification, how far one appliance reaches, and how much
 * output a space calls for are requirements and product data this model does
 * not hold, so none is assumed. Every space reports `coverage: "unverified"`.
 * What it does state, from the model alone: which appliances stand in which
 * space, which of them declare a visual rating and which an audible rating
 * (the two are counted apart), and which declare neither.
 */

type Elements = Readonly<Record<string, BimElement>>;

export interface NotificationAppliance {
  readonly id: string;
  readonly mark: string;
  /** Declared visual output, candela; null when the part states none. */
  readonly visualCd: number | null;
  /** Declared audible output, dBA at the product's own reference distance; null when the part states none. */
  readonly audibleDba: number | null;
}

export interface ModalityCount {
  /** Appliances in the space that declare this kind of output. */
  readonly declared: number;
  /** Marks of appliances in the space that do not. */
  readonly undeclared: readonly string[];
}

export interface SpaceNotification {
  readonly spaceId: string;
  /** The space's number and name, as labelled. */
  readonly space: string;
  readonly number: string;
  readonly name: string;
  readonly levelId: string | null;
  readonly appliances: readonly NotificationAppliance[];
  readonly visual: ModalityCount;
  readonly audible: ModalityCount;
  /** Always "unverified": no coverage requirement or reach is modeled. */
  readonly coverage: "unverified";
}

export interface NotificationInventory {
  readonly note: string;
  /** Every space on a level, including those with no appliance. A space with none says so; it does not say one is needed. */
  readonly spaces: readonly SpaceNotification[];
  /** Planned appliances have no plan location, even when they have a space hint. */
  readonly planned: readonly NotificationAppliance[];
  /** Placed appliances whose plan point falls in no space. */
  readonly outsideAnySpace: readonly NotificationAppliance[];
  /** Appliances that declare neither a visual nor an audible output. */
  readonly withoutRatings: readonly string[];
}

export const NOTIFICATION_NOTE =
  "An inventory of the notification appliances placed in each space and the outputs each declares, with visual and audible kept apart. Coverage is unverified everywhere: no requirement, reach or product data for it is modeled, so a space is never reported as covered or as failing. A space with no appliance is not a finding by itself. Planned appliances are listed separately, even with a space hint. Only spaces are containers: a plan room that no space follows is not one, and an appliance there is listed under outsideAnySpace.";

const markOf = (el: PartInstance): string => (el.mark.trim() !== "" ? el.mark.trim() : el.id);

/** A part is a notification appliance when it is a horn/strobe or declares a visual or audible output. */
export function isNotificationAppliance(elements: Elements, part: PartInstance): boolean {
  return applianceOf(elements, part) !== null;
}

function applianceOf(elements: Elements, part: PartInstance): NotificationAppliance | null {
  const visualCd = declaredNumber(elements, part, FIRE_ALARM_VISUAL_CD_PARAM);
  const audibleDba = declaredNumber(elements, part, FIRE_ALARM_AUDIBLE_DBA_PARAM);
  if (visualCd === null && audibleDba === null && fireAlarmRoleOf(elements, part) !== "horn_strobe") return null;
  return { id: part.id, mark: markOf(part), visualCd, audibleDba };
}

const modality = (list: readonly NotificationAppliance[], pick: (a: NotificationAppliance) => number | null): ModalityCount => ({
  declared: list.filter((a) => pick(a) !== null).length,
  undeclared: list.filter((a) => pick(a) === null).map((a) => a.mark),
});

/** The notification appliances by space, from the part's plan point and the spaces on its level. */
export function notificationInventory(elements: Elements): NotificationInventory {
  const parts = elementsOfKind(elements, "part").flatMap((part) => {
    const appliance = applianceOf(elements, part);
    return appliance ? [{ part, appliance }] : [];
  }).sort((a, b) => (a.part.id < b.part.id ? -1 : 1));
  const inSpace = new Map<string, NotificationAppliance[]>();
  const outsideAnySpace: NotificationAppliance[] = [];
  const planned: NotificationAppliance[] = [];
  const withoutRatings: string[] = [];
  for (const { part, appliance } of parts) {
    if (appliance.visualCd === null && appliance.audibleDba === null) withoutRatings.push(appliance.mark);
    if (!isPlaced(part)) {
      planned.push(appliance);
      continue;
    }
    const space = spaceOf(elements, part.id);
    if (!space) outsideAnySpace.push(appliance);
    else pushTo(inSpace, space.id, appliance);
  }
  const spaces = elementsOfKind(elements, "space")
    .filter((el) => el.levelId !== undefined)
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((space): SpaceNotification => {
      const appliances = inSpace.get(space.id) ?? [];
      return {
        spaceId: space.id,
        space: spaceLabel(space),
        number: space.number,
        name: space.name,
        levelId: space.levelId ?? null,
        appliances,
        visual: modality(appliances, (a) => a.visualCd),
        audible: modality(appliances, (a) => a.audibleDba),
        coverage: "unverified",
      };
    });
  return { note: NOTIFICATION_NOTE, spaces, outsideAnySpace, planned, withoutRatings };
}
