export function generateCode() {
  return String(Math.floor(Math.random() * 1000)).padStart(3, '0');
}
