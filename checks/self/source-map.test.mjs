import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {indexSources,findSource} from '../../core/source-map.mjs';

test('只记录快照内的直接引用，排除注释、字符串、未知路径和计算结果',()=>{
  const sources={
    'a/main.js':[
      '/* import "./fake.js"; */',
      '"function fake(){}";',
      'const text=\`import("./fake.js")\`;',
      'import {',
      '  run',
      '} from "../lib.js";',
      'export * from "./extra.mjs";',
      'const later=()=>import(\`./other.js\`);',
      'const maybe=name=>import(\`./${name}.js\`);',
      'import("node:path"); import("../../lib.js"); import("./missing.js");'
    ].join('\r\n'),
    'lib.js':'export function run(){}',
    'a/extra.mjs':'export {run} from "../lib.js"',
    'a/other.js':'','a/fake.js':''
  };
  const {dependencies,symbols}=indexSources(sources);
  assert.deepEqual(dependencies,[
    {from:'a/main.js',to:'lib.js',line:4},
    {from:'a/main.js',to:'a/extra.mjs',line:7},
    {from:'a/main.js',to:'a/other.js',line:8},
    {from:'a/extra.mjs',to:'lib.js',line:1}
  ]);
  assert.deepEqual(symbols.map(s=>s.name),['later','maybe','run']);
});

test('真实对照功能：从调用追到函数定义和直接依赖',()=>{
  const files=['core/studio.mjs','core/experiments.mjs','core/evidence.mjs','core/isolate.mjs','core/sample.mjs'];
  const sources=Object.fromEntries(files.map(file=>[file,readFileSync(new URL('../../'+file,import.meta.url),'utf8')]));
  const {dependencies,symbols}=indexSources(sources);
  assert.deepEqual(dependencies.filter(d=>d.from==='core/experiments.mjs').map(d=>d.to),files.slice(2));
  assert.ok(symbols.some(s=>s.name==='runCopy'&&s.file==='core/experiments.mjs'));
  const [hit]=findSource(sources,'Contrast',{limit:1});
  assert.equal(hit.file,'core/experiments.mjs');
  assert.match(hit.text,/function contrast\(/);
  assert.equal(sources[hit.file].split('\n')[hit.line-1].trim(),hit.text);
});

test('中文文本保留行号与命中片段，语法不完整不妨碍检索',()=>{
  const sources={'a.js':'// 预测 [\n('+ ' '.repeat(400)+'预测 [','b.js':'function 已观察() {}'};
  const [hit]=findSource(sources,'预测 [',{limit:1});
  assert.equal(hit.line,2);
  assert.ok(hit.text.length<250&&hit.text.includes('预测 ['));
  assert.deepEqual(indexSources(sources).symbols,[{name:'已观察',file:'b.js',line:1}]);
  assert.throws(()=>findSource(sources,'  '));
  assert.throws(()=>findSource(sources,'a\nb'));
});
