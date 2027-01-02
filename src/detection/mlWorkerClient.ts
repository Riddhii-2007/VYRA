import {
  E5_MODEL_CONFIG,
  createUnavailableAiFinding,
  type AiRuntimeKind,
  type AiSignalFinding,
  type AiWorkerRequest,
  type AiWorkerResponse,
  type OnDeviceAiProvider,
  type OnDeviceAiStatus,
} from './aiSignal';

export interface MlLoadProgress {
  file: string;
  progress: number;
  status: string;
}

export interface MlWorkerClientOptions {
  /** Optional worker factory for deterministic unit tests (never auto-creates on startup). */
  workerFactory?: () => Worker;
  scoreTimeoutMs?: number;
  onStatusChange?: (status: OnDeviceAiStatus, runtime: AiRuntimeKind) => void;
}

const DEFAULT_SCORE_TIMEOUT_MS = 30_000;

/**
 * Opt-in Web Worker client for `Xenova/multilingual-e5-small` (INT8 ONNX).
 *
 * PRIVACY & SAFETY GUARANTEES:
 * - Zero auto-download: the worker is NOT created until `load()` is explicitly called.
 * - Supports cancellation mid-download (`cancelLoad()`).
 * - Never sends message text off-device; never logs message text.
 * - Returns `unavailable` cleanly if unsupported, cancelled, failed, or timed out.
 */
export class MlWorkerClient implements OnDeviceAiProvider {
  private worker: Worker | null = null;
  private status: OnDeviceAiStatus = 'not_downloaded';
  private runtime: AiRuntimeKind = 'none';
  private nextId = 1;
  private readonly scoreTimeoutMs: number;
  private readonly workerFactory?: () => Worker;
  private readonly onStatusChange?: (
    status: OnDeviceAiStatus,
    runtime: AiRuntimeKind
  ) => void;
  private pending = new Map<
    number,
    {
      resolve: (res: AiWorkerResponse) => void;
      onProgress?: (p: MlLoadProgress) => void;
      timerId: ReturnType<typeof setTimeout> | null;
    }
  >();

  constructor(options: MlWorkerClientOptions = {}) {
    this.workerFactory = options.workerFactory;
    this.scoreTimeoutMs = options.scoreTimeoutMs ?? DEFAULT_SCORE_TIMEOUT_MS;
    this.onStatusChange = options.onStatusChange;
  }

  getStatus(): OnDeviceAiStatus {
    return this.status;
  }

  getRuntime(): AiRuntimeKind {
    return this.runtime;
  }

  private setStatus(next: OnDeviceAiStatus, runtime: AiRuntimeKind = this.runtime) {
    this.status = next;
    this.runtime = runtime;
    this.onStatusChange?.(next, runtime);
  }

  private ensureWorker(): Worker | null {
    if (this.worker) {
      return this.worker;
    }
    try {
      const created = this.workerFactory
        ? this.workerFactory()
        : typeof Worker !== 'undefined'
          ? new Worker(new URL('./mlInference.worker.ts', import.meta.url), {
              type: 'module',
            })
          : null;
      if (!created) {
        return null;
      }
      created.onmessage = (event: MessageEvent<AiWorkerResponse>) => {
        const data = event.data;
        if (!data || typeof data !== 'object') {
          return;
        }
        const entry = this.pending.get(data.requestId);
        if (!entry) {
          return;
        }
        if (data.ok && data.kind === 'progress') {
          entry.onProgress?.({
            file: data.file,
            progress: data.progress,
            status: data.status,
          });
          return;
        }
        if (entry.timerId !== null) {
          clearTimeout(entry.timerId);
        }
        this.pending.delete(data.requestId);
        entry.resolve(data);
      };
      created.onerror = () => {
        this.failAllPending('On-device ML worker failed unexpectedly.');
        this.terminateWorker();
        this.setStatus('error', 'none');
      };
      this.worker = created;
      return created;
    } catch {
      this.setStatus('unavailable', 'none');
      return null;
    }
  }

  private failAllPending(error: string) {
    for (const [id, entry] of this.pending) {
      if (entry.timerId !== null) {
        clearTimeout(entry.timerId);
      }
      entry.resolve({
        requestId: id,
        ok: false,
        status: 'error',
        error,
      });
    }
    this.pending.clear();
  }

  private terminateWorker() {
    if (this.worker) {
      this.worker.onmessage = null;
      this.worker.onerror = null;
      this.worker.terminate();
      this.worker = null;
    }
  }

  /**
   * Explicitly loads/downloads `Xenova/multilingual-e5-small` (INT8 ONNX) inside
   * the Web Worker. Call ONLY after direct user consent.
   */
  async load(options: {
    preferWebGpu?: boolean;
    onProgress?: (p: MlLoadProgress) => void;
  } = {}): Promise<{ ok: boolean; runtime: AiRuntimeKind; loadMs?: number; error?: string }> {
    const worker = this.ensureWorker();
    if (!worker) {
      this.setStatus('unavailable', 'none');
      return {
        ok: false,
        runtime: 'none',
        error: 'Web Workers are unavailable in this environment.',
      };
    }

    this.setStatus('loading', 'none');
    const requestId = this.nextId++;

    const response = await new Promise<AiWorkerResponse>((resolve) => {
      this.pending.set(requestId, {
        resolve,
        onProgress: options.onProgress,
        timerId: null,
      });
      const req: AiWorkerRequest = {
        requestId,
        kind: 'load',
        preferWebGpu: options.preferWebGpu,
      };
      try {
        worker.postMessage(req);
      } catch {
        this.pending.delete(requestId);
        resolve({
          requestId,
          ok: false,
          status: 'error',
          error: 'Could not start the on-device ML worker.',
        });
      }
    });

    if (response.ok && response.kind === 'load') {
      this.setStatus('ready', response.runtime);
      return {
        ok: true,
        runtime: response.runtime,
        loadMs: response.loadMs,
      };
    }

    if (this.status !== 'not_downloaded') {
      this.setStatus('error', 'none');
    }
    return {
      ok: false,
      runtime: 'none',
      error: !response.ok
        ? response.error
        : 'Unexpected response while loading on-device model.',
    };
  }

  /** Cancels an in-progress download/load immediately by terminating the worker. */
  cancelLoad() {
    this.failAllPending('Model download cancelled by user.');
    this.terminateWorker();
    this.setStatus('not_downloaded', 'none');
  }

  async scoreBatch(
    messages: Array<{ id: string; text: string }>
  ): Promise<Record<string, AiSignalFinding>> {
    const out: Record<string, AiSignalFinding> = {};
    if (messages.length === 0) {
      return out;
    }
    if (this.status !== 'ready' || !this.worker) {
      const unavailable = createUnavailableAiFinding();
      for (const m of messages) {
        out[m.id] = unavailable;
      }
      return out;
    }

    const requestId = this.nextId++;
    const worker = this.worker;

    const response = await new Promise<AiWorkerResponse>((resolve) => {
      const timerId = setTimeout(() => {
        this.pending.delete(requestId);
        this.terminateWorker();
        this.setStatus('error', 'none');
        resolve({
          requestId,
          ok: false,
          status: 'error',
          error: 'On-device inference timed out.',
        });
      }, Math.max(1, this.scoreTimeoutMs));

      this.pending.set(requestId, { resolve, timerId });
      try {
        const req: AiWorkerRequest = {
          requestId,
          kind: 'score',
          messages,
        };
        worker.postMessage(req);
      } catch {
        clearTimeout(timerId);
        this.pending.delete(requestId);
        resolve({
          requestId,
          ok: false,
          status: 'error',
          error: 'Could not send messages to the on-device ML worker.',
        });
      }
    });

    if (response.ok && response.kind === 'score') {
      return response.findings;
    }

    const fallback = createUnavailableAiFinding(
      !response.ok
        ? response.error
        : 'On-device model returned an unexpected response.'
    );
    for (const m of messages) {
      out[m.id] = fallback;
    }
    return out;
  }

  async scoreMessage(
    messageId: string,
    normalizedText: string
  ): Promise<AiSignalFinding> {
    const batch = await this.scoreBatch([{ id: messageId, text: normalizedText }]);
    return batch[messageId] ?? createUnavailableAiFinding();
  }

  dispose() {
    this.failAllPending('On-device ML worker stopped.');
    this.terminateWorker();
    this.setStatus('not_downloaded', 'none');
  }
}

export { E5_MODEL_CONFIG };
