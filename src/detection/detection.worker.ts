import { analyzeMessagesWithRules } from './rules';
import type {
  DetectionWorkerRequest,
  DetectionWorkerResponse,
} from './types';

self.onmessage = (event: MessageEvent<DetectionWorkerRequest>) => {
  const { requestId, messages } = event.data;
  const started = performance.now();
  const results = analyzeMessagesWithRules(messages);
  const totalMs = Math.max(0, Math.round((performance.now() - started) * 100) / 100);

  const response: DetectionWorkerResponse = {
    requestId,
    results,
    totalMs,
  };
  self.postMessage(response);
};
