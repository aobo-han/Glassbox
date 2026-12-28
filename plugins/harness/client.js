// Harness loads browser plugins as lazy factories. React belongs to the host.
window.__ModuleLoader__.load({
  id: 'dsh-plugin-glassbox',
  factory(require) {
    const { createElement: h, useState } = require('react');
    const tasks = {
      ask: '用 Glassbox 从我描述的现象找代码，标出文件和行号。如果我还没描述现象，先问我做了什么、看到了什么。',
      features: '用 Glassbox 列出可探索的功能和入口，让我选一个。',
      plan: '只查看 Glassbox 的验证计划，告诉我会运行什么、怎样核对结果。现在不要运行项目或测试。',
      experiment: '根据我的问题查看 Glassbox 可做的对照实验，列出能变动的条件、相关位置和预测方法。先不要运行，等我选定并确认。',
      history: '列出当前项目的 Glassbox 探索记录，让我选一条继续。标明哪些结果是历史证据、哪些需要重新验证。',
      save: '将当前问题和源码位置保存为 Glassbox 探索记录，方便我在其他工具中继续。不要重新运行项目。',
      explain: '选一个具体输入，带我走一遍代码，指出关键行和变量变化。',
      quiz: '模拟答辩。先问一个能在源码里找到依据的问题，等我回答再点评。',
      review: '一分钟复习。给我一段可口述的提纲和对应源码位置。',
    };

    // This browser module has no filesystem access. Keep suffixes in sync with sourceFile().
    const source = /\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx|ipp|inl|tpp|ixx|cppm|[mc]?[jt]sx?|html?|vue|svelte|py|css|java|go|rs|cs|rb|php|swift|sql)$/i;
    function ExploreMenu({ absolutePath, hostId, inputActions, useInput }) {
      const [failed, setFailed] = useState(false);
      const ready = useInput(state => state.phase === 'plain');
      const file = absolutePath !== undefined;
      if (hostId || (file && (!source.test(absolutePath) || /(?:^|[\\/])\.[^\\/]*$|\.min\.[cm]?js$/i.test(absolutePath)))) return null;
      const title = failed ? '草稿正在更新，请重新选择' : 'Glassbox · 选择问题，填入对话草稿';

      function choose(event) {
        const task = event.currentTarget.value;
        if (!ready || !Object.hasOwn(tasks, task)) return;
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
        title, 'aria-label': 'Glassbox · ' + (file ? '探索当前文件' : '探索当前项目'),
        value: '', disabled: !ready, onChange: choose,
        style: {
          font: 'inherit', fontSize: 13, width: failed ? 76 : 64, height: 28, flexShrink: 0,
          color: 'inherit', backgroundColor: 'transparent', borderRadius: 7, cursor: 'pointer',
          border: '1px solid var(--dsw-alias-border-l2, currentColor)', paddingInline: 5,
        },
      },
      h('option', { value: '', disabled: true }, failed ? '请重试' : '探索'),
      h('option', { value: 'ask' }, '从现象找代码'),
      h('option', { value: 'features' }, '查看功能目录'),
      h('option', { value: 'plan' }, '查看验证计划'),
      h('option', { value: 'experiment' }, '设计对照实验'),
      h('option', { value: 'history' }, '继续探索记录'),
      h('option', { value: 'save' }, '保存这次探索'),
      h('option', { value: 'explain' }, file ? '讲解这个文件' : '讲解这段代码'),
      h('option', { value: 'quiz' }, '模拟答辩'),
      h('option', { value: 'review' }, '一分钟复习'));
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        for (const name of ['conversation.input.left', 'sidebar.right.tab.document.actions']) {
          ctx.slots.inject(name, () => ctx.slots.register({ name, id: 'glassbox' }, ExploreMenu));
        }
      },
    };
  },
});
