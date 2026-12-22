// The two LLM agents. Both run through Omega's runJson with a JSON Schema, and both outputs get deterministic checks
// on top: the Diagnostician's citations must exist in the rerun data, and the Fixer's patch must pass guardPatch.
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { JsonObject } from "@future-agi/omega-core";
import { checkCitations, DIAGNOSIS_SCHEMA, type Diagnosis, type TestEvidence } from "./evidence.ts";
import { FIX_SCHEMA, type FixProposal } from "./fixer-guard.ts";
import type { Llm, LlmResult } from "./llm.ts";

const DIAGNOSTICIAN_INSTRUCTIONS = `You are the Diagnostician of FlakeHunter. You find the root cause of ONE flaky test.
You get: the Scout rerun data for the test (every rerun's pass/fail, the exact failure output, the file load order of failing
reruns, and a table of how often the test failed when each other test file loaded before vs after it), plus the test file
and the source files it imports.
Choose exactly one category:
- shared_state: another test mutates state (module-level variables, caches, singletons) that this test reads.
- test_order: this test depends on another test having run first (setup it does not do itself).
- timing: races, timeouts, sleeps, real clocks.
- randomness: unseeded random values.
- network: real network calls.
- other: none of the above.
Rules: base every claim on the data given. Cite rerun numbers that appear in the data; at least one evidence item must
cite failing reruns. Quote the numbers from the order table when you use it. Do not invent reruns or statistics.
Reply with JSON only, matching the schema.`;

const FIXER_INSTRUCTIONS = `You are the Fixer of FlakeHunter. You write the smallest correct fix for ONE flaky test in a small Node.js repo.
You get the diagnosis with its evidence, the test file, the source files it imports, and, on a retry, exactly what failed
in the previous attempt's verification.
Rules:
- Fix the root cause. Prefer fixing the code under test when the bug is there; fix the test when the test itself is wrong.
- Never skip, delete, weaken or rename the target test, and never add .skip/.only/todo. Do not loosen its assertion.
- Change as few lines as possible, in at most 3 existing files under src/ or test/. No new files, no new dependencies.
- "changes" holds the COMPLETE new content of each changed file (not a diff), with paths relative to the repo root.
- If you are not confident the fix is correct (confidence below 0.6), set decision to "quarantine" with the reason, and
  leave "changes" empty.
Reply with JSON only, matching the schema.`;

/** The test file plus every relative module it imports (one level deep), relative to the repo root. */
export async function readTestSources(repoDir: string, testFile: string): Promise<{ path: string; content: string }[]> {
  const out: { path: string; content: string }[] = [];
  const testContent = await readFile(path.join(repoDir, testFile), "utf8");
  out.push({ path: testFile, content: testContent });
  const imports = [...testContent.matchAll(/from\s+["'](\.{1,2}\/[^"']+)["']/g)].map((m) => m[1]!);
  for (const spec of imports) {
    const rel = path.posix.normalize(path.posix.join(path.posix.dirname(testFile), spec));
    try {
      out.push({ path: rel, content: await readFile(path.join(repoDir, rel), "utf8") });
    } catch {
      // A missing import is the test's problem, not ours; leave it out.
    }
  }
  return out;
}

const fence = (files: readonly { path: string; content: string }[]) => files.map((f) => `--- ${f.path} ---\n${f.content}`).join("\n");

export async function diagnose(llm: Llm, evidence: TestEvidence, sources: readonly { path: string; content: string }[], summaryLine: string): Promise<LlmResult<Diagnosis> & { citationProblems?: string[] }> {
  const base = `Test: ${evidence.testId}
Scout summary: ${summaryLine}
Rerun data (JSON):
${JSON.stringify(evidence, null, 1)}

Source files:
${fence(sources)}`;
  const spec = { id: "diagnostician", name: "Diagnostician", instructions: DIAGNOSTICIAN_INSTRUCTIONS, schema: DIAGNOSIS_SCHEMA as unknown as JsonObject };
  const first = await llm.runStructured<Diagnosis>(spec, base);
  if (!first.ok) return first;
  const problems = checkCitations(first.value, evidence);
  if (problems.length === 0) return first;
  // One more try, told exactly which citations were wrong.
  const second = await llm.runStructured<Diagnosis>(spec, `${base}\n\nYour previous answer had citation errors; fix them:\n- ${problems.join("\n- ")}`);
  if (!second.ok) return { ...second, costUsd: second.costUsd + first.costUsd };
  const problems2 = checkCitations(second.value, evidence);
  if (problems2.length === 0) return { ...second, costUsd: second.costUsd + first.costUsd };
  return { ok: false, kind: "invalid_output", message: `citations do not match the rerun data: ${problems2.join("; ")}`, costUsd: first.costUsd + second.costUsd, retries: 0, citationProblems: problems2 };
}

export async function proposeFix(llm: Llm, input: { testId: string; diagnosis: Diagnosis; sources: readonly { path: string; content: string }[]; feedback: string | null; attempt: number }): Promise<LlmResult<FixProposal>> {
  const prompt = `Target test: ${input.testId}
Attempt: ${input.attempt}
Diagnosis (JSON):
${JSON.stringify(input.diagnosis, null, 1)}

Files (repo-relative paths):
${fence(input.sources)}
${input.feedback ? `\nThe previous attempt FAILED verification. Exact output:\n${input.feedback}\n` : ""}`;
  return llm.runStructured<FixProposal>({ id: "fixer", name: "Fixer", instructions: FIXER_INSTRUCTIONS, schema: FIX_SCHEMA as unknown as JsonObject }, prompt);
}
