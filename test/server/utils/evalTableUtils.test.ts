import { describe, expect, it } from 'vitest';
import * as legacyEvalTableUtils from '../../../src/server/utils/evalTableUtils';
import * as evalTableUtils from '../../../src/util/eval/evalTableUtils';

import type { TablePageResult } from '../../../src/util/eval/evalTableUtils';

describe('legacy evalTableUtils import', () => {
  it('re-exports the node-layer implementation for enterprise compatibility', () => {
    expect(legacyEvalTableUtils.evalTableToCsv).toBe(evalTableUtils.evalTableToCsv);
    expect(legacyEvalTableUtils.streamEvalCsv).toBe(evalTableUtils.streamEvalCsv);
    expect(legacyEvalTableUtils.mergeComparisonTables).toBe(evalTableUtils.mergeComparisonTables);
  });

  it('prefixes prompt labels with eval descriptions when provided', () => {
    const mainTable = {
      head: { prompts: [{ raw: 'p1', label: 'model-a' }], vars: [] },
      body: [],
    };
    const compTable = {
      head: { prompts: [{ raw: 'p2', label: 'model-b' }], vars: [] },
      body: [],
    };

    const result = evalTableUtils.mergeComparisonTables(
      'eval-1',
      mainTable,
      [{ evalId: 'eval-2', description: 'Comparison Eval', table: compTable }],
      'Main Eval',
    );

    expect(result.head.prompts[0].label).toBe('[Main Eval] model-a');
    expect(result.head.prompts[1].label).toBe('[Comparison Eval] model-b');
  });

  it('falls back to evalId when descriptions are omitted', () => {
    const mainTable = {
      head: { prompts: [{ raw: 'p1', label: 'model-a' }], vars: [] },
      body: [],
    };
    const compTable = {
      head: { prompts: [{ raw: 'p2', label: 'model-b' }], vars: [] },
      body: [],
    };

    const result = evalTableUtils.mergeComparisonTables('eval-1', mainTable, [
      { evalId: 'eval-2', table: compTable },
    ]);

    expect(result.head.prompts[0].label).toBe('[eval-1] model-a');
    expect(result.head.prompts[1].label).toBe('[eval-2] model-b');
  });

  it('uses prompt.provider when prompt.label is omitted', () => {
    const mainTable = {
      head: {
        prompts: [
          { raw: 'p1', provider: 'openai:gpt-4o' },
        ] as unknown as TablePageResult['head']['prompts'],
        vars: [],
      },
      body: [],
    };
    const compTable = {
      head: {
        prompts: [
          { raw: 'p2', provider: 'anthropic:claude-3-5-sonnet' },
        ] as unknown as TablePageResult['head']['prompts'],
        vars: [],
      },
      body: [],
    };

    const result = evalTableUtils.mergeComparisonTables(
      'eval-1',
      mainTable,
      [{ evalId: 'eval-2', description: 'Comparison Eval', table: compTable }],
      'Main Eval',
    );

    expect(result.head.prompts[0].label).toBe('[Main Eval] openai:gpt-4o');
    expect(result.head.prompts[1].label).toBe('[Comparison Eval] anthropic:claude-3-5-sonnet');
  });

  it('matches questions by vars regardless of order or key ordering and marks missing cells as null', () => {
    const makeOutput = (text: string, pass: boolean, score: number) =>
      ({
        id: text,
        text,
        pass,
        score,
        cost: 0,
        latencyMs: 10,
        failureReason: pass ? 0 : 1,
        namedScores: {},
        prompt: 'p',
        testCase: {},
      }) as unknown as TablePageResult['body'][number]['outputs'][number];

    const mainTable: TablePageResult = {
      head: {
        prompts: [
          {
            raw: 'p1',
            label: 'model-a',
            metrics: { testPassCount: 2, testFailCount: 0, score: 2 } as any,
          },
        ],
        vars: ['a', 'b'],
      },
      body: [
        {
          testIdx: 0,
          vars: ['1', '2'],
          test: { vars: { a: '1', b: '2' } },
          outputs: [makeOutput('m-q1', true, 1)],
        },
        {
          testIdx: 1,
          vars: ['only-main', 'x'],
          test: { vars: { a: 'only-main', b: 'x' } },
          outputs: [makeOutput('m-only', true, 1)],
        },
      ],
    };

    const compTable: TablePageResult = {
      head: {
        prompts: [
          {
            raw: 'p2',
            label: 'model-b',
            metrics: { testPassCount: 1, testFailCount: 1, score: 1 } as any,
          },
        ],
        vars: ['b', 'a'],
      },
      body: [
        {
          testIdx: 0,
          vars: ['y', 'only-comp'],
          test: { vars: { b: 'y', a: 'only-comp' } },
          outputs: [makeOutput('c-only', true, 1)],
        },
        {
          testIdx: 1,
          vars: ['2', '1'],
          test: { vars: { b: '2', a: '1' } },
          outputs: [makeOutput('c-q1', false, 0)],
        },
      ],
    };

    const result = evalTableUtils.mergeComparisonTables(
      'eval-1',
      mainTable,
      [{ evalId: 'eval-2', description: 'Comp', table: compTable }],
      'Main',
    );

    // Union of all 3 questions: q1 (shared), only-main (main only), only-comp (comp only)
    expect(result.body).toHaveLength(3);

    // Row 0: q1 matched across evals despite different testIdx and var key ordering
    expect(result.body[0].vars).toEqual(['1', '2']);
    expect(result.body[0].outputs[0]?.text).toBe('m-q1');
    expect(result.body[0].outputs[1]?.text).toBe('c-q1');

    // Row 1: only-main has null for comparison eval
    expect(result.body[1].vars).toEqual(['only-main', 'x']);
    expect(result.body[1].outputs[0]?.text).toBe('m-only');
    expect(result.body[1].outputs[1]).toBeNull();

    // Row 2: only-comp has null for main eval and vars aligned to main's ['a', 'b'] order
    expect(result.body[2].vars).toEqual(['only-comp', 'y']);
    expect(result.body[2].outputs[0]).toBeNull();
    expect(result.body[2].outputs[1]?.text).toBe('c-only');

    // Metrics only count shared questions (only q1 is shared)
    expect(result.head.prompts[0].metrics?.testPassCount).toBe(1);
    expect(result.head.prompts[0].metrics?.testFailCount).toBe(0);
    expect(result.head.prompts[0].metrics?.score).toBe(1);

    expect(result.head.prompts[1].metrics?.testPassCount).toBe(0);
    expect(result.head.prompts[1].metrics?.testFailCount).toBe(1);
    expect(result.head.prompts[1].metrics?.score).toBe(0);
  });
});
