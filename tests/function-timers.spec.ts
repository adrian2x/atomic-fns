import { spawnSync } from "node:child_process";
import {
	afterEach,
	beforeEach,
	describe,
	expect,
	expectTypeOf,
	it,
	vi,
} from "vitest";
import { debounce, throttle } from "../src/function/index.ts";

beforeEach(() => {
	vi.useFakeTimers();
});
afterEach(() => {
	vi.useRealTimers();
});

it("aborting long waits lets a Node process exit without calling the wrappers again", () => {
	const child = spawnSync(
		process.execPath,
		[
			"--input-type=module",
			"--eval",
			`
				import { debounce, throttle } from "./src/function/index.ts";
				const controller = new AbortController();
				const { signal } = controller;
				signal.addEventListener("abort", event => event.stopImmediatePropagation());
				for (const wrap of [debounce, throttle]) {
					const save = wrap(() => {}, 60000, { signal, leading: false });
					save();
				}
				controller.abort();
			`,
		],
		{ encoding: "utf8", timeout: 3000 },
	);
	expect(child.status, child.error?.message || child.stderr).toBe(0);
});

const noop = () => undefined;

describe.each([
	{ name: "debounce", wrap: debounce, defaultLeading: false, trailingAt: 25 },
	{ name: "throttle", wrap: throttle, defaultLeading: true, trailingAt: 20 },
])("$name", ({ wrap, defaultLeading, trailingAt }) => {
	it.each([
		{ name: "defaults", options: {}, leading: defaultLeading, trailing: true },
		{
			name: "leading only",
			options: { leading: true, trailing: false },
			leading: true,
			trailing: false,
		},
		{
			name: defaultLeading ? "trailing only" : "both edges",
			options: { leading: !defaultLeading },
			leading: !defaultLeading,
			trailing: true,
		},
		{
			name: "neither edge",
			options: { leading: false, trailing: false },
			leading: false,
			trailing: false,
		},
	])(
		"delivers $name with the caller's receiver and arguments",
		({ options, leading, trailing }) => {
			const seen: string[] = [];
			const record = function (
				this: { room: string },
				user: string,
				count: number,
			) {
				const result = [this.room, user, count].join(":");
				seen.push(result);
				return result;
			};
			const update = wrap(Object.assign(record, { apply: 0 }), 20, options);
			expectTypeOf<ThisParameterType<typeof update>>().toEqualTypeOf<{
				room: string;
			}>();
			expectTypeOf(update).parameters.toEqualTypeOf<
				[user: string, count: number]
			>();
			expectTypeOf(update).returns.toEqualTypeOf<string | undefined>();
			expectTypeOf(update.flush).toEqualTypeOf<() => string | undefined>();
			expectTypeOf(update.cancel).toEqualTypeOf<() => void>();
			expectTypeOf(update.pending).toEqualTypeOf<() => boolean>();

			const first = { room: "lobby", update };
			const latest = { room: "studio", update };
			const initial = leading ? "lobby:Ana:2" : undefined;
			expect(update.pending()).toBe(false);
			expect(first.update("Ana", 2)).toBe(initial);
			expect(update.pending()).toBe(!leading && trailing);
			vi.advanceTimersByTime(5);
			expect(latest.update("Bo", 3)).toBe(initial);
			expect(update.pending()).toBe(trailing);
			vi.advanceTimersByTime(trailingAt - 6);
			const expected = initial === undefined ? [] : [initial];
			expect(seen).toEqual(expected);
			vi.advanceTimersByTime(1);
			if (trailing) expected.push("studio:Bo:3");
			expect(seen).toEqual(expected);
			expect(update.pending()).toBe(false);
			expect(update.flush()).toBe(expected.at(-1));
		},
	);

	it("flushes once, then cancels pending work and allows reuse", () => {
		const seen: number[] = [];
		const update = wrap(
			(value: number) => {
				seen.push(value);
				return value * 10;
			},
			20,
			{ leading: true },
		);
		const isDebounce = wrap === debounce;

		expect(update(1)).toBe(10);
		expect(update.flush()).toBe(10);
		vi.advanceTimersByTime(10);
		expect(update(2)).toBe(10);
		expect(update.flush()).toBe(20);
		expect(update.flush()).toBe(20);
		expect(update.pending()).toBe(false);
		expect(update(3)).toBe(isDebounce ? 30 : 20);
		vi.advanceTimersByTime(10);
		expect(seen).toEqual(isDebounce ? [1, 2, 3] : [1, 2]);

		update(4);
		expect(update.pending()).toBe(true);
		update.cancel();
		expect(update.pending()).toBe(false);
		expect(update.flush()).toBe(isDebounce ? 30 : 20);
		expect(update(5)).toBe(50);
		vi.advanceTimersByTime(40);
		expect(seen).toEqual(isDebounce ? [1, 2, 3, 5] : [1, 2, 5]);
	});

	it("runs a reentrant leading call immediately after cancellation", () => {
		const seen: number[] = [];
		const save = wrap(
			(value: number): number => {
				seen.push(value);
				if (value === 1) {
					save.cancel();
					expect(save(2)).toBe(2);
				}
				return value;
			},
			20,
			{ leading: true },
		);

		expect(save(1)).toBe(1);
		expect(seen).toEqual([1, 2]);
		expect(save.pending()).toBe(false);
		vi.runAllTimers();
		expect(seen).toEqual([1, 2]);
	});

	it("queues a reentrant call even when the leading callback throws", () => {
		const seen: number[] = [];
		const error = new Error("save failed");
		const save = wrap(
			(value: number): number => {
				seen.push(value);
				if (value === 1) {
					vi.advanceTimersByTime(25);
					expect(save(2)).toBeUndefined();
					throw error;
				}
				return value;
			},
			20,
			{ leading: true },
		);

		expect(() => save(1)).toThrow(error);
		expect(save.pending()).toBe(true);
		expect(seen).toEqual([1]);
		vi.advanceTimersByTime(20);
		expect(seen).toEqual([1, 2]);
		expect(save.pending()).toBe(false);
		expect(save.flush()).toBe(2);
	});

	it("starts disabled with a pre-aborted signal", () => {
		const save = wrap(
			() => {
				throw new Error("unexpected save");
			},
			0,
			{ leading: true, signal: AbortSignal.abort() },
		);

		expect(save()).toBeUndefined();
		expect(save.pending()).toBe(false);
		expect(save.flush()).toBeUndefined();
		vi.runAllTimers();
	});

	it("drops pending work and stays disabled when an abort listener stops propagation", () => {
		const controller = new AbortController();
		const seen: number[] = [];
		const options = {
			leading: true,
			signal: controller.signal,
			...(wrap === debounce ? { maxWait: 30 } : {}),
		};
		const save = wrap(
			(value: number) => {
				seen.push(value);
				return value;
			},
			20,
			options,
		);
		controller.signal.addEventListener("abort", (event) => {
			event.stopImmediatePropagation();
		});

		expect(save(1)).toBe(1);
		vi.advanceTimersByTime(5);
		expect(save(2)).toBe(1);
		expect(save.pending()).toBe(true);
		controller.abort();
		vi.advanceTimersByTime(40);
		expect(seen).toEqual([1]);
		expect(save.pending()).toBe(false);
		expect(save.flush()).toBe(1);
		expect(save(3)).toBe(1);
		vi.runAllTimers();
		expect(seen).toEqual([1]);
	});

	it.each([false, true])(
		"retains the active callback outcome on abort (throws: %s)",
		(throws) => {
			const controller = new AbortController();
			const seen: number[] = [];
			const error = new Error("save failed");
			const options = {
				leading: false,
				signal: controller.signal,
				...(wrap === debounce ? { maxWait: 0 } : {}),
			};
			const save = wrap(
				(value: number): number => {
					seen.push(value);
					if (value === 2) {
						expect(save(3)).toBe(1);
						expect(save.pending()).toBe(true);
						controller.abort();
						if (throws) throw error;
						expect(save.flush()).toBe(1);
					}
					return value;
				},
				0,
				options,
			);

			expect(save(1)).toBeUndefined();
			expect(save.flush()).toBe(1);
			save(2);
			if (throws) expect(save.flush).toThrow(error);
			else expect(save.flush()).toBe(2);
			expect(save(4)).toBe(throws ? 1 : 2);
			expect(save.pending()).toBe(false);
			vi.runAllTimers();
			expect(seen).toEqual([1, 2]);
		},
	);

	it.each([
		{
			name: "non-function",
			create: () => wrap(undefined as never),
			error: TypeError,
		},
		{
			name: "non-number wait",
			create: () => wrap(noop, "20" as never),
			error: TypeError,
		},
		{ name: "NaN wait", create: () => wrap(noop, NaN), error: RangeError },
		{
			name: "infinite wait",
			create: () => wrap(noop, Infinity),
			error: RangeError,
		},
		{
			name: "oversized wait",
			create: () => wrap(noop, 2 ** 31),
			error: RangeError,
		},
		{
			name: "non-signal",
			create: () =>
				wrap(noop, 0, { signal: { aborted: false } as AbortSignal }),
			error: TypeError,
		},
	])("rejects $name", ({ create, error }) => expect(create).toThrow(error));
});

describe("debounce deadlines", () => {
	it.each([
		{ name: "absent", maxWait: null, deliveryAt: 35 },
		{ name: "below wait", maxWait: 5, deliveryAt: 20 },
		{ name: "above wait", maxWait: 30, deliveryAt: 30 },
		{
			name: "maximum",
			maxWait: 2 ** 31 - 1,
			deliveryAt: 2 ** 31 - 1,
			wait: 2 ** 31 - 1,
		},
	])("honors a $name maxWait", ({ maxWait, deliveryAt, wait = 20 }) => {
		const seen: string[] = [];
		const save = debounce(
			function (this: { file: string }, text: string) {
				seen.push([this.file, text].join(":"));
			},
			wait,
			{ maxWait },
		);
		save.call({ file: "old" }, "draft");
		vi.advanceTimersByTime(15);
		save.call({ file: "new" }, "ready");
		vi.advanceTimersByTime(deliveryAt - 16);
		expect(seen).toEqual([]);
		vi.advanceTimersByTime(1);
		expect(seen).toEqual(["new:ready"]);
		expect(save.pending()).toBe(false);
		vi.advanceTimersByTime(wait);
		expect(seen).toEqual(["new:ready"]);
	});

	it.each([true, false])(
		"continues a leading burst across maxWait boundaries (trailing: %s)",
		(trailing) => {
			const seen: number[] = [];
			const save = debounce((value: number) => seen.push(value), 30, {
				leading: true,
				trailing,
				maxWait: 50,
			});
			for (let time = 0; time < 100; time += 10) {
				save(time);
				vi.advanceTimersByTime(10);
				expect(seen).toEqual(
					!trailing || time < 40 ? [0] : time < 90 ? [0, 40] : [0, 40, 90],
				);
			}
		},
	);

	it.each([
		{ maxWait: "30", error: TypeError },
		{ maxWait: NaN, error: RangeError },
		{ maxWait: -Infinity, error: RangeError },
		{ maxWait: 2 ** 31, error: RangeError },
	])("rejects maxWait $maxWait", ({ maxWait, error }) => {
		expect(() => debounce(noop, 20, { maxWait: maxWait as number })).toThrow(
			error,
		);
	});
});

describe.each([
	{
		name: "debounce anchored at zero",
		wrap: debounce,
		wait: 0,
		options: { maxWait: 0 },
		expected: ["latest:2", "checkpoint"],
	},
	{
		name: "debounce with clamped delays",
		wrap: debounce,
		wait: -1,
		options: { maxWait: -1 },
		expected: ["latest:2", "checkpoint"],
	},
	{
		name: "debounce with a default wait",
		wrap: debounce,
		wait: undefined,
		options: {},
		expected: ["checkpoint", "latest:2"],
	},
	{
		name: "debounce with leading at zero",
		wrap: debounce,
		wait: 0,
		options: { maxWait: 0, leading: true },
		expected: ["first:1", "latest:2", "checkpoint"],
	},
	{
		name: "throttle with a null wait",
		wrap: throttle,
		wait: null,
		options: {},
		expected: ["first:1", "latest:2", "checkpoint"],
	},
])("$name", ({ wrap, wait, options, expected }) => {
	it("orders delivery around an intervening task", () => {
		const order: string[] = [];
		const save = wrap(
			function (this: { name: string }, value: number) {
				order.push([this.name, value].join(":"));
				return value;
			},
			wait,
			options,
		);
		const leading = expected[0] === "first:1" ? 1 : undefined;
		expect(save.call({ name: "first" }, 1)).toBe(leading);
		setTimeout(() => order.push("checkpoint"), 0);
		expect(save.call({ name: "latest" }, 2)).toBe(leading);
		expect(save.pending()).toBe(true);
		vi.runAllTimers();
		expect(order).toEqual(expected);
		expect(save.pending()).toBe(false);
		expect(save.flush()).toBe(2);
	});
});

it.each([
	{ name: "debounce", wrap: debounce, options: { maxWait: 0 } },
	{ name: "throttle", wrap: throttle, options: { leading: false } },
])(
	"$name preserves reentrant work when a zero-delay flush throws",
	({ wrap, options }) => {
		const error = new Error("save failed");
		const seen: number[] = [];
		const save = wrap(
			(value: number): number => {
				seen.push(value);
				if (value === 2) {
					expect(save(3)).toBe(1);
					expect(save(4)).toBe(1);
					throw error;
				}
				return value;
			},
			0,
			options,
		);

		save(1);
		expect(save.flush()).toBe(1);
		save(2);
		expect(save.flush).toThrow(error);
		expect(save.pending()).toBe(true);
		vi.runAllTimers();
		expect(save.flush()).toBe(4);
		expect(seen).toEqual([1, 2, 4]);
	},
);
