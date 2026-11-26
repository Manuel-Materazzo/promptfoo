import * as cache from '../../cache';
import cliState from '../../cliState';
import { isAllowedPrompt, runEval } from '../../evaluator';
import logger from '../../logger';
import Eval from '../../models/eval';
import EvalResult from '../../models/evalResult';
import { recalculatePromptMetrics } from '../../node/retry';
import { resolveProvider } from '../../providers/index';
import {
  startOtlpReceiverIfNeeded,
  stopOtlpReceiverIfNeeded,
} from '../../tracing/evaluatorTracing';
import { isApiProvider } from '../../types/providers';
import { resolveConfigs } from '../../util/config/load';
import { convertEvalResultToTableCell } from '../../util/exportToFile/index';
import { loadFunction, parseFileUrl } from '../../util/functions/loadFunction';
import {
  buildConfiguredProviderMap,
  isProviderTypeMap,
  resolveConfiguredProviderReference,
} from '../../util/gradingProvider';

import type {
  ApiProvider,
  EvaluateTableOutput,
  GradingConfig,
  Prompt,
  ScoringFunction,
  TestCase,
} from '../../types/index';

function cloneTestForResolve<T extends Pick<TestCase, 'options' | 'assert'>>(test: T): T {
  const cloned: T = { ...test };
  if (test.options) {
    cloned.options = { ...test.options };
  }
  if (test.assert) {
    cloned.assert = test.assert.map((assertion) => ({ ...assertion }));
  }
  return cloned;
}

function isSerializedApiProvider(provider: unknown): provider is Record<string, unknown> {
  if (!provider || typeof provider !== 'object' || Array.isArray(provider)) {
    return false;
  }
  if (isApiProvider(provider) || isProviderTypeMap(provider)) {
    return false;
  }
  const obj = provider as Record<string, unknown>;
  return (
    typeof obj.id !== 'string' &&
    ('modelName' in obj || 'mcpClient' in obj || 'initializationPromise' in obj)
  );
}

function buildTestCaseForRerun(
  testSuite: Awaited<ReturnType<typeof resolveConfigs>>['testSuite'],
  targetResult: EvalResult,
): TestCase {
  const defaultTest = typeof testSuite.defaultTest === 'object' ? testSuite.defaultTest : undefined;
  const suiteTest = testSuite.tests?.[targetResult.testIdx];

  if (suiteTest) {
    const clonedSuiteTest = cloneTestForResolve(suiteTest);
    const disableDefaultAsserts = clonedSuiteTest.options?.disableDefaultAsserts === true;
    return {
      ...defaultTest,
      ...clonedSuiteTest,
      vars: {
        ...(defaultTest?.vars || {}),
        ...(clonedSuiteTest.vars || {}),
      },
      options: {
        ...(defaultTest?.options || {}),
        ...(clonedSuiteTest.options || {}),
      },
      metadata: {
        ...(defaultTest?.metadata || {}),
        ...(clonedSuiteTest.metadata || {}),
      },
      assert: [
        ...(disableDefaultAsserts ? [] : defaultTest?.assert || []),
        ...(clonedSuiteTest.assert || []),
      ].map((assertion) => ({ ...assertion })),
      provider: clonedSuiteTest.provider ?? defaultTest?.provider,
      providers: clonedSuiteTest.providers ?? defaultTest?.providers,
      prompts: clonedSuiteTest.prompts ?? defaultTest?.prompts,
      threshold: clonedSuiteTest.threshold ?? defaultTest?.threshold,
      assertScoringFunction:
        clonedSuiteTest.assertScoringFunction || defaultTest?.assertScoringFunction,
    };
  }

  // Fallback to DB-stored testCase (e.g. for scenario-generated or dynamic tests),
  // restoring any serialized/redacted provider configs from defaultTest.
  const testCase = cloneTestForResolve(targetResult.testCase);
  if (defaultTest?.provider && (!testCase.provider || isSerializedApiProvider(testCase.provider))) {
    testCase.provider = defaultTest.provider;
  }
  if (
    defaultTest?.options?.provider &&
    (!testCase.options?.provider || isSerializedApiProvider(testCase.options.provider))
  ) {
    testCase.options = {
      ...testCase.options,
      provider: defaultTest.options.provider,
    };
  }
  if (testCase.assert && defaultTest?.assert) {
    testCase.assert = testCase.assert.map((assertion, idx) => {
      if (assertion.type === 'assert-set' || !isSerializedApiProvider(assertion.provider)) {
        return assertion;
      }
      const matchingDefault =
        defaultTest.assert?.[idx] ??
        defaultTest.assert?.find(
          (a) =>
            a.type === assertion.type &&
            'value' in a &&
            'value' in assertion &&
            a.value === assertion.value,
        );
      if (matchingDefault && matchingDefault.type !== 'assert-set' && matchingDefault.provider) {
        return { ...assertion, provider: matchingDefault.provider };
      }
      return assertion;
    });
  }
  return testCase;
}

async function resolveGradingProvider(
  provider: GradingConfig['provider'],
  providerMap: Record<string, ApiProvider>,
  context: { env?: Record<string, string>; basePath?: string },
): Promise<GradingConfig['provider']> {
  if (isSerializedApiProvider(provider)) {
    const candidateName =
      (typeof provider.label === 'string' && provider.label) ||
      (typeof provider.modelName === 'string' && provider.modelName) ||
      undefined;
    if (candidateName && providerMap[candidateName]) {
      return providerMap[candidateName];
    }
    return undefined;
  }
  if (!isProviderTypeMap(provider)) {
    return isApiProvider(provider) ? provider : resolveProvider(provider, providerMap, context);
  }
  return resolveConfiguredProviderReference(provider, providerMap);
}

/**
 * Reruns a single test result record by its ID, updates the evaluation and prompt metrics,
 * and returns the updated table output cell.
 */
export async function rerunTestResult(
  evalId: string,
  resultId: string,
): Promise<EvaluateTableOutput> {
  const eval_ = await Eval.findById(evalId);
  if (!eval_) {
    throw new Error('Eval not found');
  }

  const targetResult = await EvalResult.findById(resultId);
  if (!targetResult || targetResult.evalId !== evalId) {
    throw new Error('Result not found');
  }

  // Resolve configuration and providers from eval config
  const resolved = await resolveConfigs({}, eval_.config);
  const { testSuite, config, basePath } = resolved;
  const providerMap = buildConfiguredProviderMap(testSuite.providers);

  // Identify the target provider and prompt for this result's promptIdx
  let activeProvider: ApiProvider | undefined;
  let activePrompt: Prompt = targetResult.prompt;

  let currentPromptIdx = 0;
  for (const prov of testSuite.providers) {
    const providerKey = prov.id();
    for (const p of testSuite.prompts) {
      if (!isAllowedPrompt(p, testSuite.providerPromptMap?.[providerKey])) {
        continue;
      }
      if (currentPromptIdx === targetResult.promptIdx) {
        activeProvider = prov;
        activePrompt = p;
        break;
      }
      currentPromptIdx++;
    }
    if (activeProvider) {
      break;
    }
  }

  if (!activeProvider) {
    activeProvider =
      testSuite.providers.find(
        (p) =>
          p.id() === targetResult.provider?.id ||
          p.label === targetResult.provider?.label ||
          p.id() === targetResult.provider,
      ) ?? testSuite.providers[0];
  }

  if (!activeProvider) {
    throw new Error('No provider available to rerun evaluation');
  }

  // Build test case from unredacted eval config (or DB fallback) and resolve any custom providers
  const testCase = buildTestCaseForRerun(testSuite, targetResult);
  if (testCase.provider && !isApiProvider(testCase.provider)) {
    if (isSerializedApiProvider(testCase.provider)) {
      testCase.provider = undefined;
    } else {
      testCase.provider = await resolveProvider(testCase.provider, providerMap, {
        env: testSuite.env,
        basePath,
      });
    }
  }
  if (testCase.options?.provider && !isApiProvider(testCase.options.provider)) {
    testCase.options.provider = await resolveGradingProvider(
      testCase.options.provider,
      providerMap,
      {
        env: testSuite.env,
        basePath,
      },
    );
  }
  if (testCase.assert) {
    for (const assertion of testCase.assert) {
      if (
        assertion.type !== 'assert-set' &&
        assertion.provider &&
        !isApiProvider(assertion.provider)
      ) {
        assertion.provider = await resolveGradingProvider(assertion.provider, providerMap, {
          env: testSuite.env,
          basePath,
        });
      }
    }
  }

  if (typeof testCase.assertScoringFunction === 'string') {
    const { filePath: resolvedPath, functionName } = parseFileUrl(testCase.assertScoringFunction);
    testCase.assertScoringFunction = await loadFunction<ScoringFunction>({
      filePath: resolvedPath,
      functionName,
      basePath,
    });
  } else if (
    testCase.assertScoringFunction &&
    typeof testCase.assertScoringFunction !== 'function'
  ) {
    testCase.assertScoringFunction = undefined;
  }

  testCase.metadata = {
    ...testCase.metadata,
    evaluationId: evalId,
    testCaseId: testCase.metadata?.testCaseId || targetResult.id,
  };

  logger.debug(
    `[evalRerunService] Rerunning result ${resultId} (testIdx=${targetResult.testIdx}, promptIdx=${targetResult.promptIdx}) in eval ${evalId}`,
  );

  // Execute test case with fresh cache (cache disabled) and OTLP receiver active if tracing is enabled
  const evaluateResults = await cliState.withBasePath(basePath, () =>
    cliState.withConfig(config, () =>
      cliState.withEnv(testSuite.env ?? {}, async () => {
        const otlpReceiverAcquired = await startOtlpReceiverIfNeeded(testSuite, evalId);
        try {
          return await cache.withCacheEnabled(false, () =>
            runEval({
              provider: isApiProvider(testCase.provider) ? testCase.provider : activeProvider!,
              prompt: activePrompt,
              delay: 0,
              test: testCase,
              testSuite,
              nunjucksFilters: testSuite.nunjucksFilters,
              evaluateOptions: {
                cache: false,
              },
              testIdx: targetResult.testIdx,
              promptIdx: targetResult.promptIdx,
              repeatIndex: 0,
              isRedteam: Boolean(eval_.config.redteam),
              evalId,
            }),
          );
        } finally {
          await stopOtlpReceiverIfNeeded(otlpReceiverAcquired, evalId);
        }
      }),
    ),
  );

  const newResult = evaluateResults[0];
  if (!newResult) {
    throw new Error('Evaluation produced no result');
  }

  // Update targetResult and save
  await targetResult.updateFromEvaluateResult(newResult);

  // Recalculate prompt metrics on the Eval and persist
  await recalculatePromptMetrics(eval_);

  logger.debug(
    `[evalRerunService] Successfully updated result ${resultId} (success=${newResult.success}, score=${newResult.score})`,
  );

  return convertEvalResultToTableCell(targetResult);
}

/**
 * Reruns all results for a given test index (row) in an evaluation.
 */
export async function rerunTestCaseRow(
  evalId: string,
  testIdx: number,
): Promise<EvaluateTableOutput[]> {
  const eval_ = await Eval.findById(evalId);
  if (!eval_) {
    throw new Error('Eval not found');
  }

  const results = await EvalResult.findManyByEvalId(evalId, { testIdx });
  if (results.length === 0) {
    throw new Error(`No results found for test index ${testIdx}`);
  }

  const updatedOutputs: EvaluateTableOutput[] = [];
  for (const result of results) {
    const updated = await rerunTestResult(evalId, result.id);
    updatedOutputs.push(updated);
  }

  return updatedOutputs;
}
