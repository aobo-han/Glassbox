import {spawnSync} from 'node:child_process';
import {readFile, writeFile, unlink, mkdir} from 'node:fs/promises';
import {resolve, dirname} from 'node:path';

const base = resolve('.workbench/live-vue');
const repo = resolve(base, 'repo');
const root = resolve(repo, 'frontend');
const out = resolve(base, 'packed.glassbox.json');
const router = resolve(root,'src/router.js');
const original = await readFile(router,'utf8');
// Keep the login card self-contained; the upstream photo requires an external host.
const artwork='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 340 390"><rect width="340" height="390" fill="#223b40"/><circle cx="170" cy="155" r="107" fill="#edd7af"/><path fill="#cd714a" d="M64 134q50-12 106 21 56-33 106-21v113q-48-10-106 21-58-31-106-21Z"/><path fill="#fffaeb" d="M78 115q43 1 90 34v103q-47-34-90-34Zm184 0q-43 1-90 34v103q47-34 90-34Z"/><text x="170" y="327" text-anchor="middle" fill="#fffaeb" font-size="30" font-family="Georgia">Bookviser</text></svg>';
const localImage='data:image/svg+xml;base64,'+Buffer.from(artwork).toString('base64');
const links = [['src/components/Login.vue','/register'],['src/components/Register.vue','/login']];
const originals = await Promise.all(links.map(async ([file])=>[resolve(root,file),await readFile(resolve(root,file),'utf8')]));
await unlink(out).catch(e=>{if(e.code!=='ENOENT')throw e});
let run;
try {
  await writeFile(router,original.replaceAll('createWebHistory','createMemoryHistory'));
  for(let i=0;i<links.length;i++){
    const [file,source]=originals[i], href=links[i][1];
    const pattern=new RegExp('<a href="'+href+'">([^<]+)</a>','g');
    await writeFile(file,source.replace(pattern,`<router-link to="${href}">$1</router-link>`)
      .replace(/https:\/\/plus\.unsplash\.com\/[^"]+/g,localImage));
  }
  run = spawnSync(process.execPath, ['integrations/pack.mjs', root, 'src/main.js', out, '--name=Bookviser'], {stdio:'inherit'});
} finally {
  await writeFile(router,original);
  for(const [file,source] of originals)await writeFile(file,source);
}
if (run.status !== 0) process.exit(run.status || 1);
const project = JSON.parse(await readFile(out, 'utf8'));
Object.assign(project, {
  license:'MIT', origin:'https://github.com/amittkulkarni/bookviser@6408ce77509800ea662366fa6bb1c26a1d20569d',
  apiOrigins:['http://localhost:5000'], demoHint:'馆员：librarian / librarian_password；读者：reader / demo-reader。'
});
await writeFile(resolve(base,'app.json'), JSON.stringify(project));
const files=['backend/__init__.py','backend/models.py','backend/api/resources.py','backend/api/__init__.py','backend/celeryapp.py','backend/celeryconfig.py'];
const safeRoot=resolve(base,'safe-source');
for(const file of files){
  let source=await readFile(resolve(repo,file),'utf8');
  if(file==='backend/__init__.py')source=source
    .replace(/(app\.config\['MAIL_USERNAME'\]\s*=\s*)'[^']*'/,"$1''")
    .replace(/(app\.config\['MAIL_PASSWORD'\]\s*=\s*)'[^']*'/,"$1''")
    .replace("'librarian_password'","os.environ['BOOKVISER_DEMO_PASSWORD']");
  const target=resolve(safeRoot,file);await mkdir(dirname(target),{recursive:true});await writeFile(target,source);
}
await writeFile(resolve(base,'worker.json'), JSON.stringify({
  watch:[{"table":"books","key":"book_id","field":"available_copies"},{"table":"book_issues","key":"issue_id","field":"status","enum":["issued","requested","returned"]}],
  sourceRoot:safeRoot, files,
  entry:'backend/api/resources.py', factory:'adapter:create_app', factoryRoot:resolve('integrations/live/vue'),
  pythonExe:resolve(base,'venv/Scripts/python.exe')
},null,2));
