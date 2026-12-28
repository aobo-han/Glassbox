// SQL provisions Windows binaries. Keep those files out of the portable suite
// entirely: importing cycles/sql.test.mjs already requires its Windows lockfile.
import {appendFileSync,globSync} from 'node:fs';
import {run} from 'node:test';
import {spec} from 'node:test/reporters';
import {pipeline} from 'node:stream/promises';

const suite=process.argv[2];
if(!['core','sql'].includes(suite))throw Error('Usage: node checks/ci/regression.mjs core|sql');
const sql=new Set([
  'checks/cycles/sql.test.mjs',
  'checks/features/observe-mysql.test.mjs',
  'checks/features/observe-mysql-check.test.mjs',
  'checks/features/observe-node-hook.test.mjs',
  'checks/features/observe-spring-agent.test.mjs'
]);
const files=globSync(['checks/*/*.test.mjs','integrations/sql/metadata.test.mjs'])
  .map(file=>file.replaceAll('\\','/')).sort();
for(const file of sql)if(!files.includes(file))throw Error('Missing SQL test: '+file);

const tests=run({
  files:files.filter(file=>sql.has(file)===(suite==='sql')),
  concurrency:suite==='sql'?1:3
});
let summary;
tests.on('test:summary',event=>{if(!event.file)summary=event});
await pipeline(tests,spec(),process.stdout,{end:false});
if(!summary?.counts.tests)throw Error('No tests ran');
const {tests:total,passed,skipped,todo}=summary.counts;
if(process.env.GITHUB_STEP_SUMMARY){
  appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    `### ${suite}\n\n${passed}/${total} passed · ${skipped} skipped · ${todo} pending\n\n`);
}
if(!summary.success||passed!==total){
  console.error('All tests in the selected CI suite must pass; skips and pending tests are not allowed.');
  process.exitCode=1;
}
