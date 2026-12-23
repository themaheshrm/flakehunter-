// LLM access through Omega: a Gemini provider built from a `gemini:<model>` spec, wrapped in an Omega spend-budget
// ledger, and structured (schema-validated) runs through app.runJson. Transient failures (429, 5xx, network) are
// retried here with exponential backoff; nothing in this module throws for a failed call: it returns the failure.
import {
  OmegaSpendBudgetExceededError,
  OmegaStructuredOutputError,
  createProviderFromModel,
  createSpendBudgetLedger,
  createSpendBudgetedModelProvider,
  knownModelPrice,
  type OmegaSpendBudgetLedger,
} from "@future-agi/omega-core";
import { agent, createOmega } from "@future-agi/omega-sdk";
import type { JsonObject } from "@future-agi/omega-core";
import { backoffMs } from "./gatekeeper.ts";

export interface LlmSpend {
  readonly usd: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly calls: number;
}

export type LlmResult<T> =
  | { readonly ok: true; readonly value: T; readonly costUsd: number; readonly repairs: number; readonly retries: number }
  | { readonly ok: false; readonly kind: "budget" | "invalid_output" | "transient" | "error" | "not_configured"; readonly message: string; readonly costUsd: number; readonly retries: number };

export interface LlmOptions {
  /** Omega model spec, e.g. `gemini:gemini-2.5-flash`. */
  readonly model: string;
  readonly budgetUsd: number;
  readonly initialSpend: LlmSpend;
  readonly maxRetries: number;
  readonly log: (message: string) => void;
  readonly sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** A 429, 408, 5xx, quota or network failure: worth retrying later. */
export function isTransientLlmError(error: unknown): boolean {
  const e = error as { status?: unknown; statusCode?: unknown; code?: unknown; message?: unknown; name?: unknown } | undefined;
  const status = Number(e?.status ?? e?.statusCode);
  if ([408, 409, 425, 429, 500, 502, 503, 504, 529].includes(status)) return true;
  const text = `${String(e?.name ?? "")} ${String(e?.code ?? "")} ${String(e?.message ?? error)}`;
  return /\b(429|408|500|502|503|504)\b|rate.?limit|quota|RESOURCE_EXHAUSTED|UNAVAILABLE|overloaded|timed? ?out|timeout|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|fetch failed|socket hang up|network|stream ended|answer is incomplete/i.test(text);
}

export class Llm {
  readonly model: string;
  readonly ledger: OmegaSpendBudgetLedger;
  private readonly options: LlmOptions;
  private calls: number;

  constructor(options: LlmOptions) {
    this.options = options;
    this.model = options.model;
    this.calls = options.initialSpend.calls;
    this.ledger = createSpendBudgetLedger({
      // reserveOutputTokens: without it, block mode caps an undeclared route at 1,024 output tokens, which cuts off
      // the Fixer's whole-file answers (seen as "stream ended before a finish_reason").
      policy: { maxRunUsd: options.budgetUsd, mode: "block", reserveOutputTokens: 8192 },
      initialSpend: { usd: options.initialSpend.usd, inputTokens: options.initialSpend.inputTokens, outputTokens: options.initialSpend.outputTokens, totalTokens: options.initialSpend.totalTokens },
    });
  }

  /** Whether a key for the model's vendor is present and Omega has a price for the model (needed under a USD budget). */
  static readiness(model: string): string | undefined {
    if (model.startsWith("gemini:") || model.startsWith("google:")) {
      if (!process.env.GEMINI_API_KEY && !process.env.GOOGLE_API_KEY) return "GEMINI_API_KEY is not set (put it in agents/.env)";
    }
    if (!knownModelPrice(model)) return `Omega has no list price for ${model}, so a USD budget cannot be enforced; pick a priced model`;
    return undefined;
  }

  spend(): LlmSpend {
    const s = this.ledger.snapshot();
    return { usd: s.usd, inputTokens: s.inputTokens, outputTokens: s.outputTokens, totalTokens: s.totalTokens, calls: this.calls };
  }

  remainingUsd(): number {
    return Math.max(0, this.options.budgetUsd - this.ledger.snapshot().usd);
  }

  /** One structured agent run: instructions + prompt in, schema-checked JSON out. */
  async runStructured<T>(spec: { id: string; name: string; instructions: string; schema: JsonObject; maxRepairs?: number }, prompt: string): Promise<LlmResult<T>> {
    const sleep = this.options.sleep ?? defaultSleep;
    const startUsd = this.ledger.snapshot().usd;
    const cost = () => Math.max(0, this.ledger.snapshot().usd - startUsd);
    const notReady = Llm.readiness(this.model);
    if (notReady) return { ok: false, kind: "not_configured", message: notReady, costUsd: 0, retries: 0 };

    let retries = 0;
    for (let attempt = 0; ; attempt++) {
      if (this.remainingUsd() <= 0) return { ok: false, kind: "budget", message: "budgetUsd is used up", costUsd: cost(), retries };
      try {
        const provider = createSpendBudgetedModelProvider(createProviderFromModel(this.model), this.ledger);
        const a = agent({ id: spec.id, name: spec.name, instructions: spec.instructions, model: this.model, temperature: 0 });
        const app = createOmega({ agents: [a], providers: [provider] });
        this.calls++;
        const r = await app.runJson(spec.id, prompt, { output: { schema: spec.schema }, maxRepairs: spec.maxRepairs ?? 2 });
        return { ok: true, value: r.value as T, costUsd: cost(), repairs: (r as { repairs?: number }).repairs ?? 0, retries };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (error instanceof OmegaSpendBudgetExceededError) return { ok: false, kind: "budget", message, costUsd: cost(), retries };
        if (error instanceof OmegaStructuredOutputError) return { ok: false, kind: "invalid_output", message, costUsd: cost(), retries };
        if (!isTransientLlmError(error)) return { ok: false, kind: "error", message, costUsd: cost(), retries };
        if (attempt >= this.options.maxRetries) return { ok: false, kind: "transient", message, costUsd: cost(), retries };
        const wait = backoffMs(attempt);
        retries++;
        this.options.log(`  LLM ${spec.name}: transient error (${message.slice(0, 160)}); retry ${attempt + 1}/${this.options.maxRetries} in ${Math.round(wait / 1000)}s`);
        await sleep(wait);
      }
    }
  }
}
