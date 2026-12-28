import {createRequire} from 'node:module';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {instrument,names} from '../glassbox/instrument.js';

// Only browser-backed experiments depend on a local Playwright installation.
export async function launch(){
  const require=createRequire(import.meta.url);
  let chromium;
  try{({chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core'))}
  catch{throw Error('浏览器实验需要在项目根目录运行 npm ci 安装 playwright-core。其他探索仍可使用。')}
  const shell=join(process.env.LOCALAPPDATA||'','ms-playwright','chromium_headless_shell-1217',
    'chrome-headless-shell-win64','chrome-headless-shell.exe');
  try{return await chromium.launch({headless:true,timeout:10000,
    executablePath:process.env.BROWSER_EXE||(existsSync(shell)?shell:undefined)})}
  catch{throw Error('无法启动隔离的 Chromium。请检查 BROWSER_EXE 或 Playwright 浏览器。')}
}

// A dedicated, offline browser context supplies the origin required by
// IndexedDB and postMessage. No server is needed. Never resolve a request
// against the filesystem or forward an unhandled request to the network.
const origin='http://127.0.0.1:43190';
const types={js:'text/javascript',css:'text/css',svg:'image/svg+xml'};
export async function openWorkbench(context,sources,project,{init,arg,embedded=false}={}){
  // Storage tests never use the scene. For review experiments the real
  // child frame must signal readiness and draw snapshots itself.
  const scene=embedded?sources['index.html'].replace('</head>',
    '<link rel="stylesheet" href="/studio/embed.css"></head>'):
    '<script>parent.postMessage({type:"manyu-ready"},location.origin)</script>';
  await context.setOffline(true);
  const page=await context.newPage();
  if(init)await page.addInitScript(init,arg);
  await page.route('**/*',route=>{
    const request=route.request(),url=new URL(request.url()),file=url.pathname.slice(1);
    if(url.origin!==origin||request.method()!=='GET'||url.search)return route.abort();
    if(!file)return route.fulfill({contentType:'text/html',body:sources['studio/index.html']});
    if(file==='api/studio/login')return route.fulfill({json:project});
    if(file==='api/live/projects'||file==='api/studio/examples')return route.fulfill({json:[]});
    if(file==='embedded')return route.fulfill({contentType:'text/html',body:scene});
    if(embedded&&file==='glassbox/sources')return route.fulfill({json:project.sources});
    const ext=file.split('.').at(-1);
    if(!Object.hasOwn(sources,file)||!Object.hasOwn(types,ext))return route.abort();
    const shared=file.startsWith('studio/')||file==='glassbox/icons.js'||file==='glassbox/mark.svg';
    const login=embedded&&(file==='main.js'||file.startsWith('web/')||file.startsWith('glassbox/'));
    if(!shared&&!login)return route.abort();
    const body=names.includes(file)?instrument(file,sources[file]):sources[file];
    return route.fulfill({contentType:types[ext],body});
  });
  await page.goto(origin+'/');
  await page.waitForFunction(id=>document.querySelector('#runs')?.value===id&&
    !!document.querySelector('#path [aria-pressed=true]'),project.sample.id);
  if(embedded)await page.frameLocator('#projectArea iframe').locator('#resumeLive').waitFor({state:'attached'});
  return page;
}
