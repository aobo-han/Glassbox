import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const name = 'glassbox-defense';
export const inject = ['skills'];

export function apply(ctx) {
  const file = readFileSync(new URL('./SKILL.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const match = /^---\nname: glassbox\ndescription: ([^\n]+)\n---\n([\s\S]+)$/.exec(file);
  const token = '{{GLASSBOX_EXPLORER}}';
  if (!match?.[2].includes(token)) throw new Error('Glassbox 的 SKILL.md 不完整，请重新安装插件。');
  // Runtime skills are virtual. Resolve resources from this installation, never the user's project.
  const script = fileURLToPath(new URL('./scripts/explore.mjs', import.meta.url));
  ctx.skills.register({
    name: 'glassbox',
    source: 'runtime',
    resourceBase: { kind: 'directory', path: fileURLToPath(new URL('.', import.meta.url)) },
    description: match[1].trim(),
    content: match[2].trim().replace(token, () => JSON.stringify(script)),
  });
}
