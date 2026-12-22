const CATALOG = { book: 12, pen: 2, lamp: 30 };
const priceCache = new Map(Object.entries(CATALOG));

export function getPrice(sku) {
  if (!CATALOG.hasOwnProperty(sku)) throw new Error(`unknown sku: ${sku}`);
  return CATALOG[sku];
}

export function applyCoupon(sku, percentOff) {
  const original = CATALOG[sku];
  if (original === undefined) throw new Error(`unknown sku: ${sku}`);
  const discounted = Math.round(original * (100 - percentOff)) / 100;
  priceCache.set(sku, discounted);
  return discounted;
}
