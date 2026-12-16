import {
	cloneDeep,
	DateTime,
	hash,
	isEqual,
	SortedMap,
	SortedSet,
} from "../../dist/index.js";

function equal(actual, expected, label) {
	// A local Date can be clipped to NaN on just one host.
	if (!Object.is(actual, expected))
		throw new Error(`${label} expected ${expected}, received ${actual}`);
}

function checkLocal(text, native) {
	const clock = text.includes("T") ? text : `${text}T00:00`;
	const utc = new Date(`${clock}Z`).toISOString();
	const value = DateTime.parse(text);
	const local = value.toDate();
	equal(local.getTime(), native.getTime(), text);
	equal(value.toDate(undefined).getTime(), native.getTime(), text);
	equal(value.toDate() === local, false, `${text} fresh Date`);
	equal(value.toDate({ utc: true }).toISOString(), utc, text);
	equal(DateTime.fromDate(local).toISOString(), native.toISOString(), text);
	equal(value.isUTC(), false, text);
	equal(value.toISOString(), utc.slice(0, -1), text);
}

checkLocal("2024-01-31", new Date(2024, 0, 31));
checkLocal("2024-01-31T09:30:05.123", new Date(2024, 0, 31, 9, 30, 5, 123));
checkLocal("2024-03-10T02:30", new Date(2024, 2, 10, 2, 30));
checkLocal("2024-11-03T01:30", new Date(2024, 10, 3, 1, 30));

// setFullYear avoids the numeric constructor's 1900 pivot, even on leap day.
for (const year of [0, 7, 99]) {
	const day = year === 0 ? 29 : 28;
	const native = new Date(2000, 1, day, 9, 30, 5, 4);
	native.setFullYear(year, 1, day);
	checkLocal(`${String(year).padStart(4, "0")}-02-${day}T09:30:05.004`, native);
}

for (const [text, native] of [
	["-271821-04-19T00:00:00.001", new Date(-271821, 3, 19, 0, 0, 0, 1)],
	["-271821-04-19T23:59:59.999", new Date(-271821, 3, 19, 23, 59, 59, 999)],
	["-271821-04-20T00:00", new Date(-271821, 3, 20)],
	["+275760-09-13T00:00", new Date(275760, 8, 13)],
	["+275760-09-13T00:00:00.001", new Date(275760, 8, 13, 0, 0, 0, 1)],
	["+275760-09-13T23:59:59.999", new Date(275760, 8, 13, 23, 59, 59, 999)],
]) {
	const local = DateTime.parse(text).toDate();
	equal(Date.prototype.getTime.call(local), native.getTime(), text);
}

// Editing the wall clock must never normalize away the New York spring gap.
for (const suffix of ["", "Z"]) {
	const start = DateTime.parse(`2024-03-09T02:30${suffix}`);
	for (const result of [
		start.with({ day: 10 }),
		start.add({ days: 1 }),
		start.add({ hours: 24 }),
	]) {
		equal(result.toISOString(), `2024-03-10T02:30:00.000${suffix}`, "gap");
	}
}

const display = new Intl.DateTimeFormat("en-GB", {
	timeZone: "UTC",
	dateStyle: "long",
	timeStyle: "long",
});
for (const text of [
	"2024-05-01T00:30:00.123Z",
	"2024-03-10T02:30Z",
	"2024-11-03T05:30Z",
	"2024-11-03T06:30Z",
]) {
	const date = new Date(text);
	const value = DateTime.fromDate(date);
	equal(value.isUTC(), true, text);
	equal(value.equals(DateTime.parse(text)), true, text);
	for (const field of [
		"FullYear",
		"Month",
		"Date",
		"Day",
		"Hours",
		"Minutes",
		"Seconds",
		"Milliseconds",
	]) {
		const getter = `getUTC${field}`;
		const expected = date[getter]() + (field === "Month" ? 1 : 0);
		equal(value[getter](), expected, `${text} ${getter}`);
		equal(value[`get${field}`](), expected, `${text} get${field}`);
	}
	equal(value.getTime(), date.getTime(), text);
	equal(value.toISOString(), date.toISOString(), text);
	equal(value.toUTCString(), date.toUTCString(), text);
	equal(value.toJSON(), date.toJSON(), text);
	const copy = value.toDate();
	equal(copy.getTime(), date.getTime(), text);
	equal(value.toDate({ utc: true }).getTime(), date.getTime(), text);
	equal(display.format(copy), display.format(date), text);
}

// Identity for ordinary keys, value and mode for explicitly ordered keys.
const wallISO = "2024-01-31T09:30:00.000";
const wall = DateTime.parse("2024-01-31T09:30");
const utc = DateTime.parse("2024-01-31T11:30+02:00");
const ordered = new SortedSet(null, DateTime.compare);
const labels = new SortedMap(null, DateTime.compare);
for (const key of [utc, wall]) {
	ordered.add(key);
	labels.set(key, "first");
}
for (const [key, iso] of [
	[utc, `${wallISO}Z`],
	[wall, wallISO],
]) {
	const restored = DateTime.parse(structuredClone(key.toISOString()));
	equal(restored instanceof DateTime, true, `${iso} class`);
	equal(cloneDeep(key), key, `${iso} cloneDeep`);
	equal(isEqual(key, restored), false, `${iso} identity`);
	equal(new Map([[key, true]]).has(restored), false, `${iso} Map`);
	equal(key.equals(restored), true, `${iso} value`);
	equal(key.toISOString(), iso, `${iso} key`);
	equal(hash(restored.toISOString()), hash(iso), `${iso} ISO hash`);
	ordered.add(restored);
	labels.set(restored, iso);
}
equal(ordered.size, 2, "SortedSet size");
equal(ordered.first(), wall, "first floating key");
equal(ordered.last(), utc, "first UTC key");
equal(labels.size, 2, "SortedMap size");
equal(labels.get(DateTime.parse(wallISO)), wallISO, "floating lookup");
equal(labels.get(DateTime.parse(`${wallISO}Z`)), `${wallISO}Z`, "UTC lookup");
