/**
 * String helpers: the case converters `camelCase`, `pascalCase`, `snakeCase`, `kebabCase` and
 * `startCase`, plus `deburr` and `slugify`.
 * @module string
 */
export {
	camelCase,
	kebabCase,
	pascalCase,
	snakeCase,
	startCase,
} from "./case.ts";
export { deburr, type SlugifyOptions, slugify } from "./fold.ts";
