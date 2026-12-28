import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { apply } from '../../plugins/harness/index.js';

const plugin = new URL('../../plugins/harness/', import.meta.url);
const read = file => readFileSync(new URL(file, plugin), 'utf8');
const manifest = JSON.parse(read('package.json'));

test('Harness receives the bundled defense skill without YAML or a terminal requirement', () => {
  const skills = [];
  apply({ skills: { register: skill => skills.push(skill) } });
  const [skill] = skills;
  assert.equal(skills.length, 1);
  assert.equal(skill.name, 'glassbox');
  assert.equal(skill.source, 'runtime');
  assert.match(skill.description, /模拟答辩/);
  assert.match(skill.content, /一分钟复习/);
  assert.doesNotMatch(skill.content, /description:|node .+\.mjs/);
  assert.equal(read('SKILL.md'), read('../../integrations/defense/glassbox/SKILL.md'));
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

test('each practice action preserves selected draft text and requires the user to send', () => {
  const path = 'D:\\学校 项目\\成绩统计.cpp';
  for (const [key, label] of [['explain', '具体输入'], ['quiz', '模拟答辩'], ['review', '一分钟复习']]) {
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
    control.onChange({ currentTarget: { value: key } });
    assert.ok(draft.startsWith('我想了解这个功能\n/glassbox '));
    assert.ok(draft.includes(JSON.stringify(path)));
    assert.ok(draft.includes(label));
  }
});

test('composer targets the current project; unrelated previews do not get a code menu', () => {
  let prompt;
  const inputActions = {
    captureInsertion: () => ({ start: 0, end: 0, draftRev: 0 }),
    insertText(text) { prompt = text; return true; },
  };
  menu('conversation.input.left', { inputActions }).onChange({ currentTarget: { value: 'quiz' } });
  assert.match(prompt, /^\/glassbox .*当前项目.*模拟答辩/);
  assert.equal(menu('sidebar.right.tab.document.actions', { absolutePath: '/demo/.env' }), null);
  assert.equal(menu('sidebar.right.tab.document.actions', { absolutePath: '/demo/a.c', hostId: 'remote' }), null);
});
