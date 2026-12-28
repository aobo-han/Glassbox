// Optional smoke test: node checks/plugins/harness.mjs <isolated Harness dependency directory>
// Tested with @deepseek-ai/cordis@4.3.0 and @deepseek-ai/dsh-skill@0.4.0-rc.1.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const host = createRequire(resolve(process.argv[2] || '.', 'package.json'));
const { Context } = host('@deepseek-ai/cordis');
const { SkillRegistry, isModelInvocable, isUserInvocable, renderSkillContent } = host('@deepseek-ai/dsh-skill');
const root = fileURLToPath(new URL('../../', import.meta.url));
const { name, version } = JSON.parse(readFileSync(join(root, 'plugins/harness/package.json'), 'utf8'));
using temp = mkdtempDisposableSync(join(tmpdir(), 'Glassbox Harness 安装 '));
execFileSync('tar', ['-xzf', join(root, 'dist', name + '-' + version + '.tgz')], {
  cwd: temp.path, windowsHide: true, timeout: 20000,
});
const installed = join(temp.path, 'package');
const cwd = join(temp.path, '我的项目');
mkdirSync(cwd);
writeFileSync(join(cwd, 'index.html'), '<button id="a">收藏文章</button>');
writeFileSync(join(cwd, 'mark.js'), "document.querySelector('#a').onclick=()=>localStorage.setItem('star','1');");

const ctx = new Context();
try {
  await ctx.plugin(SkillRegistry);
  const fiber = await ctx.plugin(host(installed));
  const skill = await ctx.skills.get('glassbox', { cwd });
  assert.ok(isUserInvocable(skill) && isModelInvocable(skill));
  assert.equal(skill.source, 'runtime');
  assert.equal(skill.resourceBase.kind, 'directory');
  const script = join(skill.resourceBase.path, 'scripts/explore.mjs');
  assert.equal(script, join(installed, 'scripts/explore.mjs'));
  assert.ok(renderSkillContent(skill).includes(JSON.stringify(script)));
  const explore = request => JSON.parse(execFileSync(process.execPath, [script], {
    cwd, encoding: 'utf8', windowsHide: true, timeout: 20000,
    input: JSON.stringify(request),
    env: { ...process.env, GLASSBOX_EXPLORATIONS_DIR: join(temp.path, 'history') },
  }));
  const { answer } = explore({ action: 'ask', question: '我的书签怎么刷新就没了？' });
  assert.match(answer.text, /localStorage/);
  const { plan } = explore({ action: 'plan', id: answer.featureId });
  assert.equal(plan.experiments[0].key, 'star');
  assert.match(renderSkillContent(skill), /experiment.*planId/);
  assert.ok(answer.sites.some(site => site.file === 'mark.js' && site.line === 1));
  await fiber.dispose();
  assert.equal(await ctx.skills.get('glassbox', { cwd }), undefined);
  console.log('PASS', name, version, '· Cordis 注册、SkillRegistry 双入口、跨目录现象定位与停用');
} finally {
  await ctx.fiber.dispose();
}
