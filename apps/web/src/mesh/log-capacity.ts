import { LOG_WARN_RECORDS, MAX_OPEN_RECORDS, MAX_RECORDS } from "@doriface/mesh";

export function logFillingText(records: number | undefined): string | undefined {
  if (records === undefined || records <= LOG_WARN_RECORDS || records >= MAX_OPEN_RECORDS) return undefined;
  return `It holds ${records} of ${MAX_RECORDS} records. Past ${MAX_OPEN_RECORDS}, only removing a machine still fits.`;
}

export const logFullText = (records: number): string =>
  records < MAX_RECORDS
    ? `The mesh log is full (${records} records). Only removing a machine still fits.`
    : `The mesh log is full (${records} records). Nothing more fits, removals included.`;
