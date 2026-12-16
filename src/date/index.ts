/**
 * Immutable ISO date-times with floating fields or an exact UTC instant.
 *
 * @example
 * ```ts
 * import { DateTime } from "atomic-fns/date";
 *
 * DateTime.parse("2024-01-31").add({ months: 1 }).toISODate(); // "2024-02-29"
 * ```
 * @module
 */
export { DateTime } from "./date-time.ts";
