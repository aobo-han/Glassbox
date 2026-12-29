// VS Code Worker Thread wrapping Glassbox V2 core engine (MIT)
// Keeps AST indexing, Git diff watching, CDP attach, and .glassbox/canvas.json I/O
// completely off the VS Code Extension Host main thread.

import { parentPort, workerData } from 'node:worker_threads';
import { createEngine } from '../../core/v2/engine.mjs';

if (workerData?.root) {
  const { root } = workerData;
  const engine = createEngine(root, (event, data) => {
    parentPort.postMessage({ type: 'event', event, data });
  });
  engine.watch();

  const activeControllers = new Map();

  async function handle(method, params = {}, signal) {
    if (method === 'workspace') {
      const { snapshot } = await engine.read();
      return snapshot;
    }
    if (method === 'graph') {
      const { builder } = await engine.read();
      return builder.graph(params.featureId);
    }
    if (method === 'expand') {
      const { builder } = await engine.read();
      return builder.expand(params.nodeId, params.kind);
    }
    if (method === 'canvas.read') {
      const { snapshot: { version } } = await engine.read();
      return engine.canvas.read(version, 'default');
    }
    if (method === 'canvas.write') {
      const { snapshot: { version } } = await engine.read();
      return engine.canvas.write(params.data, version, 'default');
    }
    if (method === 'attach.connect') {
      return engine.connect(params);
    }
    if (method === 'attach.disconnect') {
      return engine.disconnect();
    }
    if (method === 'attach.capture') {
      return engine.capture(signal);
    }
    if (method === 'experiment.run') {
      return engine.experiment(params, signal);
    }
    if (method === 'close') {
      for (const c of activeControllers.values()) c.abort();
      await engine.close();
      return { ok: true };
    }
    throw new Error('未知的画布引擎方法：' + method);
  }

  parentPort.on('message', async ({ seq, method, params }) => {
    const controller = new AbortController();
    activeControllers.set(seq, controller);
    try {
      const value = await handle(method, params, controller.signal);
      parentPort.postMessage({ type: 'res', seq, value });
    } catch (err) {
      parentPort.postMessage({ type: 'res', seq, error: err?.message || String(err) });
    } finally {
      activeControllers.delete(seq);
    }
  });
}
