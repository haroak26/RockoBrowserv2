/**
 * Rough per-answer impact estimate. This is intentionally model-agnostic:
 * it uses the provider-reported token counts plus configurable energy/water
 * factors, and shows the same token mix priced against representative
 * frontier list prices.
 *
 * These are estimates, not measurements. Energy and water vary by hardware,
 * region, grid intensity and data-centre efficiency.
 */
export interface ImpactComparison {
  id: "chatgpt" | "claude" | "gemini";
  label: string;
  costUsd: number;
  costMultiple: number;
  energyWh: number;
  energyMultiple: number;
}

export interface AnswerImpact {
  model: string;
  costUsd: number;
  energyWh: number;
  waterMl: number;
  comparisons: ImpactComparison[];
  note: string;
}

function envNumber(name: string, fallback: number): number {
  const parsed = Number.parseFloat((process.env[name] ?? "").trim());
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

const DEFAULT_PRICE_IN = 0.165;
const DEFAULT_PRICE_OUT = 0.66;

const FRONTIER = [
  {
    id: "chatgpt" as const,
    label: "ChatGPT",
    inputPerMTok: 1.25,
    outputPerMTok: 10,
    energyMultiple: 3.2,
  },
  {
    id: "claude" as const,
    label: "Claude",
    inputPerMTok: 3,
    outputPerMTok: 15,
    energyMultiple: 2.6,
  },
  {
    id: "gemini" as const,
    label: "Gemini",
    inputPerMTok: 1.25,
    outputPerMTok: 10,
    energyMultiple: 2.2,
  },
];

export function estimateAnswerImpact(input: {
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  model: string;
}): AnswerImpact {
  const prompt = Math.max(0, input.promptTokens);
  const completion = Math.max(0, input.completionTokens);
  const total = prompt + completion;
  const whPer1k = envNumber("ROCKO_IMPACT_WH_PER_1K_TOKENS", 0.35);
  const waterMlPerWh = envNumber("ROCKO_IMPACT_WATER_ML_PER_WH", 2.0);
  const energyWh = (total / 1_000) * whPer1k;
  const waterMl = energyWh * waterMlPerWh;
  const computedCost =
    (prompt / 1_000_000) * envNumber("ROCKO_PRICE_INPUT_PER_MTOK", DEFAULT_PRICE_IN) +
    (completion / 1_000_000) * envNumber("ROCKO_PRICE_OUTPUT_PER_MTOK", DEFAULT_PRICE_OUT);
  const costUsd = Math.max(0, input.costUsd) || computedCost;
  const baseline = Math.max(costUsd, 0.0000001);
  return {
    model: input.model,
    costUsd,
    energyWh,
    waterMl,
    comparisons: FRONTIER.map((reference) => {
      const referenceCost =
        (prompt / 1_000_000) * reference.inputPerMTok +
        (completion / 1_000_000) * reference.outputPerMTok;
      return {
        id: reference.id,
        label: reference.label,
        costUsd: referenceCost,
        costMultiple: referenceCost / baseline,
        energyWh: energyWh * reference.energyMultiple,
        energyMultiple: reference.energyMultiple,
      };
    }),
    note:
      "Estimate from provider token counts. Energy/water vary by hardware, region and grid; frontier multiples use representative list prices.",
  };
}
