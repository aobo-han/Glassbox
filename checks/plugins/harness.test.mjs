import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { apply } from '../../plugins/harness/index.js';

const plugin = new URL('../../plugins/harness/', import.meta.url);
const read = file => readFileSync(new URL(file, plugin), 'utf8');
const manifest = JSON.parse(read('package.json'));

test('Harness resolves the explorer from the skill installation, independently of the current project', () => {
  const skills = [];
  apply({ skills: { register: skill => skills.push(skill) } });
  const [skill] = skills;
  assert.equal(skills.length, 1);
  assert.equal(skill.name, 'glassbox');
  assert.equal(skill.source, 'runtime');
  assert.match(skill.description, /探索/);
  assert.match(skill.content, /代码讲解/);
  assert.doesNotMatch(skill.content, /模拟答辩|一分钟复习/);
  assert.doesNotMatch(skill.content, /^---|^description:|\{\{GLASSBOX_EXPLORER\}\}/m);
  assert.deepEqual(skill.resourceBase, { kind: 'directory', path: fileURLToPath(plugin) });
  assert.ok(skill.content.includes(JSON.stringify(fileURLToPath(new URL('scripts/explore.mjs', plugin)))));
});

// Exercise the browser entry and draft callbacks without installing Harness or contacting a model.
function menu(name, props = {}) {
  const loader = { load: registration => { loader.registration = registration; } };
  runInNewContext(read(manifest.exports['./client']), { window: { __ModuleLoader__: loader } });
  assert.equal(loader.registration.id, manifest.name);
  const client = loader.registration.factory(request => {
    assert.equal(request, 'react');
    return {
      createElement: (type, attrs, ...children) => ({ type, ...attrs, children }),
      useState: initial => [initial, () => {}],
    };
  });
  const entries = new Map();
  client.apply({ slots: {
    inject: (_, register) => register(),
    register: ({ name }, component) => entries.set(name, component),
  } });
  return entries.get(name)({ useInput: selector => selector({ phase: 'plain' }), ...props });
}

test('file actions preserve selected draft text, quote paths, and never submit', () => {
  const path = 'D:\\学校 项目\\成绩统计.cpp';
  for (const [key, label] of [
    ['ask', '现象'], ['features', '入口'], ['plan', '不要运行'], ['history', '探索记录'], ['save', '保存'],
    ['experiment', '先不要运行'], ['explain', '具体输入'],
  ]) {
    let draft = '我想了解这个功能';
    const inputActions = {
      captureInsertion: () => ({ start: 0, end: draft.length, draftRev: 3 }),
      insertText(text, span) {
        assert.equal(span.draftRev, 3);
        draft = draft.slice(0, span.start) + text + draft.slice(span.end);
        return true;
      },
    };
    const control = menu('sidebar.right.tab.document.actions', { absolutePath: path, inputActions });
    assert.ok(control.children.some(option => option.value === key));
    control.onChange({ currentTarget: { value: key } });
    assert.ok(draft.startsWith('我想了解这个功能\n/glassbox '));
    assert.ok(draft.includes(JSON.stringify(path)));
    assert.ok(draft.includes(label));
  }
});

test('composer offers a plan without granting execution, and ignores unavailable actions', () => {
  let prompt;
  const inputActions = {
    captureInsertion: () => ({ start: 0, end: 0, draftRev: 0 }),
    insertText(text) { prompt = text; return true; },
  };
  const control = menu('conversation.input.left', { inputActions });
  control.onChange({ currentTarget: { value: 'verify' } });
  const locked = menu('conversation.input.left', { inputActions, useInput: selector => selector({ phase: 'frozen' }) });
  assert.equal(locked.disabled, true);
  locked.onChange({ currentTarget: { value: 'ask' } });
  assert.equal(prompt, undefined);
  control.onChange({ currentTarget: { value: 'plan' } });
  assert.match(prompt, /^\/glassbox .*当前项目.*验证计划.*不要运行/);
});

test('file actions appear on local sources, excluding hidden files and minified output', () => {
  const preview = file => menu('sidebar.right.tab.document.actions', { absolutePath: '/demo/' + file });
  for (const file of ['view.tsx', 'App.vue', 'index.html', 'scores.py', 'App.java', 'query.sql', 'math.HPP']) {
    assert.ok(preview(file));
  }
  for (const file of ['.env', '.secret.js', 'logo.png', 'app.min.js']) assert.equal(preview(file), null);
  assert.equal(menu('sidebar.right.tab.document.actions', { absolutePath: '/demo/a.c', hostId: 'remote' }), null);
});
