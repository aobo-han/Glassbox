import {createRequire} from 'node:module';
import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';

// Only read the document inside this checkout. Local JSON pointers never
// cause a network request; endpoint origins are discarded.
export function catalog(sources,root){
  for(const folder of ['src/main/resources','','docs','api']){
    for(const name of ['openapi.yml','openapi.yaml','openapi.json','swagger.json']){
      const file=join(root,folder,name);
      if(!existsSync(file))continue;
      const raw=readFileSync(file,'utf8');
      if(raw.length>2000000)continue;
      const doc=createRequire(import.meta.url)('yaml').parse(raw,{maxAliasCount:40});
      if(doc?.paths)return routesOf(doc);
    }
  }
  const found=[];
  for(const [file,body] of Object.entries(sources)){
    if(file.endsWith('.java')){
      const prefix=body.match(/@RequestMapping\s*\(\s*(?:value\s*=\s*)?"([^"]*)"/)?.[1]||'';
      for(const m of body.matchAll(/@(Get|Post|Put|Delete|Patch)Mapping(?:\(\s*(?:(?:value|path)\s*=\s*)?"([^"]*)")?/g)){
        found.push({method:m[1].toUpperCase(),path:'/'+(prefix+'/'+(m[2]||'')).replace(/\/+/g,'/').replace(/^\/|\/$/g,''),label:file.split('/').at(-1)});
      }
    }else for(const m of body.matchAll(/\b(?:router|app|server)\.(get|post|put|delete|patch)\(\s*['"](\/[^'"]*)['"]/g))
      found.push({method:m[1].toUpperCase(),path:m[2],label:file.split('/').at(-1)});
  }
  return found.slice(0,200);
}

function routesOf(doc){
  const ref=x=>x?.$ref?.startsWith('#/')?x.$ref.slice(2).split('/').reduce((v,k)=>v&&Object.hasOwn(v,k)?v[k]:null,doc):x;
  function example(x,depth=0){
    if(depth>4||!x)return null;
    const s=ref(x)||{};
    if(s.example!=null)return s.example;
    if(s.enum)return s.enum[0];
    if(s.allOf)return Object.assign({},...s.allOf.map(y=>example(y,depth+1)));
    if(s.type==='array')return [];
    if(s.type==='object'||s.properties)return Object.fromEntries(Object.entries(s.properties||{}).filter(([k,v])=>
      !v.readOnly&&!/password|secret|token/i.test(k)).slice(0,20).map(([k,v])=>[k,example(v,depth+1)]));
    if(s.type==='integer'||s.type==='number')return s.minimum||1;
    if(s.type==='boolean')return false;
    return s.format==='date'?new Date().toISOString().split('T')[0]:'';
  }
  const base=new URL(doc.servers?.[0]?.url||doc.basePath||'/','http://localhost').pathname.replace(/\/$/,'');
  const routes=[];
  for(const [path,verbs] of Object.entries(doc.paths))for(const [verb,value] of Object.entries(verbs)){
    if(!/^(get|post|put|delete|patch)$/.test(verb)||!path.startsWith('/'))continue;
    const body=ref(value.requestBody)?.content?.['application/json']?.schema;
    const sample=body?JSON.stringify(example(body),null,2):'';
    routes.push({method:verb.toUpperCase(),path:base+path,label:String(value.summary||value.operationId||'').slice(0,110),
      example:sample.length<=4096?sample:''});
  }
  return routes.slice(0,250);
}
