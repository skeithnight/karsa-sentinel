import type { IPipelineStep } from "../contracts/index.js";
import type { SentinelEventBus } from "../events/index.js";

export class Pipeline<TInput, TOutput> {
  private steps: Array<IPipelineStep<unknown, unknown>> = [];
  private events?: SentinelEventBus;

  constructor(events?: SentinelEventBus) {
    this.events = events;
  }

  addStep<TNext>(step: IPipelineStep<TOutput, TNext>): Pipeline<TInput, TNext> {
    this.steps.push(step as IPipelineStep<unknown, unknown>);
    return this as unknown as Pipeline<TInput, TNext>;
  }

  async run(initialInput: TInput): Promise<TOutput> {
    let current: unknown = initialInput;
    for (const step of this.steps) {
      const started = Date.now();
      this.events?.emit("stage:start", { stage: step.name });
      current = await step.execute(current);
      this.events?.emit("stage:end", { stage: step.name, durationMs: Date.now() - started });
    }
    return current as TOutput;
  }
}
