import {SourceMap} from 'node:module';

const maxMap=4*1024*1024;
const normalize=text=>text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');

// Use only indexed paths. A source map is data from the page, never an
// instruction to open a local file or to follow arbitrary URLs.
async function loadMap(script,signal){
  const value=script.sourceMapURL;
  let json,base=script.url;
  if(value.startsWith('data:application/json')){
    if(value.length>2*maxMap)return;
    const comma=value.indexOf(','),body=value.slice(comma+1);
    json=value.slice(0,comma).endsWith(';base64')?Buffer.from(body,'base64').toString():decodeURIComponent(body);
  }else{
    const url=new URL(value,base);
    if(url.origin!==new URL(base).origin||url.username||url.password||!url.pathname.endsWith('.map'))return;
    const response=await fetch(url,{redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(2000)])});
    if(!response.ok)return;
    const chunks=[];
    let length=0;
    for await(const chunk of response.body){
      length+=chunk.length;
      if(length>maxMap)return;
      chunks.push(chunk);
    }
    base=url.href;
    json=Buffer.concat(chunks).toString();
  }
  if(json.length>maxMap)return;
  const payload=JSON.parse(json);
  return {payload,base,map:new SourceMap(payload)};
}

export function sourceLocator(cdp,origin,sources,signal){
  const scripts=new Map(),maps=new Map(),files=Object.keys(sources);
  function parsed({scriptId,url,sourceMapURL,startLine,startColumn}){
    if(url?.startsWith(origin+'/'))scripts.set(scriptId,{url,sourceMapURL,startLine,startColumn});
  }
  cdp.on('Debugger.scriptParsed',parsed);
  function match(url,content){
    const path=decodeURIComponent(url.pathname).replaceAll('\\','/').replace(/\/$/,'/index.html');
    const names=files.filter(file=>path.endsWith('/'+file)&&
      (typeof content!=='string'||normalize(content)===sources[file]));
    if(names.length===1)return names[0];
    if(names.includes(path.slice(1)))return path.slice(1);
  }
  async function locate({scriptId,lineNumber,columnNumber}){
    const script=scripts.get(scriptId);
    if(!script)return;
    let file,line=lineNumber+1,column=columnNumber;
    if(script.sourceMapURL){
      if(!maps.has(scriptId))maps.set(scriptId,loadMap(script,signal).catch(()=>null));
      const data=await maps.get(scriptId);
      if(!data)return;
      const row=lineNumber-script.startLine,col=columnNumber-(row===0?script.startColumn:0);
      const entry=data.map.findEntry(row,col);
      if(!entry?.originalSource||entry.generatedLine!==row)return;
      const {sources,sourcesContent,sourceRoot}=data.payload;
      const index=sources.indexOf(entry.originalSource);
      const base=sourceRoot?new URL(sourceRoot.replace(/\/?$/,'/'),data.base):data.base;
      file=match(new URL(entry.originalSource,base),sourcesContent?.[index]);
      line=entry.originalLine+1;
      column=entry.originalColumn;
    }else{
      file=match(new URL(script.url));
      if(!file)return;
      const {scriptSource}=await cdp.send('Debugger.getScriptSource',{scriptId});
      const content=normalize(scriptSource);
      if(sources[file]!==content&&!(/\.html?$/i.test(file)&&sources[file].includes(content)))return;
    }
    if(file&&line>0&&line<=sources[file].split('\n').length)return {file,line,column};
  }
  return {
    close:()=>cdp.off('Debugger.scriptParsed',parsed),
    async first(frames){
      for(const frame of frames.slice(0,16)){
        const location=await locate(frame).catch(()=>undefined);
        if(location)return location;
      }
    }
  };
}
