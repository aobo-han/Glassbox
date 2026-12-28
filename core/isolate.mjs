import { Worker } from 'node:worker_threads';

// Only the two categorical switches cross into the worker. No live form, URL,
// cookie, database handle, model-generated source, or arbitrary field values.
export async function simulate(scenario) {
  const { account, passcode } = scenario ?? {};
  if (!['known', 'other', 'empty'].includes(account) ||
      !['matching', 'different', 'empty'].includes(passcode)) {
    throw new TypeError('未知演示条件，仅支持内置的模拟输入。');
  }
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./worker.mjs', import.meta.url), {
      workerData: { account, passcode }, env: {}, execArgv: []
    });
    let events;
    const timer = setTimeout(() => {
      reject(new Error('隔离重放超时。'));
      void worker.terminate();
    }, 10000);
    worker.once('message', message => { events = message; });
    worker.once('error', () => reject(new Error('隔离重放失败，未取得可用记录。')));
    worker.once('exit', code => {
      clearTimeout(timer);
      if (code !== 0 || !Array.isArray(events)) reject(new Error('隔离重放未完成。'));
      else resolve(events);
    });
  });
}
