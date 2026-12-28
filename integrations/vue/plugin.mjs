import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {parse,compileTemplate,rewriteDefault,compileStyle,compileScript}=require('@vue/compiler-sfc');

function descriptorFor(source,file){
  const {descriptor,errors}=parse(source,{filename:file});
  if(errors.length)throw errors[0];
  return descriptor;
}

// Instrument user statements before compileScript. Vue injects setup helpers
// and transforms macros at build time; these generated lines have no matching
// source location. Keep all probes anchored to the pre-compile SFC text.
export function compileSfc(source,file,transform){
  const original=descriptorFor(source,file);
  const scriptBlocks=[original.script,original.scriptSetup].filter(Boolean);
  const lang=scriptBlocks[0]?.lang||'js';
  if(!['ts','js'].includes(lang)||scriptBlocks.some(block=>block.src||(block.lang||'js')!==lang))
    throw Error('仅支持内联、同语言的 JS 或 TS 脚本：'+file);
  if(original.template?.src||original.template?.lang&&original.template.lang!=='html')
    throw Error('仅支持内嵌的 HTML 模板：'+file);
  const id=createHash('sha256').update(file).digest('hex').slice(0,8);
  const scope='data-v-'+id;
  const styleImports=[],styles=[];
  const scoped=original.styles.some(s=>s.scoped);
  for(const style of original.styles){
    if(style.module||style.lang&&style.lang!=='css'||style.src&&style.scoped)
      throw Error('仅支持普通 CSS、内嵌 scoped CSS 或相对路径 CSS：'+file);
    if(style.src){styleImports.push(style.src);continue}
    const css=compileStyle({source:style.content,filename:file,id:scope,scoped:style.scoped});
    if(css.errors.length)throw css.errors[0];
    styles.push(css.code);
  }
  let transformed=source;
  if(transform){
    for(const block of scriptBlocks.sort((a,b)=>b.loc.start.offset-a.loc.start.offset)){
      const code=transform(block.content,file,{offset:block.loc.start.line-1,lang});
      transformed=transformed.slice(0,block.loc.start.offset)+code+transformed.slice(block.loc.end.offset);
    }
  }
  const descriptor=transformed===source?original:descriptorFor(transformed,file);
  let scriptBody='const __component = {}',bindings;
  if(descriptor.scriptSetup||descriptor.cssVars.length&&descriptor.script){
    const script=compileScript(descriptor,{id,genDefaultAs:'__component',isProd:true});
    scriptBody=script.content;
    bindings=script.bindings;
  }else if(descriptor.script){
    scriptBody=rewriteDefault(descriptor.script.content,'__component',lang==='ts'?['typescript']:[]);
  }
  const chunks=[scriptBody];
  const template=original.template;
  if(template){
    const {code:render,errors}=compileTemplate({
      id,filename:file,source:template.content,isProd:true,scoped,
      compilerOptions:{bindingMetadata:bindings,expressionPlugins:lang==='ts'?['typescript']:[]}
    });
    if(errors.length)throw errors[0];
    // A render trace is evidence of entry into the template, not of any
    // particular branch having been rendered or a DOM mutation having fired.
    const label=JSON.stringify(file.split('/').pop()+' 模板');
    const attach=transform
      ? `function(...args){
        globalThis.__gbEvent(${JSON.stringify(file)},${template.loc.start.line},'render',${label},[],[]);
        return render.apply(this,args)
      }`
      : 'render';
    chunks.push(render,'__component.render = '+attach);
  }
  if(scoped)chunks.push('__component.__scopeId = '+JSON.stringify(scope));
  chunks.push('export default __component');
  return {contents:chunks.join('\n'),loader:lang,css:styles.join('\n'),styleImports};
}
