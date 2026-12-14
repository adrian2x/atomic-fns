import { memoize } from "../src/function/index.ts";

type Shop = { discount: number };

function priceKey(this: Shop, price: number): string {
	return `${this.discount}:${price}`;
}

// @ts-expect-error The wrapped function can be called without a Shop.
memoize((price: number) => price, priceKey);

const quote = memoize(function (this: Shop, price: number) {
	return price - this.discount;
}, priceKey);
quote.call({ discount: 1 }, 10);

declare const pricing:
	| ((this: Shop, price: number) => number)
	| ((this: { tax: number }, price: number) => number);
const invoice = memoize(pricing);
invoice.call({ discount: 1, tax: 2 }, 10);
// @ts-expect-error The selected function may need the discount too.
invoice.call({ tax: 2 }, 10);
