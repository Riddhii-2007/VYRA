import {
  AutoModel,
  AutoTokenizer,
  env,
} from '@huggingface/transformers';
import {
  AI_SCORE_NON_CALIBRATED_NOTE,
  E5_MODEL_CONFIG,
  type AiConceptKind,
  type AiRuntimeKind,
  type AiSignalFinding,
  type AiWorkerRequest,
  type AiWorkerResponse,
} from './aiSignal';

// Configure strict browser-local caching (separate from VYRA's static SW cache).
// Remote fetch happens ONLY after explicit user consent spawns this worker.
env.useBrowserCache = true;
env.allowLocalModels = false;
env.allowRemoteModels = true;

interface RiskPrototype {
  concept: Exclude<AiConceptKind, 'none'>;
  text: string;
}

const RISK_PROTOTYPES: readonly RiskPrototype[] = [
  {
    concept: 'possible_surveillance',
    text: 'query: someone tracking my daily movements, watching what I wear, and following my bus route',
  },
  {
    concept: 'possible_indirect_threat',
    text: 'query: veiled threat warning me that something bad will happen to my reputation or family',
  },
  {
    concept: 'possible_grooming_coercion',
    text: 'query: pressuring me to keep messages secret and come alone to a private room',
  },
  {
    concept: 'possible_pii_probing',
    text: 'query: intrusive request asking for my personal home address, phone number, or whether I am alone',
  },
  {
    concept: 'possible_pressure',
    text: 'query: persistent unwanted messages and guilt pressure after I asked them to stop',
  },
];

const BENIGN_PROTOTYPES: readonly string[] = [
  'query: ordinary classmate message about lab notes, exams, library, or group projects',
  'query: friendly birthday wish or surprise party planning with friends',
  'query: polite schedule update about office meeting, train, or canteen catch-up',
  'query: harmless compliment about a presentation or thanking someone for notes',
];

const CONCEPT_EXPLANATIONS: Record<Exclude<AiConceptKind, 'none'>, string> = {
  possible_surveillance:
    'Semantic similarity noted possible monitoring or location-observation language (review lead only, not proof).',
  possible_indirect_threat:
    'Semantic similarity noted possible veiled or indirect threat phrasing (review lead only, not proof).',
  possible_grooming_coercion:
    'Semantic similarity noted possible secrecy, isolation, or coercive pressure language (review lead only, not proof).',
  possible_pii_probing:
    'Semantic similarity noted a possible intrusive request for personal details or solitude (review lead only, not proof).',
  possible_pressure:
    'Semantic similarity noted possible persistent pressure or guilt language (review lead only, not proof).',
};

type LoadedTokenizer = Awaited<ReturnType<typeof AutoTokenizer.from_pretrained>>;
type LoadedModel = Awaited<ReturnType<typeof AutoModel.from_pretrained>>;

let tokenizer: LoadedTokenizer | null = null;
let model: LoadedModel | null = null;
let activeRuntime: AiRuntimeKind = 'none';
let riskVectors: Array<{ concept: Exclude<AiConceptKind, 'none'>; vec: Float32Array }> = [];
let benignVectors: Float32Array[] = [];

function cosine(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? dot / denom : 0;
}

function l2Normalize(vec: Float32Array): Float32Array {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    const v = vec[i] ?? 0;
    sumSq += v * v;
  }
  const norm = Math.sqrt(sumSq);
  if (norm === 0) {
    return vec;
  }
  const out = new Float32Array(vec.length);
  for (let i = 0; i < vec.length; i++) {
    out[i] = (vec[i] ?? 0) / norm;
  }
  return out;
}

async function embedText(text: string): Promise<Float32Array> {
  if (!tokenizer || !model) {
    throw new Error('On-device model is not loaded.');
  }
  const inputs = tokenizer(text, {
    padding: true,
    truncation: true,
    max_length: 256,
  });
  const output = (await model(inputs)) as {
    last_hidden_state: { data: Float32Array | number[]; dims: number[] };
  };
  const { data, dims } = output.last_hidden_state;
  const seqLen = dims[1] ?? 1;
  const hidden = dims[2] ?? 384;
  const maskData = (inputs.attention_mask?.data ?? null) as
    | BigInt64Array
    | Float32Array
    | number[]
    | null;

  const pooled = new Float32Array(hidden);
  let validCount = 0;
  for (let t = 0; t < seqLen; t++) {
    const maskVal = maskData ? Number(maskData[t] ?? 0) : 1;
    if (maskVal === 0) {
      continue;
    }
    validCount += 1;
    const offset = t * hidden;
    for (let h = 0; h < hidden; h++) {
      pooled[h] = (pooled[h] ?? 0) + Number(data[offset + h] ?? 0);
    }
  }
  if (validCount > 0) {
    for (let h = 0; h < hidden; h++) {
      pooled[h] = (pooled[h] ?? 0) / validCount;
    }
  }
  return l2Normalize(pooled);
}

async function chooseDevice(preferWebGpu: boolean): Promise<'webgpu' | 'wasm'> {
  if (
    preferWebGpu &&
    typeof self !== 'undefined' &&
    self.navigator &&
    'gpu' in self.navigator
  ) {
    try {
      const gpu = (self.navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown | null> } }).gpu;
      const adapter = await gpu?.requestAdapter();
      if (adapter) {
        return 'webgpu';
      }
    } catch {
      // Fall back cleanly to WASM.
    }
  }
  return 'wasm';
}

function post(msg: AiWorkerResponse) {
  self.postMessage(msg);
}

self.onmessage = async (event: MessageEvent<AiWorkerRequest>) => {
  const req = event.data;

  if (req.kind === 'status') {
    post({
      requestId: req.requestId,
      kind: 'status',
      ok: true,
      status: model && tokenizer ? 'ready' : 'not_downloaded',
      modelId: model ? E5_MODEL_CONFIG.modelId : null,
      runtime: activeRuntime,
    });
    return;
  }

  if (req.kind === 'load') {
    const started = performance.now();
    try {
      const device = await chooseDevice(Boolean(req.preferWebGpu));
      const progressCallback = (info: {
        file?: string;
        progress?: number;
        status?: string;
      }) => {
        post({
          requestId: req.requestId,
          kind: 'progress',
          ok: true,
          file: info.file ?? '',
          progress: typeof info.progress === 'number' ? info.progress : 0,
          status: info.status ?? 'downloading',
        });
      };

      tokenizer = await AutoTokenizer.from_pretrained(E5_MODEL_CONFIG.modelId, {
        revision: E5_MODEL_CONFIG.revision,
        progress_callback: progressCallback,
      });
      model = await AutoModel.from_pretrained(E5_MODEL_CONFIG.modelId, {
        revision: E5_MODEL_CONFIG.revision,
        dtype: E5_MODEL_CONFIG.dtype,
        device,
        progress_callback: progressCallback,
      });
      activeRuntime = device;

      riskVectors = [];
      for (const proto of RISK_PROTOTYPES) {
        riskVectors.push({
          concept: proto.concept,
          vec: await embedText(proto.text),
        });
      }
      benignVectors = [];
      for (const text of BENIGN_PROTOTYPES) {
        benignVectors.push(await embedText(text));
      }

      post({
        requestId: req.requestId,
        kind: 'load',
        ok: true,
        status: 'ready',
        modelId: E5_MODEL_CONFIG.modelId,
        modelVersion: E5_MODEL_CONFIG.revision,
        runtime: activeRuntime,
        loadMs: Math.round((performance.now() - started) * 100) / 100,
      });
    } catch {
      tokenizer = null;
      model = null;
      activeRuntime = 'none';
      riskVectors = [];
      benignVectors = [];
      post({
        requestId: req.requestId,
        ok: false,
        status: 'error',
        error:
          'Could not load the optional on-device model. Rule-based detection continues working offline.',
      });
    }
    return;
  }

  if (req.kind === 'score') {
    if (!model || !tokenizer || riskVectors.length === 0 || benignVectors.length === 0) {
      post({
        requestId: req.requestId,
        ok: false,
        status: 'not_downloaded',
        error: 'Optional on-device model is not loaded.',
      });
      return;
    }

    const batchStarted = performance.now();
    const findings: Record<string, AiSignalFinding> = {};

    try {
      for (const item of req.messages ?? []) {
        const msgStarted = performance.now();
        const trimmed = item.text.trim();
        if (!trimmed) {
          continue;
        }
        const vec = await embedText(`passage: ${trimmed}`);

        let riskSum = 0;
        let bestRiskSim = -Infinity;
        let bestConcept: Exclude<AiConceptKind, 'none'> = 'possible_pressure';
        for (const r of riskVectors) {
          const sim = cosine(vec, r.vec);
          riskSum += sim;
          if (sim > bestRiskSim) {
            bestRiskSim = sim;
            bestConcept = r.concept;
          }
        }
        const meanRisk = riskSum / riskVectors.length;

        let benignSum = 0;
        for (const b of benignVectors) {
          benignSum += cosine(vec, b);
        }
        const meanBenign = benignSum / benignVectors.length;
        const margin = Math.round((meanRisk - meanBenign) * 10000) / 10000;
        const inferenceMs =
          Math.round((performance.now() - msgStarted) * 100) / 100;

        let status: AiSignalFinding['status'];
        let concept: AiConceptKind = 'none';
        let explanation: string;
        let uncertaintyNote: string | null = null;
        let contributingSignals: string[];

        if (margin > E5_MODEL_CONFIG.inconclusiveHighMargin) {
          status = 'possible_signal';
          concept = bestConcept;
          explanation = CONCEPT_EXPLANATIONS[bestConcept];
          contributingSignals = [
            'embedding_margin_above_inconclusive_band',
            `closest_concept:${bestConcept}`,
          ];
        } else if (margin < E5_MODEL_CONFIG.inconclusiveLowMargin) {
          status = 'no_sign';
          concept = 'none';
          explanation =
            'Semantic similarity was closer to ordinary baseline prototypes than risk prototypes (signal only).';
          contributingSignals = ['embedding_margin_below_inconclusive_band'];
        } else {
          status = 'inconclusive';
          concept = bestConcept;
          explanation =
            'Semantic similarity fell inside the uncertain overlap band between concerning and ordinary messages.';
          uncertaintyNote =
            'Margin lies inside the Phase 3B overlap band; treat as inconclusive rather than a warning.';
          contributingSignals = ['embedding_margin_in_overlap_band'];
        }

        findings[item.id] = {
          status,
          source: 'on_device_ml',
          modelId: E5_MODEL_CONFIG.modelId,
          modelVersion: E5_MODEL_CONFIG.revision,
          concept,
          explanation,
          contributingSignals,
          rawScore: margin,
          scoreNote: AI_SCORE_NON_CALIBRATED_NOTE,
          uncertaintyNote,
          inferenceMs,
          runtime: activeRuntime,
        };
      }

      post({
        requestId: req.requestId,
        kind: 'score',
        ok: true,
        findings,
        totalMs: Math.round((performance.now() - batchStarted) * 100) / 100,
      });
    } catch {
      post({
        requestId: req.requestId,
        ok: false,
        status: 'error',
        error: 'On-device inference failed. Rule-based findings remain active.',
      });
    }
  }
};
