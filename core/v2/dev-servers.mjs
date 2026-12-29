import http from 'node:http';

const COMMON_PORTS=[5173,3000,5174,3001,4173,4200,8000,8080,8081,4321,43191];

function guessFramework(port,headers,body){
  const powered=String(headers['x-powered-by']||'');
  const server=String(headers['server']||'');
  if(body.includes('/@vite/client')||port===5173||port===5174)return 'Vite';
  if(body.includes('__NEXT_DATA__')||powered.includes('Next.js'))return 'Next.js';
  if(body.includes('__NUXT__'))return 'Nuxt';
  if(body.includes('ng-version'))return 'Angular';
  if(server.toLowerCase().includes('uvicorn')||server.toLowerCase().includes('starlette'))return 'FastAPI';
  if(server.toLowerCase().includes('werkzeug'))return 'Flask';
  if(powered.includes('Express'))return 'Express';
  return '';
}

function extractTitle(html){
  const m=html.match(/<title[^>]*>([^<]{1,80})<\/title>/i);
  return m?m[1].replace(/\s+/g,' ').trim():'';
}

function probePort(port,timeoutMs=240){
  return new Promise(resolve=>{
    let settled=false;
    const done=val=>{if(!settled){settled=true;resolve(val)}};
    const req=http.get({host:'127.0.0.1',port,path:'/',timeout:timeoutMs,headers:{accept:'text/html,*/*;q=0.1'}},res=>{
      const chunks=[];
      let bytes=0;
      res.on('data',chunk=>{
        if(bytes<4096){
          chunks.push(chunk);
          bytes+=chunk.length;
        }
      });
      res.on('end',()=>{
        const body=Buffer.concat(chunks).toString('utf8');
        // Skip Glassbox's own Hub or non-web JSON-only listeners unless clearly a dev server
        if(body.includes('glassbox-v2')||body.includes('Glassbox · 无界画布'))return done(null);
        const title=extractTitle(body);
        const fw=guessFramework(port,res.headers,body);
        const label=[title||fw||'本机服务',`:${port}`].join(' ');
        done({
          url:`http://127.0.0.1:${port}`,
          port,
          title:title||undefined,
          framework:fw||undefined,
          label
        });
      });
      res.on('error',()=>done(null));
    });
    req.on('timeout',()=>{req.destroy();done(null)});
    req.on('error',()=>done(null));
  });
}

export async function detectLocalDevServers({excludePorts=[],ports=COMMON_PORTS,timeoutMs=260}={}){
  const skip=new Set(excludePorts.filter(Number.isInteger));
  const candidates=ports.filter(p=>Number.isInteger(p)&&!skip.has(p));
  const results=await Promise.all(candidates.map(p=>probePort(p,timeoutMs)));
  return results.filter(Boolean);
}
