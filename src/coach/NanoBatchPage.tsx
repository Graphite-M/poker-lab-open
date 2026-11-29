import { useCallback, useEffect, useState, useSyncExternalStore, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { buildHandFacts, type HandFacts } from './facts';
import { answerHand } from './handAnswer';
import { defaultFollowUpQuestion } from './learning';
import { coachRuntime } from './runtime';
import { HandAnswerCache } from './answerCache';
import { sourceLabel, type ModelPort } from './coach';
import {
  classifyNanoBatchOutcome,
  canRunNanoBatch,
  fixedSyntheticNanoBatch,
  questionFromRawText,
  toBatchQuestion,
  type NanoBatchCase,
  type NanoBatchModelCall,
  type NanoBatchQuestion,
  type NanoBatchReport,
  type NanoBatchRow,
} from './nanoBatch';

const FIXTURES = fixedSyntheticNanoBatch();
const VISIT_CACHE = new HandAnswerCache(null);

interface WarmupRecord {
  automaticAttempted: boolean;
  automaticStartedAt: number | null;
  automaticStartedAtIso: string | null;
  automaticLatencyMs: number | null;
  manualClicked: boolean;
  manualStartedAt: number | null;
  manualStartedAtIso: string | null;
  manualLatencyMs: number | null;
  deviceStateBefore: string;
  manualClicks: number;
}

const errorDetails = (error: unknown): { name: string; message: string } => ({
  name: error instanceof Error ? error.name : 'UnknownError',
  message: error instanceof Error ? error.message : String(error),
});

function scriptAssets(): string[] {
  const origin = window.location.origin;
  return Array.from(new Set(
    performance.getEntriesByType('resource')
      .map((entry) => entry.name)
      .filter((name) => name.startsWith(origin) && /\/assets\/.*\.js(?:\?|$)/.test(name)),
  )).sort();
}

function instrumentPort(port: ModelPort, calls: NanoBatchModelCall[]): ModelPort {
  return async (call) => {
    const started = performance.now();
    const row: NanoBatchModelCall = {
      mode: call.mode,
      cloudModel: call.cloudModel,
      startedAt: new Date().toISOString(),
      latencyMs: null,
      aborted: false,
      returnedAfterAbort: false,
      source: null,
      rawText: null,
      errorName: null,
      error: null,
    };
    calls.push(row);
    if (calls.length > 1) {
      calls.pop();
      throw new Error('A second model call was blocked by the one-call measurement limit.');
    }
    if (call.mode !== 'only_on_device') {
      row.errorName = 'CloudRouteBlocked';
      row.error = 'The synthetic Nano check permits device-only inference.';
      row.latencyMs = Math.max(0, Math.round(performance.now() - started));
      throw new Error(row.error);
    }

    const markAborted = (): void => {
      row.aborted = true;
      if (row.latencyMs === null) {
        row.errorName = 'AbortError';
        row.error = 'The model call was aborted when its answer deadline ended.';
        row.latencyMs = Math.max(0, Math.round(performance.now() - started));
      }
    };
    call.signal?.addEventListener('abort', markAborted, { once: true });
    try {
      const reply = await port(call);
      row.source = reply.source;
      row.rawText = reply.text;
      row.returnedAfterAbort = call.signal?.aborted === true;
      row.latencyMs = Math.max(0, Math.round(performance.now() - started));
      return reply;
    } catch (error) {
      const details = errorDetails(error);
      row.errorName = details.name;
      row.error = details.message;
      row.latencyMs = Math.max(0, Math.round(performance.now() - started));
      throw error;
    } finally {
      call.signal?.removeEventListener('abort', markAborted);
    }
  };
}

function modelReplyFrom(calls: readonly NanoBatchModelCall[]): string | null {
  return [...calls].reverse().find((call) => call.rawText !== null)?.rawText ?? null;
}

interface RiverPriceProposal {
  questionId: string;
  betChips: number;
}

function riverPriceProposalFrom(text: string | null): RiverPriceProposal | null {
  if (text === null) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const questionId = Reflect.get(parsed, 'questionId');
    const betChips = Reflect.get(parsed, 'betChips');
    return typeof questionId === 'string' && Number.isSafeInteger(betChips)
      ? { questionId, betChips: betChips as number }
      : null;
  } catch {
    return null;
  }
}

function displayedRiverPrice(question: NanoBatchQuestion | null): number | null {
  if (question === null) return null;
  const match = /^At a (\d+(?:\.\d+)?)-chip river bet, which earns more against the fixed range\?$/.exec(question.prompt);
  if (match === null) return null;
  const betChips = Number(match[1]);
  return Number.isSafeInteger(betChips) ? betChips : null;
}

function riverPriceScenarioFor(facts: HandFacts, step: number | null): NanoBatchRow['riverPriceScenario'] {
  if (step === null) return null;
  const decision = facts.decisions.find((entry) => entry.step === step);
  const exercise = decision?.riverPriceExercise;
  return decision === undefined || exercise == null ? null : { step, exercise };
}

function makeRow(input: {
  testCase: NanoBatchCase;
  facts: HandFacts;
  deviceState: string;
  deviceStateAfter: string;
  calls: NanoBatchModelCall[];
  answer: Awaited<ReturnType<typeof answerHand>>;
}): NanoBatchRow {
  const { testCase, facts, deviceState, deviceStateAfter, calls, answer } = input;
  const rawText = modelReplyFrom(calls);
  const modelQuestionId = questionFromRawText(rawText);
  const defaultQuestion = defaultFollowUpQuestion(facts);
  const selectedQuestion = answer.followUp;
  const riverPriceScenario = riverPriceScenarioFor(facts, selectedQuestion?.step ?? defaultQuestion?.step ?? null);
  const verification = answer.answer.verification;
  const latestModelSource = [...calls].reverse().find((call) => call.source !== null)?.source ?? null;
  const outcome = classifyNanoBatchOutcome({
    callCount: calls.length,
    modelSource: latestModelSource,
    answerSource: answer.answer.source,
    offlineCause: answer.answer.offlineCause,
    fallbackReason: answer.answer.fallbackReason,
    verificationPassed: verification?.passed ?? null,
    deviceState,
    modelAborted: calls.some((call) => call.aborted),
  });

  return {
    caseId: testCase.id,
    label: testCase.label,
    sourceHandNumber: testCase.sourceHandNumber,
    handId: testCase.record.id,
    heroCards: testCase.cards,
    deviceState,
    deviceStateAfter,
    outcome,
    attempted: calls.length > 0,
    answerLatencyMs: answer.answer.latencyMs,
    calls,
    verification: verification === null ? null : { passed: verification.passed, problems: verification.problems },
    riverPriceScenario,
    offlineCause: answer.answer.offlineCause,
    fallbackReason: answer.answer.fallbackReason,
    shown: {
      source: sourceLabel(answer.answer),
      headline: answer.answer.content.headline,
      explanation: answer.answer.content.explanation,
      tip: answer.answer.content.tip,
      questionId: selectedQuestion?.id ?? null,
    },
    modelQuestionId,
    selectedQuestion: toBatchQuestion(selectedQuestion),
    deterministicDefaultQuestion: toBatchQuestion(defaultQuestion),
    modelChangedQuestionId: answer.answer.source === 'on_device' && modelQuestionId !== null
      ? modelQuestionId !== (defaultQuestion?.id ?? null)
      : null,
  };
}

function failedRow(testCase: NanoBatchCase, facts: HandFacts | null, deviceState: string, error: unknown): NanoBatchRow {
  const details = errorDetails(error);
  const defaultQuestion = facts === null ? null : defaultFollowUpQuestion(facts);
  return {
    caseId: testCase.id,
    label: testCase.label,
    sourceHandNumber: testCase.sourceHandNumber,
    handId: testCase.record.id,
    heroCards: testCase.cards,
    deviceState,
    deviceStateAfter: coachRuntime.getView().deviceModel,
    outcome: 'failed',
    attempted: false,
    answerLatencyMs: 0,
    calls: [],
    verification: null,
    riverPriceScenario: facts === null ? null : riverPriceScenarioFor(facts, defaultQuestion?.step ?? null),
    offlineCause: 'failed',
    fallbackReason: `${details.name}: ${details.message}`,
    shown: { source: 'Rule-book coach · no AI', headline: '', explanation: '', tip: '', questionId: null },
    modelQuestionId: null,
    selectedQuestion: null,
    deterministicDefaultQuestion: toBatchQuestion(defaultQuestion),
    modelChangedQuestionId: null,
  };
}

function summarize(rows: readonly NanoBatchRow[]): NanoBatchReport['summary'] {
  const count = (outcome: NanoBatchRow['outcome']) => rows.filter((row) => row.outcome === outcome).length;
  return {
    totalCases: rows.length,
    accepted: count('accepted'),
    rejected: count('rejected'),
    timeout: count('timeout'),
    skippedAfterDeviceRest: count('skipped_after_device_rest'),
    unavailable: count('unavailable'),
    notConfigured: count('not_configured'),
    disabled: count('disabled'),
    failed: count('failed'),
    unexpectedCloud: count('unexpected_cloud'),
    generatedOnDevice: rows.filter((row) => row.calls.some((call) => call.source === 'on_device')).length,
    generatedInCloud: rows.filter((row) => row.calls.some((call) => call.source === 'in_cloud')).length,
    ruleBookResponses: rows.filter((row) => row.shown.source === 'Rule-book coach · no AI').length,
    modelQuestionChangedFromDefault: rows.filter((row) => row.modelChangedQuestionId === true).length,
  };
}

function deviceStatusLabel(state: string): string {
  switch (state) {
    case 'available': return 'Gemini Nano is available';
    case 'downloadable': return 'Gemini Nano needs to be downloaded in Chrome';
    case 'downloading': return 'Gemini Nano is downloading in Chrome';
    case 'unsupported': return 'This Chrome does not support Gemini Nano';
    case 'unavailable': return 'Gemini Nano is unavailable in this Chrome';
    case 'checking': return 'Checking Gemini Nano';
    default: return state;
  }
}

function questionDetails(question: NanoBatchQuestion | null): ReactElement {
  if (question === null) return <span>Unavailable</span>;
  return (
    <>
      <strong>{question.kind} · step {String(question.step)} · {question.id}</strong>
      <p>{question.context}</p>
      <p>{question.prompt}</p>
      <ul>{question.options.map((option) => <li key={option.value}>{option.label}</li>)}</ul>
      <p>Answer: {question.answer}</p>
      <p>{question.explanation}</p>
    </>
  );
}

export function NanoBatchPage(): ReactElement {
  const runtimeView = useSyncExternalStore(coachRuntime.subscribe, coachRuntime.getView, coachRuntime.getView);
  const [warmup, setWarmup] = useState<WarmupRecord>({
    automaticAttempted: false,
    automaticStartedAt: null,
    automaticStartedAtIso: null,
    automaticLatencyMs: null,
    manualClicked: false,
    manualStartedAt: null,
    manualStartedAtIso: null,
    manualLatencyMs: null,
    deviceStateBefore: runtimeView.deviceModel,
    manualClicks: 0,
  });
  const [running, setRunning] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [progress, setProgress] = useState(0);
  const [rows, setRows] = useState<NanoBatchRow[]>([]);
  const [report, setReport] = useState<NanoBatchReport | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);

  useEffect(() => {
    const startedAt = performance.now();
    const startedAtIso = new Date().toISOString();
    const deviceStateBefore = coachRuntime.getView().deviceModel;
    void coachRuntime.warmDeviceModel().then(() => {
      const state = coachRuntime.getView().warmup;
      setWarmup((current) => ({
        ...current,
        automaticAttempted: true,
        automaticStartedAt: startedAt,
        automaticStartedAtIso: startedAtIso,
        deviceStateBefore,
        automaticLatencyMs: state.status === 'warm' && state.ms !== null
          ? state.ms
          : state.status === 'warming' || state.status === 'waitingForTap'
            ? null
            : Math.max(0, Math.round(performance.now() - startedAt)),
      }));
    });
  }, []);

  const warmUp = useCallback(async () => {
    if (running || completed) return;
    const startedAt = performance.now();
    const startedAtIso = new Date().toISOString();
    setWarmup((current) => ({
      ...current,
      manualClicked: true,
      manualStartedAt: current.manualStartedAt ?? startedAt,
      manualStartedAtIso: current.manualStartedAtIso ?? startedAtIso,
      manualClicks: current.manualClicks + 1,
      deviceStateBefore: current.automaticAttempted ? current.deviceStateBefore : runtimeView.deviceModel,
      manualLatencyMs: null,
    }));
    try {
      await coachRuntime.warmDeviceModel();
      const state = coachRuntime.getView().warmup;
      setWarmup((current) => ({
        ...current,
        manualLatencyMs: state.status === 'warm' && state.ms !== null
          ? state.ms
          : state.status === 'warming' || state.status === 'waitingForTap'
            ? null
            : Math.max(0, Math.round(performance.now() - startedAt)),
      }));
    } catch (error) {
      setPageError(errorDetails(error).message);
      setWarmup((current) => ({ ...current, manualLatencyMs: Math.max(0, Math.round(performance.now() - startedAt)) }));
    }
  }, [completed, running, runtimeView.deviceModel]);

  const run = useCallback(async () => {
    if (!canRunNanoBatch({ running, completed, warmupStatus: runtimeView.warmup.status })) return;
    const startedAt = new Date().toISOString();
    setRunning(true);
    setCompleted(true);
    setProgress(0);
    setRows([]);
    setPageError(null);
    const resultRows: NanoBatchRow[] = [];

    for (const [index, testCase] of FIXTURES.entries()) {
      setProgress(index + 1);
      const calls: NanoBatchModelCall[] = [];
      let deviceState = coachRuntime.getView().deviceModel;
      let facts: HandFacts | null = null;
      try {
        facts = buildHandFacts(testCase.record, { kind: 'imported' });
        const result = await answerHand(
          {
            key: testCase.record.id,
            build: () => facts as HandFacts,
            consented: false,
            asked: true,
          },
          {
            answers: VISIT_CACHE,
            environment: async () => {
              const environment = await coachRuntime.environment();
              deviceState = environment.deviceModel?.() ?? coachRuntime.getView().deviceModel;
              return environment.port === null
                ? environment
                : { ...environment, port: instrumentPort(environment.port, calls) };
            },
          },
        );
        resultRows.push(makeRow({
          testCase,
          facts,
          deviceState,
          deviceStateAfter: coachRuntime.getView().deviceModel,
          calls,
          answer: result,
        }));
      } catch (error) {
        resultRows.push(failedRow(testCase, facts, deviceState, error));
      }
      setRows([...resultRows]);
    }

    const finalWarmup = coachRuntime.getView().warmup;
    const reportData: NanoBatchReport = {
      schemaVersion: 1,
      product: 'Poker Lab',
      startedAt,
      finishedAt: new Date().toISOString(),
      browser: navigator.userAgent,
      pageUrl: window.location.href,
      moduleUrl: import.meta.url,
      scriptAssets: scriptAssets(),
      handFacts: { builder: 'buildHandFacts default settings', equityIterations: 2000 },
      privacy: {
        input: 'fixed synthetic demo hands only',
        inferenceMode: 'ONLY_ON_DEVICE',
        cloudConsent: false,
        persistentAnswerCache: false,
        userProgressWrites: false,
      },
      warmup: {
        automaticAttempted: warmup.automaticAttempted,
        automaticStartedAt: warmup.automaticStartedAtIso,
        automaticLatencyMs: warmup.automaticLatencyMs ?? (finalWarmup.status === 'warm' ? finalWarmup.ms : null),
        manualClicked: warmup.manualClicked,
        manualClicks: warmup.manualClicks,
        manualStartedAt: warmup.manualStartedAtIso,
        manualLatencyMs: warmup.manualLatencyMs,
        state: finalWarmup.status,
        deviceStateBefore: warmup.deviceStateBefore,
        deviceStateAfter: coachRuntime.getView().deviceModel,
        reason: finalWarmup.status === 'failed' ? finalWarmup.reason : null,
      },
      summary: summarize(resultRows),
      rows: resultRows,
    };
    setReport(reportData);
    setRunning(false);
  }, [completed, running, runtimeView.warmup.status, warmup]);

  const download = (): void => {
    if (report === null) return;
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `poker-nano-check-${report.startedAt.replaceAll(':', '-').replaceAll('.', '-')}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const warmupPending = runtimeView.warmup.status === 'waitingForTap' || runtimeView.warmup.status === 'warming';

  return (
    <main className="min-h-dvh bg-room px-4 py-8 text-chalk md:px-8" data-testid="nano-batch">
      <div className="mx-auto max-w-5xl space-y-6">
        <h1 className="text-[20px] font-semibold">Gemini Nano check</h1>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void warmUp()}
            disabled={running || completed || runtimeView.warmup.status === 'warming' || runtimeView.warmup.status === 'warm' || warmup.manualClicked && !warmupPending}
            className="min-h-10 rounded-lg border border-hair-2 bg-panel-2 px-4 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50"
          >
            {runtimeView.warmup.status === 'waitingForTap' ? 'Tap to warm up' : runtimeView.warmup.status === 'warming' ? 'Warming up' : runtimeView.warmup.status === 'warm' ? 'Warmed' : warmup.manualClicked ? 'Checked' : 'Warm up'}
          </button>
          <button
            type="button"
            onClick={() => void run()}
            disabled={!canRunNanoBatch({ running, completed, warmupStatus: runtimeView.warmup.status })}
            className="min-h-10 rounded-lg bg-emerald-btn px-4 text-sm font-semibold text-chalk disabled:cursor-not-allowed disabled:opacity-50"
          >
            {running ? `Hand ${String(progress)} of ${String(FIXTURES.length)}` : 'Run five hands'}
          </button>
          <button
            type="button"
            onClick={download}
            disabled={report === null}
            className="min-h-10 rounded-lg border border-hair-2 bg-panel-2 px-4 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50"
          >
            Download JSON
          </button>
        </div>

        <p role="status" className="text-sm text-chalk-soft">
          {deviceStatusLabel(runtimeView.deviceModel)}
          {runtimeView.warmup.status === 'warm' && runtimeView.warmup.ms !== null ? ` · Warmed in ${String(runtimeView.warmup.ms)} ms` : ''}
          {runtimeView.warmup.status === 'failed' ? ` · ${runtimeView.warmup.reason}` : ''}
        </p>
        {pageError !== null && <p role="alert" className="text-sm text-loss">{pageError}</p>}

        {report !== null && (
          <section aria-label="Summary" className="rounded-xl border border-hair bg-panel p-4">
            <h2 className="text-base font-semibold">Results</h2>
            <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <SummaryItem label="Generated on device" value={report.summary.generatedOnDevice} />
              <SummaryItem label="Generated in cloud" value={report.summary.generatedInCloud} />
              <SummaryItem label="Rule-book responses" value={report.summary.ruleBookResponses} />
              <SummaryItem label="Passed check" value={report.summary.accepted} />
              <SummaryItem label="Rejected" value={report.summary.rejected} />
              <SummaryItem label="Timeout" value={report.summary.timeout} />
              <SummaryItem label="Skipped after rest" value={report.summary.skippedAfterDeviceRest} />
              <SummaryItem label="Unavailable" value={report.summary.unavailable} />
              <SummaryItem label="Question differs from default" value={report.summary.modelQuestionChangedFromDefault} />
              <SummaryItem label="Other failures" value={report.summary.failed + report.summary.notConfigured + report.summary.disabled + report.summary.unexpectedCloud} />
            </dl>
          </section>
        )}

        {rows.map((row) => <BatchResult key={row.caseId} row={row} />)}
      </div>
    </main>
  );
}

function SummaryItem({ label, value }: { label: string; value: number }): ReactElement {
  return (
    <div className="rounded-lg bg-panel-2 px-3 py-2">
      <dt className="text-xs text-chalk-mute">{label}</dt>
      <dd className="mt-1 text-xl font-semibold tabular-nums">{String(value)}</dd>
    </div>
  );
}

function BatchResult({ row }: { row: NanoBatchRow }): ReactElement {
  const questionDiffers = row.modelChangedQuestionId === null
    ? 'Not measured'
    : row.modelChangedQuestionId ? 'Yes' : 'No';
  const priceProposal = riverPriceProposalFrom(modelReplyFrom(row.calls));
  const priceResult = row.selectedQuestion?.riverPriceResult ?? null;
  const displayedBetChips = displayedRiverPrice(row.selectedQuestion);
  const priceScenario = row.riverPriceScenario;
  return (
    <article className="rounded-xl border border-hair bg-panel p-4" data-case={row.caseId}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{row.label} · Hand #{row.sourceHandNumber} · {row.heroCards}</h2>
        <span className="rounded-full border border-hair-2 bg-panel-2 px-3 py-1 text-xs font-semibold">{row.outcome.replaceAll('_', ' ')}</span>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-5 gap-y-2 text-sm sm:grid-cols-4">
        <Fact label="Hand" value={row.handId} />
        <Fact label="Device" value={row.deviceState} />
            <Fact label="Device after" value={row.deviceStateAfter} />
        <Fact label="Model calls" value={row.calls.length} />
        <Fact label="Answer time" value={`${String(row.answerLatencyMs)} ms`} />
        <Fact label="Checker" value={row.verification === null ? 'No model answer' : row.verification.passed ? 'Passed' : 'Rejected'} />
        <Fact label="Question differs" value={questionDiffers} />
        <Fact label="Model question ID" value={row.modelQuestionId ?? 'None'} />
        <Fact label="Displayed source" value={row.shown.source} />
      </dl>
      {row.fallbackReason !== null && <p className="mt-3 text-sm text-chalk-soft">{row.fallbackReason}</p>}
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <div>
          <h3 className="text-sm font-semibold">Shown by the coach</h3>
          <p className="mt-2 text-sm font-semibold">{row.shown.headline || 'No coach response'}</p>
          {row.shown.explanation && <p className="mt-1 text-sm text-chalk-soft">{row.shown.explanation}</p>}
          {row.shown.tip && <p className="mt-1 text-sm text-chalk">{row.shown.tip}</p>}
          <details className="mt-3 rounded-lg border border-hair bg-panel-2 p-3 text-sm">
            <summary className="cursor-pointer font-semibold">Shown follow-up</summary>
            <div className="mt-2 space-y-1">{questionDetails(row.selectedQuestion)}</div>
          </details>
        </div>
        <div>
          <h3 className="text-sm font-semibold">Deterministic default</h3>
          <div className="mt-2 space-y-1 text-sm text-chalk-soft">{questionDetails(row.deterministicDefaultQuestion)}</div>
        </div>
      </div>
      {priceScenario !== null && (
        <section aria-label="River price evidence" className="mt-4 rounded-lg border border-hair bg-panel-2 p-3">
          <h3 className="text-sm font-semibold">River price evidence</h3>
          <dl className="mt-2 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
            <Fact label="Model proposal" value={priceProposal?.betChips ?? 'None'} />
            <Fact label="Proposal question" value={priceProposal?.questionId ?? 'None'} />
            <Fact label="Accepted price" value={priceResult?.acceptedBetChips ?? 'None'} />
            <Fact label="Shown price" value={displayedBetChips ?? 'None'} />
            <Fact label="Price source" value={priceResult?.priceSource ?? 'No price question'} />
            <Fact label="Local default" value={priceScenario.exercise.defaultBetChips} />
            <Fact label="Call EV vs fold" value={priceResult?.callValueChips ?? 'Not measured'} />
            <Fact label="Best action" value={priceResult?.correctAction ?? 'Not measured'} />
          </dl>
          <details className="mt-3 rounded-lg border border-hair bg-panel p-3 text-sm">
            <summary className="cursor-pointer font-semibold">Scenario and safe price bands</summary>
            <dl className="mt-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
              <Fact label="Question step" value={priceScenario.step} />
              <Fact label="Pot before bet" value={priceScenario.exercise.potBeforeBetChips} />
              <Fact label="Win chance" value={`${String(priceScenario.exercise.winChancePct)}%`} />
              <Fact label="Legal bet" value={`${String(priceScenario.exercise.minBetChips)}–${String(priceScenario.exercise.maxBetChips)} chips`} />
              <Fact label="Effective stack" value={priceScenario.exercise.effectiveStackChips} />
              <Fact label="Recorded bet" value={priceScenario.exercise.recordedBetChips} />
              <Fact label="Bet increment" value={priceScenario.exercise.betStepChips} />
              <Fact label="Safe alternatives" value={priceScenario.exercise.alternativeBetCount} />
              <Fact label="Break-even call" value={priceScenario.exercise.breakEvenCallChips} />
              <Fact label="Call-price bands" value={priceScenario.exercise.callRanges.map((range) => `${String(range.minChips)}–${String(range.maxChips)} step ${String(range.stepChips)}`).join(', ') || 'None'} />
              <Fact label="Fold-price bands" value={priceScenario.exercise.foldRanges.map((range) => `${String(range.minChips)}–${String(range.maxChips)} step ${String(range.stepChips)}`).join(', ') || 'None'} />
            </dl>
          </details>
        </section>
      )}
      {row.verification?.problems.length ? (
        <ul className="mt-3 list-disc pl-5 text-sm text-loss">{row.verification.problems.map((problem) => <li key={`${problem.kind}-${problem.found}`}>{`${problem.kind}: ${problem.found}`}</li>)}</ul>
      ) : null}
      {row.calls.map((call, index) => (
        <details key={`${row.caseId}-call-${String(index)}`} className="mt-3 rounded-lg border border-hair bg-panel-2 p-3 text-sm">
          <summary className="cursor-pointer font-semibold">Model response {String(index + 1)}</summary>
          <dl className="mt-2 grid grid-cols-2 gap-2 text-xs">
            <Fact label="Mode" value={call.mode} />
            <Fact label="SDK source" value={call.source ?? 'No answer'} />
            <Fact label="Latency" value={call.latencyMs === null ? 'Pending' : `${String(call.latencyMs)} ms`} />
            <Fact label="Aborted" value={call.aborted ? 'Yes' : 'No'} />
            <Fact label="Reply after deadline" value={call.returnedAfterAbort ? 'Yes' : 'No'} />
            <Fact label="Configured cloud model" value={call.cloudModel} />
          </dl>
          {call.error !== null && <p className="mt-2 text-loss">{call.errorName}: {call.error}</p>}
          <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words text-xs text-chalk-soft">{call.rawText ?? 'No model text returned.'}</pre>
        </details>
      ))}
    </article>
  );
}

function Fact({ label, value }: { label: string; value: string | number }): ReactElement {
  return <div><dt className="text-xs text-chalk-mute">{label}</dt><dd className="mt-0.5 break-words text-chalk-soft">{String(value)}</dd></div>;
}

export function renderNanoBatchPage(): void {
  const root = document.getElementById('root');
  if (root === null) throw new Error('The page is missing its root element');
  document.title = 'Poker Lab · Gemini Nano check';
  createRoot(root).render(<NanoBatchPage />);
}
