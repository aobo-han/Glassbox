// VS Code Worker Thread wrapping Glassbox V2 Shared Local Hub (MIT)
// Connects to an existing project Hub if one is already running (CLI / Agent),
// or hosts and advertises a shared Hub on 127.0.0.1 so VS Code, browser Canvas,
// Agent (MCP), and CLI all share one live workspace, runtime traces, and focus.

import { parentPort, workerData } from 'node:worker_threads';
import { createDaemon } from '../../core/v2/daemon.mjs';
import { createHubClient, discoverHub } from '../../core/v2/hub.mjs';
import { detectLocalDevServers } from '../../core/v2/dev-servers.mjs';

if (workerData?.root) {
  const { root, bundledCanvasHtml } = workerData;
  const activeControllers = new Map();
  let mode = 'init';
  let localDaemon = null;
  let remoteClient = null;
  let hubOrigin = null;
  let readyPromise = null;
  let closing = false;

  const forwardEvent = (event, data) => {
    parentPort.postMessage({ type: 'event', event, data });
  };

  async function startLocalHost() {
    if (localDaemon) return;
    const daemon = createDaemon(root, {
      hostSurface: 'vscode',
      bundledCanvasHtml,
      onEvent: forwardEvent,
      onOpenEditor: location => {
        forwardEvent('editor.open', location);
        return true;
      },
    });
    daemon.engine.watch();
    hubOrigin = await daemon.listen(0, { advertise: true });
    localDaemon = daemon;
    mode = 'host';
    forwardEvent('hub.ready', { origin: hubOrigin, mode, root: daemon.engine.root, surfaces: daemon.surfaces() });
  }

  async function connectOrHost() {
    if (closing) return;
    const existing = await discoverHub(root);
    if (existing && existing.pid !== process.pid) {
      mode = 'remote';
      hubOrigin = existing.origin;
      remoteClient = createHubClient(existing.origin, {
        clientKind: 'vscode',
        onEvent: forwardEvent,
        onDisconnect: () => {
          if (closing) return;
          remoteClient?.close();
          remoteClient = null;
          readyPromise = startLocalHost().catch(() => {});
        },
      });
      remoteClient.startEvents();
      forwardEvent('hub.ready', { origin: hubOrigin, mode, root: existing.root, surfaces: existing.surfaces });
      return;
    }
    await startLocalHost();
  }

  function ensureReady() {
    readyPromise ??= connectOrHost().catch(err => {
      readyPromise = null;
      throw err;
    });
    return readyPromise;
  }

  // Boot proactively so MCP / CLI immediately discover VS Code's Hub
  void ensureReady().catch(() => {});

  async function handle(method, params = {}, signal) {
    if (method === 'close') {
      closing = true;
      for (const c of activeControllers.values()) c.abort();
      remoteClient?.close();
      remoteClient = null;
      await localDaemon?.close();
      localDaemon = null;
      return { ok: true };
    }

    await ensureReady();

    if (method === 'hub.info') {
      if (remoteClient) {
        const h = await remoteClient.health().catch(() => ({ surfaces: { vscode: 1, canvas: 0, mcp: 0, cli: 0 } }));
        return { origin: hubOrigin, mode, root, surfaces: h.surfaces };
      }
      return { origin: hubOrigin, mode, root: localDaemon?.engine.root || root, surfaces: localDaemon?.surfaces() };
    }

    if (remoteClient) {
      try {
        if (method === 'workspace') return await remoteClient.workspace();
        if (method === 'workspace.cached') return await remoteClient.workspace();
        if (method === 'devServers') return await remoteClient.devServers();
        if (method === 'graph') return await remoteClient.graph(params.featureId);
        if (method === 'expand') return await remoteClient.expand(params.nodeId, params.kind);
        if (method === 'locate') return (await remoteClient.locate(params.file, params.line)).match;
        if (method === 'canvas.read') return await remoteClient.readCanvas('default');
        if (method === 'canvas.write') return await remoteClient.writeCanvas(params.data, 'default');
        if (method === 'focus.get') return (await remoteClient.getFocus()).focus;
        if (method === 'focus.set') return (await remoteClient.setFocus(params)).focus;
        if (method === 'attach.connect') return await remoteClient.connect(params);
        if (method === 'attach.disconnect') return await remoteClient.disconnect();
        if (method === 'attach.capture') return await remoteClient.capture(signal);
        if (method === 'experiment.run') return await remoteClient.experiment(params, signal);
      } catch (err) {
        if (err?.status && err.status < 500) throw err;
        // Remote Hub disappeared mid-call: promote seamlessly to local Hub
        remoteClient.close();
        remoteClient = null;
        await startLocalHost();
      }
    }

    const engine = localDaemon.engine;
    if (method === 'workspace.cached') {
      const cached = engine.cachedSnapshot();
      if (cached) {
        // Reconcile fresh index in background without blocking frame 1
        void engine.read().then(({ snapshot }) => {
          if (snapshot.version !== cached.version) {
            forwardEvent('diff.updated', {
              dirtyFiles: snapshot.dirtyFiles,
              affectedFeatureIds: snapshot.features.filter(f => Boolean(f.diff)).map(f => f.id),
              timestamp: Date.now(),
            });
          }
        }).catch(() => {});
        return { ...cached, focus: engine.getFocus(), surfaces: localDaemon.surfaces() };
      }
      const { snapshot } = await engine.read();
      return { ...snapshot, focus: engine.getFocus(), surfaces: localDaemon.surfaces() };
    }
    if (method === 'devServers') {
      const port = hubOrigin ? Number(new URL(hubOrigin).port) : 0;
      const servers = await detectLocalDevServers({ excludePorts: port ? [port] : [] });
      return { servers };
    }
    if (method === 'workspace') {
      const { snapshot } = await engine.read();
      return { ...snapshot, focus: engine.getFocus(), surfaces: localDaemon.surfaces() };
    }
    if (method === 'graph') {
      const { builder } = await engine.read();
      return builder.graph(params.featureId);
    }
    if (method === 'expand') {
      const { builder } = await engine.read();
      return builder.expand(params.nodeId, params.kind);
    }
    if (method === 'locate') {
      return engine.locate(params.file, params.line);
    }
    if (method === 'canvas.read') {
      const { snapshot: { version } } = await engine.read();
      return engine.canvas.read(version, 'default');
    }
    if (method === 'canvas.write') {
      const { snapshot: { version } } = await engine.read();
      return engine.canvas.write(params.data, version, 'default');
    }
    if (method === 'focus.get') {
      return engine.getFocus();
    }
    if (method === 'focus.set') {
      return engine.setFocus(params);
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
