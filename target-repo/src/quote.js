// Simulates a network call whose latency varies between 0 and 25 ms (real timers).
export function fetchQuote() {
  const latencyMs = Math.random() * 25;
  return new Promise((resolve) => setTimeout(() => resolve({ symbol: "FLK", price: 42 }), latencyMs));
}

export function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
