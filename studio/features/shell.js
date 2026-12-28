import {icon as studioIcon} from '../shared.js';

const glyphs={
 'folder-tree':'M4 3v14a2 2 0 0 0 2 2h4M4 7h6m0-3h9v6h-9zM10 16h9v6h-9z',
 'pencil':'M4 15 16 3l5 5-12 12-6 1zM13 6l5 5',
 'message':'M21 14a4 4 0 0 1-4 4H9l-6 4V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4zM8 9h8m-8 4h5',
 'folder-closed':'M3 18V6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z',
 'chevron-right':'m9 6 6 6-6 6',
 'arrow-up-right':'M5 19 19 5H7m12 0v12',
 plus:'M12 4v16M4 12h16',
 'gantt-chart':'M4 4v16h16M7 7h8M10 11h9M14 15h3'
};
const aliases={'chevron-down':'down','arrow-up':'upArrow','rotate-cw':'redo','folder-open':'folder','code-xml':'code',network:'map'};
export function make(tag,cls,text){
 const el=document.createElement(tag);
 if(cls)el.className=cls;
 if(text!==undefined)el.textContent=text;
 return el;
}
export function btn(host,cls,label,click,pressed){
 const element=make('button',cls,label);
 element.type='button';
 if(pressed!==undefined)element.setAttribute('aria-pressed',String(pressed));
 element.onclick=click;
 host.append(element);
 return element;
}
export function icon(name,cls=''){
 const holder=make('i','icon '+cls);
 holder.innerHTML=glyphs[name]?'<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.75"><path d="'+glyphs[name]+'"/></svg>':studioIcon(aliases[name]||name,16);
 return holder;
}
export function createShell(){
 const dialog=document.createElement('dialog');
 dialog.setAttribute('aria-label','Glassbox 功能目录');
 dialog.style.cssText='width:100%;height:100dvh;padding:0;margin:0;max-width:none;max-height:none;overflow:auto;background:#fff;border:none;border-radius:0';
 const host=make('div');
 dialog.append(host);
 const root=host.attachShadow({mode:'open'});
 root.innerHTML=`<link rel="stylesheet" href="/studio/features/explorer.css">
<main lang="zh-CN">
 <div id="gr-top">
  <header>
    <div class="brand" tabindex="-1" autofocus><img src="/glassbox/mark.svg" width="26" height="26" alt="">Glassbox</div>
    <nav id="gr-nav" aria-label="查看方式">
      <button type="button" data-view="tree"><i data-glyph="folder-tree" aria-hidden="true"></i>功能目录</button>
      <button type="button" data-view="code" hidden><i data-glyph="code-xml" aria-hidden="true"></i>源码</button>
      <button type="button" data-view="tests" hidden><i data-glyph="flask" aria-hidden="true"></i>测试</button>
      <button type="button" data-view="arch"><i data-glyph="network" aria-hidden="true"></i>架构图</button>
      <button type="button" data-view="threads"><i data-glyph="gantt-chart" aria-hidden="true"></i>线程图</button>
    </nav>

    <button id="gr-back" type="button" class="action"><i data-glyph="back"></i>返回工作台</button>
  </header>
  <div class="project-row">
    <div class="project"><select id="gr-project" aria-label="切换目录项目" title="切换项目"></select><i data-glyph="chevron-down"></i></div>
    <span id="gr-count" hidden></span>
    <button id="gr-add" type="button" class="action" aria-expanded="false" aria-controls="gr-actions" aria-label="添加文件或项目"><i data-glyph="plus"></i>添加项目</button>
  </div>
  <div id="gr-actions" class="bar" hidden>
    <button type="button" class="action" id="gr-workspace" hidden></button>
    <button id="gr-chooseFiles" class="action"><i data-glyph="file"></i>选择文件</button>
    <button id="gr-chooseFolder" class="action"><i data-glyph="folder"></i>选择文件夹</button>
    <button id="gr-choosePack" class="action">打开采集包</button>
    <input type="file" multiple hidden id="gr-files">
    <input type="file" multiple webkitdirectory hidden id="gr-folder">
    <input type="file" accept=".json" hidden id="gr-pack">
    <span class="status">在本机读取，提问前可确认发送范围。</span>
  </div>
  <form id="gr-chat">
    <div id="gr-bread" aria-label="提问范围" hidden></div>
    <div id="gr-composer">
      <i data-glyph="message"></i>
      <span id="gr-context" class="sr-only"></span>
      <input id="gr-question" title="直接提问，或输入「画架构图」「转成线程图」" aria-label="向当前项目、目录或代码提问" aria-describedby="gr-context" maxlength="600" autocomplete="off">
      <button type="button" id="gr-defense" aria-haspopup="dialog" aria-controls="gr-practice" title="预览提问和相关源码，复制到 DeepSeek Harness 或 Codex">答辩练习</button>
      <button type="submit" id="gr-send"><span>发送</span><i data-glyph="arrow-up" aria-hidden="true"></i></button>
    </div>
    <span id="gr-note" role="status" hidden></span>
  </form>
  <div class="bar" id="gr-level" hidden role="status"></div>
  <div id="gr-filterbar" class="bar" hidden>
    <div id="gr-kinds" class="bar" hidden></div>
    <input id="gr-filter" type="search" placeholder="查找功能、函数或文件" aria-label="查找功能、函数或文件" maxlength="120" autocomplete="off">
    <span class="status" id="gr-found" role="status"></span>
  </div>
  </div>
  <div id="gr-reply" hidden></div>
  <form id="gr-rename" hidden><label for="gr-name">功能名称</label><input id="gr-name" maxlength="16" required><button type="submit">保存</button><button type="button" id="gr-abort">取消</button></form>
  <section id="gr-tree" aria-label="功能目录"></section>
  <section id="gr-diagram" aria-label="结构图" hidden></section>
  <div id="gr-main" hidden>
    <section id="gr-editor" aria-label="关联源码"></section>
    <section id="gr-side" aria-label="执行流程图">
      <div class="strip"><strong id="gr-path-title">执行路径</strong><span id="gr-example"></span></div>
      <div id="gr-sequence" class="stepList" hidden></div>
      <div id="gr-map"><svg aria-hidden="true"></svg><div id="gr-nodes"></div></div>
    </section>
  </div>
  <section id="gr-results" aria-label="功能测试" hidden>
    <div class="strip">
      <strong id="gr-test-title">测试</strong>
      <span id="gr-summary" role="status"></span>
      <button type="button" id="gr-run"><i data-glyph="rotate-cw" aria-hidden="true"></i>重新运行</button>
    </div>
    <div id="gr-cases"></div>
  </section>

 <div id="gr-links" class="bar" hidden></div>
 <dialog id="gr-practice" aria-labelledby="gr-practice-title" aria-describedby="gr-practice-tip">
   <div class="bar">
     <strong id="gr-practice-title">答辩练习</strong>
     <button type="button" id="gr-practice-close" class="link">关闭</button>
   </div>
   <p id="gr-practice-tip">检查下方源码，删去不想分享的内容，再复制到 DeepSeek Harness 或 Codex。这里只在本机预览。</p>
   <textarea id="gr-prompt" aria-label="练习内容，可编辑" spellcheck="false" autocomplete="off"></textarea>
   <div class="bar">
     <span class="status" id="gr-copy-state" role="status"></span>
     <button type="button" id="gr-copy">复制练习内容</button>
   </div>
 </dialog>
</main>`;
 for(const i of root.querySelectorAll('[data-glyph]'))i.replaceWith(icon(i.dataset.glyph));
 const $=id=>root.getElementById('gr-'+id);
 const reset=id=>{const el=$(id);el.replaceChildren();return el};
 document.body.append(dialog);
 return {dialog,$,reset,ready:new Promise((resolve,reject)=>{
    const css=root.querySelector('link');
    css.onload=resolve;css.onerror=()=>reject(Error('未能加载目录样式。'));
 })};
}
