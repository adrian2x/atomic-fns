/**
 * Number helpers: `clamp`, `inRange`, decimal `round`, `floor` and `ceil`, `sum`, `sumPrecise`,
 * `mean` and `formatBytes`.
 * @module number
 */
export { ceil, clamp, floor, inRange, round } from "./round.ts";
export {
	type FormatBytesOptions,
	formatBytes,
	mean,
	sum,
	sumPrecise,
} from "./stats.ts";
