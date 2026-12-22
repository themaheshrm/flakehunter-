// Custom node:test reporter: one JSON object per line for test:start / test:pass / test:fail.
// Loaded by the target repo's node process via --test-reporter=<file URL>, so it is plain JS.
function errorMessage(error) {
  if (!error) return null;
  const inner = error.cause ?? error;
  const text = typeof inner === "object" && inner !== null && "message" in inner ? String(inner.message) : String(inner);
  return text.slice(0, 500);
}

export default async function* ndjsonReporter(source) {
  for await (const event of source) {
    if (event.type !== "test:start" && event.type !== "test:pass" && event.type !== "test:fail") continue;
    const d = event.data ?? {};
    yield JSON.stringify({
      type: event.type,
      name: d.name,
      nesting: d.nesting,
      file: d.file ?? null,
      kind: d.details?.type ?? null,
      durationMs: d.details?.duration_ms ?? null,
      skip: Boolean(d.skip),
      todo: Boolean(d.todo),
      error: event.type === "test:fail" ? errorMessage(d.details?.error) : null,
    }) + "\n";
  }
}
