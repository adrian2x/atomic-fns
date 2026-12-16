import assert from "node:assert/strict";

function contents(input) {
	if (input instanceof Map || input instanceof Set) return [...input];
	if (input instanceof Date) return input.getTime();
	if (input instanceof RegExp) return [input.source, input.flags];
	if (input instanceof ArrayBuffer) return [...new Uint8Array(input)];
	if (input instanceof DataView)
		return [
			...new Uint8Array(input.buffer, input.byteOffset, input.byteLength),
		];
}

function snapshot(input) {
	const keys = Reflect.ownKeys(input);
	return {
		input,
		prototype: Object.getPrototypeOf(input),
		extensible: Object.isExtensible(input),
		keys,
		properties: keys.map((key) => Object.getOwnPropertyDescriptor(input, key)),
		contents: contents(input),
	};
}

function assertUnchanged(before, message) {
	const { input, keys, properties } = before;
	assert.equal(Object.getPrototypeOf(input), before.prototype, message);
	assert.equal(Object.isExtensible(input), before.extensible, message);
	assert.deepEqual(Reflect.ownKeys(input), keys, message);
	for (const [i, key] of keys.entries()) {
		const descriptor = Object.getOwnPropertyDescriptor(input, key);
		assert.equal(descriptor.value, properties[i].value, message);
		assert.deepEqual(descriptor, properties[i], message);
	}
	assert.deepEqual(contents(input), before.contents, message);
}

export function assertPredicate(
	adapter,
	input,
	expected,
	message,
	shape,
	repetitions = 1,
) {
	const states = [];
	if (
		input !== null &&
		(typeof input === "object" || typeof input === "function")
	) {
		states.push(snapshot(input));
		if (shape === "custom-prototype" || shape === "null-rooted-prototype")
			states.push(snapshot(Object.getPrototypeOf(input)));
		if (input instanceof AggregateError)
			states.push(snapshot(input.errors), snapshot(input.errors[0]));
	}

	for (let call = 0; call < repetitions; call++) {
		assert.equal(adapter.run(input), expected, message);
		for (const state of states) assertUnchanged(state, message);
	}
}
