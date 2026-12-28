import assert from 'node:assert/strict';
import {existsSync,mkdirSync,mkdtempDisposableSync,writeFileSync} from 'node:fs';
import {join,relative,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {runInNewContext} from 'node:vm';
import test from 'node:test';
import {buildPages} from '../../core/observe-build.mjs';
import {readWorkspace} from '../../core/workspace.mjs';

const root=fileURLToPath(new URL('../../integrations/',import.meta.url));
const runtime=join(root,'react/runtime');

test('构建拦截超出工程的源码及不在快照中的配置文件',async()=>{
  using tmp=mkdtempDisposableSync(join(root,'.glassbox-bounds-'));
  const prefix=relative(root,tmp.path)+'/';
  const attempt=async request=>{
    const html='<script type="module" src="/main.ts"></script>';
    const code="import '"+request+"';";
    writeFileSync(join(tmp.path,'index.html'),html);
    writeFileSync(join(tmp.path,'main.ts'),code);
    const sources={[prefix+'index.html']:html,[prefix+'main.ts']:code};
    return buildPages(root,{sources},prefix+'index.html');
  };
  await assert.rejects(attempt('../../studio/digest.js'),/构建引用了工程外的文件/);
  writeFileSync(join(tmp.path,'.env'),'PRIVATE=local');
  await assert.rejects(attempt('./.env'),/文件不在源码快照中/);
});

test('无 Vite 的 React 入口：按快照构建两份，不运行配置或读取 .env，只有观察版标出点击位置',async t=>{
  if(!existsSync(join(runtime,'node_modules/react/package.json'))){
    return t.skip('未安装 integrations/react/runtime 的可选 React 依赖');
  }
  // Use the already installed React and esbuild, not a network installation
  // or a link from the fixture to a dependency outside the selected root.
  using tmp=mkdtempDisposableSync(join(runtime,'.glassbox-build-'));
  const save=(file,text)=>writeFileSync(join(tmp.path,file),text);
  save('index.html','<div id="app"></div><script type="module" src="/main.tsx"></script>');
  save('main.tsx',[
    "import {next} from './next';",
    'globalThis.button=<button onClick={()=>next(4)}>增加</button>;',
    'globalThis.value=import.meta.env.VITE_PRIVATE;'
  ].join('\n'));
  save('next.ts','export function next(n:number){return n+1}');
  save('vite.config.ts',"throw Error('不应加载工程配置')");
  save('.env','VITE_PRIVATE=hidden');
  mkdirSync(join(tmp.path,'public'));
  save('public/dot.svg','<svg/>');
  save('public/notes.txt','private');
  const prefix=relative(root,tmp.path).split(sep).join('/')+'/';
  const sources=Object.fromEntries(Object.entries(readWorkspace(tmp.path).sources).map(([file,source])=>[prefix+file,source]));
  save('next.ts','export function next(n:number){return n-1}');
  const {baseline,observed}=await buildPages(root,{sources},prefix+'index.html');
  for(const pages of [baseline,observed]){
    const events=[];
    const page={__gbEvent(file,line,kind,label,value){events.push({file,line,kind,label});return value}};
    runInNewContext(pages.get('app.js').toString(),page,{timeout:1000});
    assert.equal(page.value,undefined);
    assert.equal(page.button.props.onClick(),5);
    assert.equal(pages.get('dot.svg').toString(),'<svg/>');
    assert.equal(pages.has('notes.txt'),false);
    if(pages===baseline){
      assert.equal(events.length,0);
      assert.equal(page.button.props['data-glassbox-site'],undefined);
    }else{
      assert.equal(decodeURIComponent(page.button.props['data-glassbox-site']),prefix+'main.tsx:2:26');
      assert.ok(events.some(s=>s.file===prefix+'next.ts'&&s.line===1&&s.label==='next'));
    }
  }
  assert.equal(existsSync(join(tmp.path,'glassbox-output')),false);
  assert.equal(existsSync(join(tmp.path,'dist')),false);
});
