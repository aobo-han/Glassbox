import {build} from 'esbuild';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';

const here=fileURLToPath(new URL('.',import.meta.url));
const codex=join(here,'../../plugins/glassbox/skills/glassbox');
const harness=join(here,'../../plugins/harness');
const skill=await readFile(join(here,'desktop.md'),'utf8');
const reader=await build({absWorkingDir:here,entryPoints:['read.mjs'],bundle:true,write:false,
  platform:'node',format:'esm',target:'node18',charset:'utf8'});
await mkdir(join(codex,'scripts'),{recursive:true});
await mkdir(harness,{recursive:true});
await writeFile(join(harness,'SKILL.md'),skill);
await writeFile(join(codex,'SKILL.md'),skill.replace('{{GLASSBOX_EXPLORER}}','本技能目录内的 \`scripts/explore.mjs\`')+`
## 可选的本地索引

若宿主允许、当前项目有很多源码文件且已有 Node.js，可由助手从项目根目录调用本技能目录中 scripts/read.mjs 的绝对路径（路径用引号包裹），无参数查看函数目录，再传 main 或返回的安全 ID 查询。只用固定命令和索引 ID，不拼入任意项目文本。缺少工具、没有权限或定位失败就用内置文件阅读，无需用户安装软件或输入命令。
`);
await writeFile(join(codex,'scripts/read.mjs'),reader.outputFiles[0].text);
