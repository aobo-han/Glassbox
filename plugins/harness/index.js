import { readFileSync } from 'node:fs';

export const name = 'glassbox-defense';
export const inject = ['skills'];

export function apply(ctx) {
  // The release bundles the same single-line name/description front matter as the project skill.
  const file = readFileSync(new URL('./SKILL.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const match = /^---\nname: glassbox\ndescription: ([^\n]+)\n---\n([\s\S]+)$/.exec(file);
  if (!match || !match[2].trim()) throw new Error('Glassbox 的 SKILL.md 不完整，请重新安装插件。');
  ctx.skills.register({
    name: 'glassbox',
    source: 'runtime',
    description: match[1].trim(),
    content: match[2].trim(),
  });
}
