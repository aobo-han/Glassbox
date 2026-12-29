import {build} from 'esbuild';
import {mkdtempDisposableSync} from 'node:fs';
import {copyFile,cp,mkdir,readFile} from 'node:fs/promises';
import {buildObserver} from './build-observer.mjs';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';

const root=fileURLToPath(new URL('../../',import.meta.url));
const dir=join(root,'plugins/vscode');
const [html,script,canvasIndex,canvasTokensCss,canvasMainCss]=await Promise.all([
  readFile(join(dir,'panel.html'),'utf8'),
  readFile(join(dir,'panel.js'),'utf8'),
  readFile(join(root,'canvas/index.html'),'utf8'),
  readFile(join(root,'canvas/styles/tokens.css'),'utf8'),
  readFile(join(root,'canvas/styles/canvas.css'),'utf8'),
]);
await mkdir(join(root,'dist'),{recursive:true});
// Package only this build. In particular, old out/playwright-core files from a
// previous version must never leak into the VSIX through its recursive glob.
using stage=mkdtempDisposableSync(join(tmpdir(),'glassbox-vsix-'));
const out=join(stage.path,'out');
for(const file of ['package.json','README.md','icon.svg','.vscodeignore']){
  await copyFile(join(dir,file),join(stage.path,file));
}
await copyFile(join(root,'LICENSE'),join(stage.path,'LICENSE'));
await buildObserver(out,{journey:true});

// Bundle the V2 Infinite Canvas frontend into a single CSP-compliant VS Code webview document.
const canvasBundle=await build({
  absWorkingDir:root,
  entryPoints:['canvas/app.js'],
  bundle:true,
  platform:'browser',
  target:'es2022',
  format:'iife',
  charset:'utf8',
  write:false,
});
const canvasJs=canvasBundle.outputFiles[0].text.replaceAll('</script','<\\/script');
const canvasCss=(canvasTokensCss+'\n'+canvasMainCss).replaceAll('</style','<\\/style');
const cspMeta='<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; script-src \'nonce-NONCE\';">';
const canvasWebviewHtml=canvasIndex
  .replace(/<link rel="icon"[^>]*>\r?\n?/,'')
  .replace(/<link rel="stylesheet"[^>]*tokens\.css[^>]*>\r?\n?/,'')
  .replace(/<link rel="stylesheet"[^>]*canvas\.css[^>]*>\r?\n?/,'')
  .replace(/<script type="module"[^>]*app\.js[^>]*><\/script>\r?\n?/,'')
  .replace('</head>',()=>`${cspMeta}\n<style nonce="NONCE">\n${canvasCss}\n</style>\n<!-- GLASSBOX_BOOT -->\n</head>`)
  .replace('</body>',()=>`<script nonce="NONCE">\n${canvasJs}\n</script>\n</body>`);
const canvasBrowserHtml=canvasIndex
  .replace(/<link rel="icon"[^>]*>\r?\n?/,'')
  .replace(/<link rel="stylesheet"[^>]*tokens\.css[^>]*>\r?\n?/,'')
  .replace(/<link rel="stylesheet"[^>]*canvas\.css[^>]*>\r?\n?/,'')
  .replace(/<script type="module"[^>]*app\.js[^>]*><\/script>\r?\n?/,'')
  .replace('</head>',()=>`<style>\n${canvasCss}\n</style>\n</head>`)
  .replace('</body>',()=>`<script>\n${canvasJs}\n</script>\n</body>`);

const playwrightLocalPlugin={
  name:'playwright-local',
  setup(builder){
    builder.onResolve({filter:/^playwright-core$/},()=>({
      path:'./playwright-core/index.mjs',
      external:true,
    }));
  },
};

await build({absWorkingDir:dir,entryPoints:['catalog.mjs'],bundle:true,platform:'node',
  target:'node20',format:'esm',charset:'utf8',outfile:join(out,'catalog.mjs')});
await build({absWorkingDir:dir,entryPoints:['v2-worker.mjs'],bundle:true,platform:'node',
  target:'node20',format:'esm',charset:'utf8',outfile:join(out,'v2-worker.mjs'),
  plugins:[playwrightLocalPlugin]});
await build({absWorkingDir:root,entryPoints:['core/v2/network-worker.mjs'],bundle:true,platform:'node',
  target:'node20',format:'esm',charset:'utf8',outfile:join(out,'network-worker.mjs'),
  plugins:[playwrightLocalPlugin]});
await build({absWorkingDir:dir,entryPoints:['extension.js'],bundle:true,platform:'node',
  target:'node20',format:'cjs',external:['vscode'],charset:'utf8',outfile:join(out,'extension.cjs'),
  plugins:[{name:'webview-assets',setup(builder){
    builder.onResolve({filter:/canvas-(?:webview|browser)\.html$/},args=>({
      path:args.path.endsWith('browser.html')?'canvas-browser.html':'canvas-webview.html',
      namespace:'glassbox-virtual'
    }));
    builder.onLoad({filter:/panel\.html$/},()=>({
      contents:html.replace('// PANEL_SCRIPT',()=>script),loader:'text'
    }));
    builder.onLoad({filter:/canvas-webview\.html$/,namespace:'glassbox-virtual'},()=>({
      contents:canvasWebviewHtml,loader:'text'
    }));
    builder.onLoad({filter:/canvas-browser\.html$/,namespace:'glassbox-virtual'},()=>({
      contents:canvasBrowserHtml,loader:'text'
    }));
  }}]});
execFileSync(process.execPath,[join(dir,'node_modules/@vscode/vsce/vsce'),'package',
  '--no-dependencies','--out',join(root,'dist/Glassbox-Code.vsix')],
  // vsce sorts entries and fixes their times when SOURCE_DATE_EPOCH is set.
  {cwd:stage.path,windowsHide:true,stdio:'inherit',env:{...process.env,TZ:'UTC',SOURCE_DATE_EPOCH:'499162500'}});
// Local extension tests use the same generated files as the packaged editor.
await cp(out,join(dir,'out'),{recursive:true});
