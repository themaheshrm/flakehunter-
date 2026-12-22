// BUG (deliberate): not zero-padded, so codes below 100 come out with fewer than 3 digits.
export function generateCode() {
  return String(Math.floor(Math.random() * 1000));
}
