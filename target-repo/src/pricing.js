// Module-level price cache shared by everything that imports this module.
const CATALOG = { book: 12, pen: 2, lamp: 30 };
const priceCache = new Map(Object.entries(CATALOG));

export function getPrice(sku) {
  if (!priceCache.has(sku)) throw new Error(`unknown sku: ${sku}`);
  return priceCache.get(sku);
}

// BUG (deliberate): writes the discounted price back into the shared cache,
// so every later getPrice() call in the same process sees the discount.
export function applyCoupon(sku, percentOff) {
  const discounted = Math.round(getPrice(sku) * (100 - percentOff)) / 100;
  priceCache.set(sku, discounted);
  return discounted;
}
