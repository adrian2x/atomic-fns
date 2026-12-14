const OBJECT_SOURCE = Function.prototype.toString.call(Object);

/** Whether `proto` is this realm's or another realm's Object.prototype. */
export function isObjectPrototype(proto: object): boolean {
	if (proto === Object.prototype) return true;
	if (Object.getPrototypeOf(proto) !== null) return false;
	const ctor: unknown = Object.getOwnPropertyDescriptor(
		proto,
		"constructor",
	)?.value;
	return (
		typeof ctor === "function" &&
		Function.prototype.toString.call(ctor) === OBJECT_SOURCE &&
		ctor.prototype === proto
	);
}
