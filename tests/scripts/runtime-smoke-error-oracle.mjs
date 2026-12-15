import { equal } from "node:assert/strict";
import { isError } from "../../dist/index.js";
import { cases } from "../is-error-cases.ts";

for (const [name, value] of cases) {
	equal(isError(value), Error.isError(value), name);
}
