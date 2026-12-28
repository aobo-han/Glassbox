// Harness loads browser plugins as lazy factories. React belongs to the host.
window.__ModuleLoader__.load({
  id: 'dsh-plugin-glassbox',
  factory(require) {
    const { createElement: h, useState } = require('react');
    const tasks = {
      explain: '选一个具体输入，带我走一遍代码，指出关键行和变量变化。',
      quiz: '模拟答辩。先问一个能在源码里找到依据的问题，等我回答再点评。',
      review: '一分钟复习。给我一段可口述的提纲和对应源码位置。',
    };

    function PracticeMenu({ absolutePath, hostId, inputActions, useInput }) {
      const [failed, setFailed] = useState(false);
      const ready = useInput(state => state.phase === 'plain');
      const file = absolutePath !== undefined;
      if (file && (hostId || !/\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx|ipp|inl)$/i.test(absolutePath))) return null;
      const label = file ? '讲解' : '答辩';
      const title = failed ? '草稿正在更新，请重新选择' : 'Glassbox · 选择练习，填入当前对话草稿';

      function choose(event) {
        const task = event.currentTarget.value;
        if (!Object.hasOwn(tasks, task)) return;
        const target = file
          ? '以当前项目的这个文件为准（路径仅作定位）：' + JSON.stringify(absolutePath) + '。'
          : '请根据当前项目和本次对话里指定的代码，';
        const pick = file && task === 'explain'
          ? '如果有多个函数且我没指定，先用简短的中文列出功能和行号，让我按编号选。'
          : '';
        const span = inputActions.captureInsertion();
        const prompt = (span.end ? '\n' : '') + '/glassbox ' + target + tasks[task] + pick;
        // Keep existing text and reference chips, including any highlighted draft text.
        const inserted = inputActions.insertText(prompt, { ...span, start: span.end });
        setFailed(!inserted);
      }

      return h('select', {
        title, 'aria-label': 'Glassbox · ' + (file ? '练习当前文件' : '练习当前项目'),
        value: '', disabled: !ready, onChange: choose,
        style: {
          font: 'inherit', fontSize: 13, width: failed ? 76 : 64, height: 28, flexShrink: 0,
          color: 'inherit', backgroundColor: 'transparent', borderRadius: 7, cursor: 'pointer',
          border: '1px solid var(--dsw-alias-border-l2, currentColor)', paddingInline: 5,
        },
      },
      h('option', { value: '', disabled: true }, failed ? '请重试' : label),
      h('option', { value: 'explain' }, file ? '讲解这个文件' : '讲解这段代码'),
      h('option', { value: 'quiz' }, '模拟答辩'),
      h('option', { value: 'review' }, '一分钟复习'));
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        for (const name of ['conversation.input.left', 'sidebar.right.tab.document.actions']) {
          ctx.slots.inject(name, () => ctx.slots.register({ name, id: 'glassbox' }, PracticeMenu));
        }
      },
    };
  },
});
