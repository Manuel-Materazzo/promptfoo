import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { evaluate } from '../src/evaluator';
import { runDbMigrations } from '../src/migrate';
import Eval, { getEvalSummaries } from '../src/models/eval';

import type { ApiProvider, TestSuite } from '../src/types/index';

describe('evaluate with weighted test cases', () => {
  beforeEach(async () => {
    await runDbMigrations();
  });

  afterEach(async () => {
    // Cleanup handled by in-memory/test DB isolation
  });

  it('weights test cases in prompt metrics and eval summary passRate', async () => {
    const provider: ApiProvider = {
      id: () => 'mock-weighted-provider',
      callApi: async (prompt) => ({
        output: prompt.includes('heavy') ? 'PASS_HEAVY' : 'FAIL_LIGHT',
      }),
    };

    const testSuite: TestSuite = {
      prompts: [{ raw: '{{question}}', label: 'q' }],
      providers: [provider],
      tests: [
        {
          vars: { question: 'heavy question' },
          weight: 3,
          assert: [{ type: 'equals', value: 'PASS_HEAVY' }],
        },
        {
          vars: { question: 'light question' },
          weight: 1,
          assert: [{ type: 'equals', value: 'PASS_LIGHT' }],
        },
      ],
    };

    const evalRecord = await Eval.create({}, testSuite.prompts);
    await evaluate(testSuite, evalRecord, { maxConcurrency: 1 });

    expect(evalRecord.prompts[0].metrics?.testPassCount).toBe(1);
    expect(evalRecord.prompts[0].metrics?.testFailCount).toBe(1);
    expect(evalRecord.prompts[0].metrics?.weightedTestPassCount).toBe(3);
    expect(evalRecord.prompts[0].metrics?.weightedTestTotalCount).toBe(4);

    const summaries = await getEvalSummaries();
    const summary = summaries.find((s) => s.evalId === evalRecord.id);
    expect(summary).toBeDefined();
    expect(summary?.passRate).toBe(75);
  });
});
