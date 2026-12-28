import {readFile, access, readdir, realpath, stat} from 'node:fs/promises';
import {join, sep, dirname, relative, isAbsolute} from 'node:path';
import {createRequire} from 'node:module';
import {parse} from '@babel/parser';
import postcss from 'postcss';
import tailwind from 'tailwindcss';

// Read only literal theme values. Never load or execute a project's config.
function literal(node) {
  if (!node) throw Error('缺少 Tailwind 静态配置值。');
  if (['StringLiteral','NumericLiteral','BooleanLiteral'].includes(node.type)) return node.value;
  if (node.type==='NullLiteral') return null;
  if (node.type==='ArrayExpression') return node.elements.map(literal);
  if (node.type==='ObjectExpression') {
    const value=Object.create(null);
    for (const p of node.properties) {
      if (p.type!=='ObjectProperty'||p.computed||p.method||p.shorthand) throw Error('Tailwind theme 必须是静态字面量。');
      const key=p.key.name??p.key.value;
      if (typeof key!=='string'||['__proto__','constructor','prototype'].includes(key)) throw Error('无效 Tailwind 配置键。');
      value[key]=literal(p.value);
    }
    return value;
  }
  throw Error('Tailwind theme 必须是静态字面量。');
}
function property(node,key) {
  if (node?.type!=='ObjectExpression') return;
  return node.properties.find(p=>p.type==='ObjectProperty'&&!p.computed&&(p.key.name??p.key.value)===key)?.value;
}
async function configFor(root) {
  for (const name of ['tailwind.config.js','tailwind.config.mjs','tailwind.config.cjs','tailwind.config.ts']) {
    const path=join(root,name);
    try {await access(path)} catch {continue}
    const ast=parse(await readFile(path,'utf8'),{sourceType:'unambiguous',plugins:['typescript']});
    let obj;
    for (const s of ast.program.body) {
      if (s.type==='ExportDefaultDeclaration') obj=s.declaration;
      if (s.type==='ExpressionStatement'&&s.expression.type==='AssignmentExpression') {
        const a=s.expression;
        if (a.left.type==='MemberExpression'&&!a.left.computed&&a.left.object.name==='module'&&a.left.property.name==='exports') obj=a.right;
      }
    }
    if (obj?.type==='TSAsExpression'||obj?.type==='TSSatisfiesExpression') obj=obj.expression;
    if (obj?.type!=='ObjectExpression') throw Error('仅支持 Tailwind 静态对象配置。');
    const theme=property(obj,'theme'),darkMode=property(obj,'darkMode');
    return {...(theme?{theme:literal(theme)}:{}),...(darkMode?{darkMode:literal(darkMode)}:{})};
  }
  return {};
}
export async function compileTailwind(source,path,root) {
  if (/@import\s+["']tailwindcss["']\s*;/.test(source)) return compileV4(source,root);
  const config=await configFor(root);
  const base=root.split(sep).join('/');
  const content=[base+'/src/**/*.{js,ts,jsx,tsx,vue}',base+'/index.html'];
  const result=await postcss([tailwind({...config,content})]).process(source,{from:path});
  return result.css;
}

async function compileV4(source,root) {
  // Use only Tailwind's core compiler. No project configuration or plugins.
  // Remote font stylesheets are optional; do not fetch them during packing.
  source=source.replace(/@import\s+url\(\s*(['"])(https:\/\/[^'"\r\n]+)\1\s*\)\s*;/gi,'');
  if (/@(?:plugin|config|source|import)\b/i.test(source.replace(/@import\s+["']tailwindcss["']\s*;/g,'')))
    throw Error('Tailwind v4 仅支持标准 core 导入，不加载项目插件或配置。');
  const req=createRequire(import.meta.url);
  const manifest=await realpath(req.resolve('tailwindcss-v4/package.json'));
  const pkg=JSON.parse(await readFile(manifest,'utf8'));
  if (pkg.name!=='tailwindcss'||!/^4\./.test(pkg.version)) throw Error('需要已安装的 Tailwind v4 core。');
  const lib=await realpath(req.resolve('tailwindcss-v4'));
  const rel=relative(dirname(manifest),lib);
  if (rel.startsWith('..')||isAbsolute(rel)) throw Error('Tailwind core 路径无效。');
  const {compile}=req(lib);
  const compiler=await compile(source,{base:root,loadStylesheet:async(id)=>{
    if (id!=='tailwindcss') throw Error('不支持的 Tailwind 样式导入。');
    const file=join(dirname(manifest),'index.css');
    return {path:file,base:dirname(file),content:await readFile(file,'utf8')};
  },loadModule:async()=>{throw Error('不加载 Tailwind 插件或配置。')}});
  const candidates=new Set(); let bytes=0,files=0;
  async function scan(dir) {
    for (const item of await readdir(dir,{withFileTypes:true})) {
      if (item.isSymbolicLink()||item.name.startsWith('.')||item.name==='node_modules') continue;
      const file=join(dir,item.name);
      if (item.isDirectory()) {await scan(file);continue}
      if (!item.isFile()||! /\.(?:[cm]?[jt]sx?|vue|html)$/.test(item.name)) continue;
      if (++files>2000||(bytes+=(await stat(file)).size)>2_000_000) throw Error('Tailwind 源码扫描超过限制。');
      const text=await readFile(file,'utf8');
      for (const token of text.match(/[^\s"'`<>=;{}]+/g)||[]) if(token.length<200)candidates.add(token);
    }
  }
  await scan(join(root,'src'));
  return compiler.build([...candidates]);
}
