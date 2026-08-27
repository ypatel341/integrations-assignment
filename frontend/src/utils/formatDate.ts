/**
 * Format an observation's effective date for display.
 */
export function formatDate(observation: Record<string, any>): string {
  const effectiveDate =
    observation.effectiveDateTime ??
    observation.effectivePeriod?.start;

  if (!effectiveDate) {
    return "Date unavailable";
  }

  const date = new Date(effectiveDate);

  if (Number.isNaN(date.getTime())) {
    return "Date unavailable";
  }

  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
