import type { RunSegment } from "../routing/types";

type End = "start" | "end";
export const openEndKey = (end: End): string => `kernel.open_end_${end}`;
export const openEndReasonKey = (end: End): string => `${openEndKey(end)}_reason`;

/** A new joint is not the original termination. Opening it later must require a fresh decision. */
export function withoutOpenEndMark(segment: RunSegment, end: End): RunSegment {
  const key = openEndKey(end), reason = openEndReasonKey(end);
  if (!segment.values || (segment.values[key] === undefined && segment.values[reason] === undefined)) return segment;
  const { values, ...rest } = segment;
  const kept = { ...values };
  delete kept[key];
  delete kept[reason];
  return Object.keys(kept).length ? { ...rest, values: kept } : rest;
}
