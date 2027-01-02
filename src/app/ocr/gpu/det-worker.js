/* PaddleOCR text detection on the phone's graphics chip (WebGPU), in its own worker.
   Loaded only on phones with WebGPU, and only kept when it's faster there than the regular engine (ppocr.js decides).
   Messages: {init, model, base} -> {ok} | {err};  {run, id, x, w, h} -> {id, prob} | {id, err}. */
let O = null, det = null;   // (not "ort": the engine script declares that name itself)
self.onmessage = async e => {
  const m = e.data;
  try {
    if (m.init) {
      importScripts(m.base + 'ort.webgpu.min.js');
      O = self.ort;
      O.env.wasm.wasmPaths = m.base;
      O.env.wasm.numThreads = 1;
      det = await O.InferenceSession.create(m.model, { executionProviders: ['webgpu'], graphOptimizationLevel: 'all' });
      self.postMessage({ ok: true });
    } else if (m.run) {
      const out = await det.run({ [det.inputNames[0]]: new O.Tensor('float32', m.x, [1, 3, m.h, m.w]) });
      const t = out[det.outputNames[0]];
      const prob = t.data instanceof Float32Array ? t.data : new Float32Array(await t.getData());
      self.postMessage({ id: m.id, prob }, [prob.buffer]);
    }
  } catch (err) { self.postMessage({ id: m.id, err: String(err && err.message || err) }); }
};
