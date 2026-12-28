// Run a TypeScript entry from the disposable source snapshot, using the
// workspace compiler. No tsconfig plugins, lifecycle scripts or eval commands.
const {readFileSync}=require('node:fs');
const {resolve,relative,isAbsolute,sep}=require('node:path');
const {createRequire}=require('node:module');
const projectRequire=createRequire(resolve('package.json'));
const entry=process.argv[1];
const root=process.env.GLASSBOX_SOURCE_ROOT;
if(entry.endsWith('.ts')){
  const ts=projectRequire('typescript');
  const compilerOptions={
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,
    experimentalDecorators:true,emitDecoratorMetadata:true,esModuleInterop:true,
    inlineSourceMap:true,inlineSources:true
  };
  const transformers=globalThis.__gbNestVisit?{before:[globalThis.__gbNestVisit(ts)]}:{};
  require.extensions['.ts']=(module,filename)=>{
    const path=relative(root,filename);
    if(isAbsolute(path)||path==='..'||path.startsWith('..'+sep))throw Error('External TypeScript source');
    const {outputText}=ts.transpileModule(readFileSync(filename,'utf8'),{fileName:filename,compilerOptions,transformers});
    module._compile(outputText,filename);
  };
}
