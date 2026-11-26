# Project Structure & Architecture Guide

A practical map of the Promptfoo codebase with guidance on "where to look for things," key architectural flows, component locations, and discoveries made across the project.

---

## 1. High-Level Architecture Overview

Promptfoo is divided into three primary layers:

1. **Core Library & Execution Engine (`src/`):** Test running, provider integrations, assertion evaluation, red teaming, and persistence.
2. **Backend Server & API (`src/server/`):** Express API server exposing evaluations, datasets, prompts, traces, and execution services.
3. **Web Dashboard (`src/app/`):** Single-page web application (React 19, Vite, Tailwind CSS, Radix UI, MUI v7) for viewing, interacting with, analyzing, and rerunning evaluations.

---

## 2. Where to Look: By Task & Area

### 🖥️ Web Dashboard (Frontend) — `src/app/`

The dashboard is a Vite React application located in `src/app/`.

| Looking for...            | File / Directory                                               | Description                                                                                                                                                                      |
| :------------------------ | :------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Main Evaluation View**  | `src/app/src/pages/eval/components/ResultsView.tsx`            | Top-level view container managing evaluation header, settings, summary charts, and table.                                                                                        |
| **Evaluation Charts**     | `src/app/src/pages/eval/components/ResultsCharts.tsx`          | Summary charts: stacked pass/fail bar comparison grouped by test description and absolute metrics comparison chart with interactive show/hide toggles.                           |
| **Evaluation Table**      | `src/app/src/pages/eval/components/ResultsTable.tsx`           | Grid rendering evaluation rows and columns, pagination, filtering, rating handlers, and rerun dispatches.                                                                        |
| **Output Cells**          | `src/app/src/pages/eval/components/EvalOutputCell.tsx`         | Renders individual result cells: text/markdown/images/audio, latency/cost/token metrics, pass/fail badges, and the action bar (rating thumbs, highlight, comment, rerun button). |
| **Details Slide-Over**    | `src/app/src/pages/eval/components/EvalOutputPromptDialog.tsx` | Radix Sheet / drawer displaying prompt, raw response, assertions/rubrics, conversation history, metadata, OTel traces, and dialog-level rerun button.                            |
| **Table State (Zustand)** | `src/app/src/pages/eval/components/store.ts`                   | Global store managing table head/body, filtering state, pagination, and data-fetching (`fetchEvalData`).                                                                         |
| **View Settings State**   | `src/app/src/pages/eval/components/store.ts`                   | Controls display options: markdown rendering, JSON formatting, showing/hiding stats, image sizes.                                                                                |
| **API Client & Hooks**    | `src/app/src/hooks/useEvalOperations.ts`                       | Central hooks calling backend API endpoints via `callApi` (e.g., `rerunTestResult`, `replayEvaluation`, `fetchTraces`).                                                          |
| **Route Definitions**     | `src/app/src/constants/routes.ts`                              | Centralized constants and path builders for all frontend API calls and app pages.                                                                                                |
| **Shared UI Components**  | `src/app/src/components/ui/`                                   | Primitive UI components (buttons, sheets, tooltips, dialogs, tabs).                                                                                                              |

---

### ⚙️ Backend Server & API Routes — `src/server/`

The Express server layer located in `src/server/`.

| Looking for...                   | File / Directory                          | Description                                                                                                                                   |
| :------------------------------- | :---------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------- |
| **Server Entry & App Setup**     | `src/server/server.ts`                    | Creates Express app instance (`createApp`), registers CORS, static serving, and routers.                                                      |
| **Eval API Endpoints**           | `src/server/routes/eval.ts`               | Express router for `/api/eval`. Handles eval CRUD, table data retrieval, ratings, and test case reruns.                                       |
| **Rerun Service**                | `src/server/services/evalRerunService.ts` | Orchestrates single test case and row reruns without cache, resolves providers, updates database records, and triggers metric recalculations. |
| **Zod API Schemas**              | `src/types/api/eval.ts`                   | Strong Zod request/response validation schemas for all `/api/eval` endpoints.                                                                 |
| **Error & Validation Utilities** | `src/server/utils.ts`                     | Standard helpers `sendError` and `replyValidationError`.                                                                                      |

---

### 💾 Data Models & Database — `src/models/` & `src/database/`

Promptfoo uses SQLite (and libSQL for cloud persistence) via Drizzle ORM. Default database location: `~/.promptfoo/promptfoo.db`.

| Looking for...              | File / Directory              | Description                                                                                                                                                                                                     |
| :-------------------------- | :---------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Evaluation Model**        | `src/models/eval.ts`          | High-level evaluation record (`evals` table). Stores eval config, timestamps, author, and summary prompt metrics.                                                                                               |
| **Evaluation Result Model** | `src/models/evalResult.ts`    | Single test cell result (`eval_results` table). Tracks `evalId`, `testIdx`, `promptIdx`, response, score, grading result, latency, token usage, cost. Includes `updateFromEvaluateResult` for in-place updates. |
| **Table Schemas**           | `src/database/tables.ts`      | Drizzle ORM table definitions (`evalsTable`, `evalResultsTable`, etc.).                                                                                                                                         |
| **Database Migrations**     | `drizzle/` & `src/migrate.ts` | Drizzle database schema migrations and runner (`runDbMigrations`).                                                                                                                                              |
| **Metrics Recalculation**   | `src/node/retry.ts`           | `recalculatePromptMetrics(eval_)` calculates overall pass/fail counts, scores, token usage, latency, and cost from individual `EvalResult`s and notifies listeners.                                             |

---

### 🧠 Core Evaluation Engine — `src/` & `src/providers/`

| Looking for...              | File / Directory              | Description                                                                                                                   |
| :-------------------------- | :---------------------------- | :---------------------------------------------------------------------------------------------------------------------------- |
| **Evaluation Orchestrator** | `src/evaluator.ts`            | `evaluate()` and `runEval()` execute test cases against providers, evaluate assertions, and gather results.                   |
| **LLM Providers**           | `src/providers/`              | Provider implementations (OpenAI, Anthropic, Bedrock, Ollama, Python custom providers, etc.).                                 |
| **Grading Providers**       | `src/util/gradingProvider.ts` | Handles resolution of judge/evaluator models for `llm-rubric` and model-graded assertions.                                    |
| **Assertion Handlers**      | `src/assertions/`             | Assertion matchers (e.g. `equals`, `contains`, `regex`, `similar`, `llm-rubric`, `python`, etc.).                             |
| **Caching Layer**           | `src/cache.ts`                | Central disk cache. Includes `withCacheEnabled(false, ...)` helper for running fresh evaluations without cache contamination. |

---

### 🧪 Test Structure — `test/` & Frontend Tests

| Looking for...                | File / Directory                                 | Description                                                                                                                         |
| :---------------------------- | :----------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------- |
| **Backend Integration Tests** | `test/server/`                                   | Vitest suites testing server endpoints and services (e.g., `test/server/routes/eval.rerun.test.ts`, `test/server/eval.test.ts`).    |
| **Test Factories**            | `test/factories/evalFactory.ts`                  | Utilities to construct mock `Eval` and `EvalResult` database records for tests.                                                     |
| **Frontend Component Tests**  | `src/app/src/pages/**/__tests__` or `*.test.tsx` | Vitest + React Testing Library tests for dashboard components (e.g., `EvalOutputCell.test.tsx`, `EvalOutputPromptDialog.test.tsx`). |

---

## 3. Discovered Patterns & Conventions

### Frontend Patterns

- **API Calls:** Never use raw `fetch()` directly in UI components. Use `callApi` from `@app/utils/api` or compose through custom hooks in `src/app/src/hooks/useEvalOperations.ts`.
- **State Updates:** The dashboard uses Zustand (`useTableStore`). When updating cell state after an asynchronous action (e.g. rating, rerun):
  1. Update the in-memory `table.body` row immediately for responsive feedback.
  2. Call `fetchEvalData(evalId, { skipLoadingState: true })` to refresh server-side computed metrics without triggering full-page loading indicators or flicker.
- **Action Buttons in Cells:** Actions in `EvalOutputCell` are grouped in `.cell-actions`, visible on hover or when `Shift` is held. Buttons that perform async operations should indicate progress (e.g. `animate-spin` on icon) and be disabled while running.
- **Evaluation Summary Charts (`ResultsCharts`):**
  - **Chart Availability Gating:** In `ResultsView.tsx`, `canRenderResultsCharts` checks `resultsChartsUnavailableReasons` (requiring loaded config, at least 1 prompt, and valid numeric scores) to show or provide toggle controls for the charts accordion. Single-prompt evaluations are supported directly by the Results by Description and Metrics Comparison charts.
  - **Per-Model Visual Palette:** Pass and fail segments use a curated color palette (`MODEL_COLORS`). Each model receives a distinct solid color for passed tests and a quieter, translucent version (`rgba(..., 0.28)` with a matching solid border) for failed tests so multi-model comparison bars are immediately distinguishable.
  - **Human-Readable Labels:** Chart labels and tooltips resolve model/eval descriptions using `getPromptDisplayLabel()` (referencing `config.description` and stripping raw `[eval-xxx]` prefixes).
  - **Test Grouping:** Test cases in `table.body` are grouped by description using `row.description?.trim() || row.test?.description?.trim() || '(No description)'`.
  - **Metrics Extraction:** Named metrics originate in `prompt.metrics?.namedScores` across all `table.head.prompts`. Absolute scores should be rendered directly without normalization against the maximum model score.
  - **State Persistence via `useResultsViewSettingsStore`:** Chart filters (`descriptionChartPromptView`), stacked/grouped modes (`metricChartStacked`), metric visibility exclusions (`metricChartHiddenMetrics`), chart drawer visibility (`showResultsCharts`), and table zoom (`resultsTableZoom`) are persisted in `localStorage` (`eval-settings` store, versioned). Hidden metrics use an exclusion list so newly introduced metrics default to visible.
  - **Chart.js Typings & Lifecycle:**
    - Chart configurations require `animation: false as const` to satisfy TypeScript's strict `_DeepPartialObject<AnimationSpec>` typing.
    - Always call `chartInstance.current.destroy()` before re-creating charts on a canvas ref to avoid "Canvas is already in use" runtime errors.
    - Dataset order determines stacking order from bottom to top (dataset at index 0 renders at the base, dataset at index 1 stacks above it). For multi-model grouped stacks, assign distinct `stack: 'stack-id'` attributes.

### Backend & Service Patterns

- **Multi-Eval Comparison Table Merging (`evalTableUtils.ts`):** `mergeComparisonTables()` handles merging prompts and results from multiple evals during comparison views. It accepts `description` for both main and compared evals, prefixing prompt labels with human-readable descriptions (e.g. `[GPT-4 Baseline]`) instead of raw eval IDs (`[eval-xxx]`) with graceful fallback when descriptions are absent.
- **Nested Provider Resolution:** When test cases or assertions reference judge models (e.g., for `llm-rubric`), their configurations are stored as JSON configs in the DB, not initialized instances. They must be rehydrated using `resolveProvider` and `resolveGradingProvider`.
- **Cache Invalidation for Retries:** Transient API timeouts, 5xx errors, or malformed JSON responses can be cached if not guarded. When performing ad-hoc reruns, always wrap execution in `cache.withCacheEnabled(false, ...)` to ensure a live network call.
- **Evaluation Consistency:** Any update to individual `EvalResult` rows must be followed by `recalculatePromptMetrics(eval_)` to keep overall evaluation pass/fail percentages, costs, latencies, and token counts consistent.

---

## 4. Deployment & Infrastructure Notes

### Docker Volume Mounting & Asset Shadowing

- **Root Directory Bind Mounts:** Never mount a host project directory directly over `/app` (e.g., `-v /path/on/host:/app`) in containerized deployments. Bind mounts completely overlay container directories, shadowing pre-compiled production assets in `/app/dist` (e.g., Vite frontend bundle, compiled server code) and container `node_modules` with host files, causing stale assets or missing module errors.
- **Recommended Approaches:**
  1. **Dedicated Subfolder (Preferred):** Place custom test scripts, assertions, rubrics, and config files under `/app/custom/` and mount only that directory:
     ```bash
     docker run -v /path/on/host/custom:/app/custom ghcr.io/promptfoo/promptfoo:latest
     ```
  2. **Anonymous Volume Masking:** If `/app` must be bind-mounted, mask container build directories so the container's built assets take precedence:
     ```bash
     docker run -v /path/on/host:/app -v /app/dist -v /app/node_modules ghcr.io/promptfoo/promptfoo:latest
     ```

- **Automatic Custom Python Dependencies:** If your custom Python assertions or transforms require external packages, place a `requirements.txt` file in the mounted `/app/custom/` directory (`/app/custom/requirements.txt`). On container startup or recreation, the container entrypoint automatically detects this file and runs `pip install -r /app/custom/requirements.txt --break-system-packages`, eliminating the need to manually enter the container via `/bin/ash` to install dependencies. You can override the requirements path using the `PROMPTFOO_PYTHON_REQUIREMENTS` environment variable.
