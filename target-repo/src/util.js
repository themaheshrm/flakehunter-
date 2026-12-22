export const add = (a, b) => a + b;
export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
export const slugify = (s) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export const chunk = (xs, size) => {
  const out = [];
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size));
  return out;
};
