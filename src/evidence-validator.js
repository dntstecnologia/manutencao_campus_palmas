import { Worker } from 'node:worker_threads';

const VALIDATION_TIMEOUT_MS = 2_000;
const MAX_ACTIVE_VALIDATIONS = 2;
const MAX_QUEUED_VALIDATIONS = 8;
let activeValidations = 0;
const validationQueue = [];

function validateInWorker(contentType, data) {
  return new Promise((resolve) => {
    let settled = false;
    let worker;
    let timer;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result === true);
      if (worker) void worker.terminate();
    };
    try {
      worker = new Worker(new URL('./evidence-validator-worker.js', import.meta.url), {
        workerData: { contentType, data },
        resourceLimits: {
          maxOldGenerationSizeMb: 96,
          maxYoungGenerationSizeMb: 16,
          stackSizeMb: 2,
        },
      });
    } catch {
      finish(false);
      return;
    }
    timer = setTimeout(() => finish(false), VALIDATION_TIMEOUT_MS);
    timer.unref();
    worker.once('message', finish);
    worker.once('error', () => finish(false));
    worker.once('exit', (code) => {
      if (code !== 0) finish(false);
    });
  });
}

export function hasValidEvidenceStructure(contentType, data) {
  if (activeValidations >= MAX_ACTIVE_VALIDATIONS && validationQueue.length >= MAX_QUEUED_VALIDATIONS) return Promise.resolve(false);
  return new Promise((resolve) => {
    const run = () => {
      activeValidations += 1;
      validateInWorker(contentType, data).then(resolve).finally(() => {
        activeValidations -= 1;
        validationQueue.shift()?.();
      });
    };
    if (activeValidations < MAX_ACTIVE_VALIDATIONS) run();
    else validationQueue.push(run);
  });
}
