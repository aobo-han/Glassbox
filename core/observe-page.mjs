import {createRequire} from 'node:module';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {instrument} from '../integrations/instrument.mjs';

const origin='http://127.0.0.1:43192';
const mime={html:'text/html',css:'text/css',js:'application/javascript',mjs:'application/javascript',
  svg:'image/svg+xml',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',woff2:'font/woff2',json:'application/json'};

async function launch(){
  const require=createRequire(import.meta.url);
  const {chromium}=require(existsSync(new URL('./playwright-core/package.json',import.meta.url))?'./playwright-core':'playwright-core');
  const binaries=[...['ProgramFiles','ProgramFiles(x86)','LOCALAPPDATA'].flatMap(key=>process.env[key]?[
    join(process.env[key],'Microsoft/Edge/Application/msedge.exe'),
    join(process.env[key],'Google/Chrome/Application/chrome.exe')]:[]),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/chromium','/usr/bin/google-chrome'];
  const options={headless:true,timeout:10000,args:['--disable-background-networking','--disable-extensions']};
  try{
    if(process.env.BROWSER_EXE)return await chromium.launch({...options,executablePath:process.env.BROWSER_EXE});
    try{return await chromium.launch(options)}
    catch{
      const executablePath=binaries.find(p=>existsSync(p));
      if(executablePath)return await chromium.launch({...options,executablePath});
    }
  }catch{}
  throw Error('无法启动浏览器。请安装 Chromium、Chrome 或 Edge，也可设置 BROWSER_EXE 指向浏览器。');
}

// Plain HTML projects don't need any build tool. Keep the script external and
// at its original URL so module resolution and script loading order are intact.
function plainPages(project,action){
  const baseline=new Map(),observed=new Map();
  const prefix=action.entry.slice(0,-'index.html'.length);
  for(const [file,source] of Object.entries(project.sources)){
    if(!file.startsWith(prefix)||!(/\.(?:html?|m?js|css)$/i.test(file)))continue;
    const path=file.slice(prefix.length);
    baseline.set(path,source);
    let code=source;
    if(/\.m?js$/i.test(file)){
      try{code=instrument(source,file,{observe:true})}catch{ /* skip unsupported scripts */ }
    }else if(/\.html?$/i.test(file)){
      code=source.replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script\s*>)/gi,(all,open,body,end,pos)=>{
        if(!body.trim()||/\bsrc\s*=/i.test(open))return all;
        const offset=source.slice(0,pos+open.length).split('\n').length-1;
        try{return open+instrument(body,file,{offset,observe:true})+end}catch{return all}
      });
    }
    observed.set(path,code);
  }
  return {baseline,observed};
}

export {origin,mime,launch,plainPages};
