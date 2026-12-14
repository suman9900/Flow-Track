const HAS_TIMEZONE = /(Z|[+-]\d{2}:?\d{2})$/i;

/** Timestamps are stored in UTC. Treat any value without an explicit offset as UTC, never as local time. */
export function parseServerDate(value: string): Date {
  return new Date(HAS_TIMEZONE.test(value) ? value : `${value}Z`);
}

export function formatDateTimeInIndia(value: string): string {
  const date = parseServerDate(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    timeZoneName: "short",
  });
}

/** Returns YYYY-MM-DD in IST (Asia/Kolkata) to match backend daily grouping. */
export function getDateKeyInIndia(value: string | Date): string {
  const date = typeof value === "string" ? parseServerDate(value) : value;
  if (Number.isNaN(date.getTime())) return "";
  // en-CA formats dates as YYYY-MM-DD
  return date.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}
