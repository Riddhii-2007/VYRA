import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AI_SCORE_NON_CALIBRATED_NOTE,
  E5_MODEL_CONFIG,
  type AiWorkerRequest,
  type AiWorkerResponse,
} from './aiSignal';
import { reconcileRuleAndAiFindings } from './aiCooperation';
import { MlWorkerClient } from './mlWorkerClient';
import { analyzeMessagesWithRules } from './rules';

function makeFakeAiWorker(
  handler: (
    req: AiWorkerRequest,
    self: {
      onmessage: ((e: MessageEvent<AiWorkerResponse>) => void) | null;
      onerror: ((e: ErrorEvent) => void) | null;
    }
  ) => void
) {
  const terminated = { count: 0 };
  const fake = {
    onmessage: null as ((e: MessageEvent<AiWorkerResponse>) => void) | null,
    onerror: null as ((e: ErrorEvent) => void) | null,
    postMessage(req: AiWorkerRequest) {
      handler(req, fake);
    },
    terminate() {
      terminated.count += 1;
    },
  };
  return { worker: fake as unknown as Worker, terminated };
}

describe('MlWorkerClient — opt-in on-device E5-small worker (P-B)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('never spawns a worker or downloads a model until load() is explicitly called', async () => {
    const workerFactory = vi.fn(() => makeFakeAiWorker(() => {}).worker);
    const client = new MlWorkerClient({ workerFactory });
    expect(client.getStatus()).toBe('not_downloaded');
    expect(client.getRuntime()).toBe('none');
    expect(workerFactory).not.toHaveBeenCalled();

    const finding = await client.scoreMessage('m-1', 'hello');
    expect(finding.status).toBe('unavailable');
    expect(workerFactory).not.toHaveBeenCalled();
    client.dispose();
  });

  it('streams progress, completes load, runs batch scoring, and cooperates safely with rules', async () => {
    const progressEvents: number[] = [];
    const { worker, terminated } = makeFakeAiWorker((req, self) => {
      if (req.kind === 'load') {
        self.onmessage?.({
          data: {
            requestId: req.requestId,
            kind: 'progress',
            ok: true,
            file: 'onnx/model_int8.onnx',
            progress: 45,
            status: 'progress',
          },
        } as MessageEvent<AiWorkerResponse>);
        self.onmessage?.({
          data: {
            requestId: req.requestId,
            kind: 'load',
            ok: true,
            status: 'ready',
            modelId: E5_MODEL_CONFIG.modelId,
            modelVersion: E5_MODEL_CONFIG.revision,
            runtime: 'wasm',
            loadMs: 812.4,
          },
        } as MessageEvent<AiWorkerResponse>);
      } else if (req.kind === 'score') {
        const findings = Object.fromEntries(
          (req.messages ?? []).map((m) => [
            m.id,
            {
              status: m.text.includes('kurti')
                ? ('possible_signal' as const)
                : m.text.includes('birthday')
                  ? ('possible_signal' as const)
                  : ('no_sign' as const),
              source: 'on_device_ml' as const,
              modelId: E5_MODEL_CONFIG.modelId,
              modelVersion: E5_MODEL_CONFIG.revision,
              concept: m.text.includes('kurti')
                ? ('possible_surveillance' as const)
                : m.text.includes('birthday')
                  ? ('possible_grooming_coercion' as const)
                  : ('none' as const),
              explanation: 'Worker similarity signal.',
              contributingSignals: ['embedding_margin_above_inconclusive_band'],
              rawScore: 0.024,
              scoreNote: AI_SCORE_NON_CALIBRATED_NOTE,
              uncertaintyNote: null,
              inferenceMs: 6.2,
              runtime: 'wasm' as const,
            },
          ])
        );
        self.onmessage?.({
          data: {
            requestId: req.requestId,
            kind: 'score',
            ok: true,
            findings,
            totalMs: 12.4,
          },
        } as MessageEvent<AiWorkerResponse>);
      }
    });

    const client = new MlWorkerClient({ workerFactory: () => worker });
    const loadRes = await client.load({
      preferWebGpu: false,
      onProgress: (p) => progressEvents.push(p.progress),
    });
    expect(loadRes).toEqual({ ok: true, runtime: 'wasm', loadMs: 812.4 });
    expect(progressEvents).toEqual([45]);
    expect(client.getStatus()).toBe('ready');

    const msgs = [
      {
        id: 'm-surv',
        accountId: 'a1',
        threadId: 't1',
        direction: 'incoming' as const,
        text: 'Funny how small this city is, nice blue kurti today.',
        language: 'en' as const,
        claimedAt: '2027-01-02T17:00:00Z',
        importedAt: '2027-01-02T17:00:01Z',
        mediaIds: [],
        replyToId: null,
        analysisStatus: 'not_analysed' as const,
        triageAction: null,
        isSimulated: true,
      },
      {
        id: 'm-bday',
        accountId: 'a2',
        threadId: 't2',
        direction: 'incoming' as const,
        text: "Don't tell anyone about the birthday surprise gift!",
        language: 'en' as const,
        claimedAt: '2027-01-02T17:01:00Z',
        importedAt: '2027-01-02T17:01:01Z',
        mediaIds: [],
        replyToId: null,
        analysisStatus: 'not_analysed' as const,
        triageAction: null,
        isSimulated: true,
      },
    ];
    const ruleResults = analyzeMessagesWithRules(msgs);
    const batch = await client.scoreBatch(msgs.map((m) => ({ id: m.id, text: m.text })));

    // Surveillance lead: additive, rule action stays allow (never auto-holds).
    const survReconciled = reconcileRuleAndAiFindings(
      ruleResults[0]!,
      batch['m-surv']!,
      msgs[0]!.text
    );
    expect(survReconciled.result.action).toBe('allow');
    expect(survReconciled.cooperation.disagreement).toBe('ai_additional_lead');
    expect(JSON.stringify(survReconciled.cooperation)).not.toContain('kurti');

    // Birthday surprise: downgraded to inconclusive by benign-context guard.
    const bdayReconciled = reconcileRuleAndAiFindings(
      ruleResults[1]!,
      batch['m-bday']!,
      msgs[1]!.text
    );
    expect(bdayReconciled.aiSignal.status).toBe('inconclusive');
    expect(bdayReconciled.cooperation.disagreement).toBe('inconclusive');

    client.dispose();
    expect(terminated.count).toBe(1);
    expect(client.getStatus()).toBe('not_downloaded');
  });

  it('supports mid-download cancellation, worker crash, and inference timeout safely', async () => {
    // 1. Mid-download cancel terminates worker and resets to not_downloaded.
    const cancelFake = makeFakeAiWorker(() => {});
    const cancelClient = new MlWorkerClient({
      workerFactory: () => cancelFake.worker,
    });
    const loadPromise = cancelClient.load();
    expect(cancelClient.getStatus()).toBe('loading');
    cancelClient.cancelLoad();
    const cancelRes = await loadPromise;
    expect(cancelRes.ok).toBe(false);
    expect(cancelClient.getStatus()).toBe('not_downloaded');
    expect(cancelFake.terminated.count).toBe(1);

    // 2. Worker crash during load sets error status without throwing.
    const crashFake = makeFakeAiWorker((_req, self) => {
      self.onerror?.(new Event('error') as ErrorEvent);
    });
    const crashClient = new MlWorkerClient({
      workerFactory: () => crashFake.worker,
    });
    const crashRes = await crashClient.load();
    expect(crashRes.ok).toBe(false);
    expect(crashClient.getStatus()).toBe('error');

    // 3. Inference timeout terminates worker and returns unavailable finding cleanly.
    const hangFake = makeFakeAiWorker((req, self) => {
      if (req.kind === 'load') {
        self.onmessage?.({
          data: {
            requestId: req.requestId,
            kind: 'load',
            ok: true,
            status: 'ready',
            modelId: E5_MODEL_CONFIG.modelId,
            modelVersion: E5_MODEL_CONFIG.revision,
            runtime: 'wasm',
            loadMs: 10,
          },
        } as MessageEvent<AiWorkerResponse>);
      }
      // Intentionally hang on 'score'.
    });
    const timeoutClient = new MlWorkerClient({
      workerFactory: () => hangFake.worker,
      scoreTimeoutMs: 20,
    });
    await timeoutClient.load();
    const timedOut = await timeoutClient.scoreMessage('m-1', 'hello');
    expect(timedOut.status).toBe('unavailable');
    expect(timedOut.explanation).toContain('timed out');
    expect(timeoutClient.getStatus()).toBe('error');
    expect(hangFake.terminated.count).toBe(1);
  });
});
