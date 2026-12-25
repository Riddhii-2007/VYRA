import type { Message } from '../types/domain';
import { analyzeMessagesWithRules } from './rules';
import type {
  DetectionBatchResponse,
  DetectionWorkerRequest,
  DetectionWorkerResponse,
} from './types';

interface PendingTask {
  resolve: (value: DetectionBatchResponse) => void;
  reject: (reason?: unknown) => void;
}

export class RuleDetectionClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingTask>();

  private ensureWorker(): Worker | null {
    if (typeof Worker === 'undefined') {
      return null;
    }
    if (!this.worker) {
      this.worker = new Worker(
        new URL('./detection.worker.ts', import.meta.url),
        { type: 'module' }
      );
      this.worker.onmessage = (
        event: MessageEvent<DetectionWorkerResponse>
      ) => {
        const task = this.pending.get(event.data.requestId);
        if (!task) {
          return;
        }
        this.pending.delete(event.data.requestId);
        task.resolve({
          requestId: event.data.requestId,
          results: event.data.results,
          totalMs: event.data.totalMs,
          runtime: 'web_worker',
        });
      };
      this.worker.onerror = (err) => {
        for (const [, task] of this.pending) {
          task.reject(err);
        }
        this.pending.clear();
      };
    }
    return this.worker;
  }

  analyze(messages: Message[]): Promise<DetectionBatchResponse> {
    const requestId = this.nextId++;
    const worker = this.ensureWorker();

    if (!worker) {
      // Used only in non-Worker test environments such as jsdom.
      const started =
        typeof performance !== 'undefined' ? performance.now() : Date.now();
      const results = analyzeMessagesWithRules(messages);
      const totalMs = Math.max(
        0,
        Math.round(
          ((typeof performance !== 'undefined'
            ? performance.now()
            : Date.now()) -
            started) *
            100
        ) / 100
      );
      return Promise.resolve({
        requestId,
        results,
        totalMs,
        runtime: 'fallback',
      });
    }

    return new Promise<DetectionBatchResponse>((resolve, reject) => {
      this.pending.set(requestId, { resolve, reject });
      const payload: DetectionWorkerRequest = { requestId, messages };
      worker.postMessage(payload);
    });
  }

  dispose() {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.pending.clear();
  }
}
