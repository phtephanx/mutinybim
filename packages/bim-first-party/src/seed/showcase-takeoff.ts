// SPDX-License-Identifier: Apache-2.0
import { takeoffScheduleDefinition } from "@permitzip/bim-kernel";
import { EXCLUDE_GENERIC_IMPORT_STUDY } from "./showcase-generic-import-category";

export const SEAM_REVIEW_GROUP = "group-a103-seam";
export const WALL_DEVICE_TRIAL_GROUP = "group-g058-trial";
export const EXCLUDE_WALL_DEVICE_TRIAL = { path: "group_id", op: "not_equals", value: WALL_DEVICE_TRIAL_GROUP } as const;

export const EXCLUDE_WALL_STUDIES = [
  EXCLUDE_WALL_DEVICE_TRIAL, { path: "group_id", op: "not_equals", value: SEAM_REVIEW_GROUP },
] as const;

/** Keep isolated examples out of campus CAD linework and both quantity schedules. */
const EXCLUDE_SHOWCASE_STUDIES = [...EXCLUDE_WALL_STUDIES, EXCLUDE_GENERIC_IMPORT_STUDY];

export function isShowcaseStudyGroup(groupId: string | undefined): boolean {
  return EXCLUDE_SHOWCASE_STUDIES.some((filter) => filter.value === groupId);
}

export function showcaseTakeoffSchedule(name?: string) {
  const schedule = takeoffScheduleDefinition(name);
  return { ...schedule, filters: [...schedule.filters, ...EXCLUDE_SHOWCASE_STUDIES] };
}
