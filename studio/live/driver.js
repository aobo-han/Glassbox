// This entire function runs in the opaque-origin application frame. The
// planner chooses a rendered control. Boundary trials change one field in
// that form, using only native options, bounded strings or numeric values.
export function driver(clean,seed,identities){
  const all=(sel,root=document)=>[...root.querySelectorAll(sel)];
  const short=v=>clean(v||'').slice(0,75);
  const visible=e=>{
    if(e.disabled||e.readOnly||e.type==='hidden'||e.closest('[inert],[hidden],[aria-hidden="true"]'))return false;
    for(let n=e;n&&n!==document;n=n.parentElement){
      const css=getComputedStyle(n);
      if(css.display==='none'||css.visibility==='hidden'||css.opacity==='0')return false;
    }
    return true;
  };
  const label=e=>short(e.getAttribute('aria-label')||e.title||(/[a-z\u4e00-\u9fa5]/i.test(e.innerText)?e.innerText:'')||e.querySelector('svg[data-testid]')?.dataset.testid?.replace(/Icon$/,'')||e.getAttribute('value')||
    (e.classList.contains('dropdown-toggle')?'Menu':''));
  const token=s=>s.toLowerCase().replace(/\b[0-9a-f]{24}\b/g,'').replace(/\d+/g,'#').replace(/\s+/g,' ').trim();
  const fields='input:not([type=button],[type=submit],[type=file],[type=reset],[type=hidden]),textarea,select,[contenteditable="true"]';
  const nodes=new Map(),ids=new Map();
  const fieldName=f=>short([f.name,f.getAttribute('aria-label'),f.labels?.[0]?.textContent,
    f.parentElement?.querySelector('label')?.textContent,f.placeholder,f.getAttribute('data-placeholder')].filter(Boolean).join(' '));
  const rand=seed||crypto.randomUUID().slice(0,7);
  const account=n=>'reader'+rand+(n?'b':'');
  let person=account(0);
  const marker=n=>'Glassbox '+(n?'B':'A')+' '+rand;
  let demo=false,identity,probe;
  // Read only explicit demo credentials rendered beside this login form.
  // They stay inside the opaque application frame.
  function sampleLogin(){
    const m=document.body.innerText.match(/demo (?:credentials|accounts)\s*[\n:]?\s*[\w -]{1,24}:\s*([\w.@-]{2,48})\s*\/\s*([^\s/]{4,48})/i);
    if(m)return {user:m[1],password:m[2]};
  }
  function describe(f){
    const choice=f.tagName==='SELECT';
    const options=choice?[...f.options].filter(o=>o.value&&!o.disabled):[];
    const hint=choice?[...f.options].find(o=>o.disabled||!o.value)?.text:'';
    return {type:f.type,required:!!f.required,maxLength:f.maxLength>0?f.maxLength:undefined,
      hints:[f.name,f.id,f.getAttribute('aria-label'),f.labels?.[0]?.innerText,f.parentElement?.querySelector('label')?.innerText,f.placeholder,hint]
        .filter(Boolean).map(short),min:f.min,max:f.max,step:f.step,
      count:options.length,ordered:options.length>0&&options.every(o=>/^-?\d{1,6}$/.test(o.value))};
  }
  function scene(){
    const inputs=all(fields).filter(visible).slice(0,32);
    const heading=short(all('h1,h2,h3,[role=heading]').filter(visible).map(e=>e.innerText).filter(Boolean).join(' · '));
    // Reuse only IDs rendered by the current isolated application.
    for(const table of all('table').filter(visible)){
      const cols=all('thead th',table),cells=all('tbody tr:first-child td',table);
      for(const [i,col] of cols.entries()){
        if(!/\bid\b/i.test(col.innerText))continue;
        const value=cells[i]?.innerText.trim();
        if(!/^(?:\d{1,12}|[a-f0-9]{24}|[a-f0-9-]{36})$/i.test(value))continue;
        for(const word of (heading+' '+col.innerText).toLowerCase().match(/[a-z]{3,}/g)||[])ids.set(word.replace(/s$/,''),value);
      }
    }
    const invalid=inputs.filter(f=>f.validationMessage).length;
    const candidates=all('a,button,[role=tab],[role=button],[role=menuitem],input[type=submit],input[type=button],[title][tabindex],span[style*="cursor: pointer"]').filter(visible);
    nodes.clear();
    for(const row of all('tbody tr,article,li,[class*="-card"],[class~="card"]').filter(visible)){
      if(!row.onclick||!row.innerText.includes(account(0))||row.closest('form'))continue;
      const key='record:open:'+token(heading);
      nodes.set(key,{item:{key,label:'查看新记录',nav:true,owned:true,record:true},e:row,related:[]});
      break;
    }
    for(const e of candidates){
      const plus=e.tagName==='BUTTON'&&!e.form&&e.innerText.trim()==='+'&&/(^|[-_ ])(add|create|new)([-_ ]|$)/i.test(e.className);
      const text=plus?'Add '+short(e.parentElement.querySelector('h2,h3,h4')?.innerText||'record'):label(e);
      if(!text||e.matches('[aria-disabled=true],[aria-selected=true],[aria-current=page]')||e.target==='_blank'||e.hasAttribute('download'))continue;
      const url=e.getAttribute('href')||'';
      if(/^(?:[a-z]+:|\/\/)/i.test(url))continue;
      const form=e.form||e.closest('form');
      const nav=e.tagName==='A'||e.matches('[role=tab]')||!!e.closest('nav,aside,[role=navigation],.sidebar,.top-nav');
      const submit=!nav&&(e.type==='submit'&&form||/^(?:(?:sign|log) ?(?:in|up)|register|save|create|update|submit|publish|post|add|search|send|登录|注册|新建|保存|发布|创建|提交)/i.test(text));
      const area=form||e.closest('dialog,[role=dialog],fieldset')||document;
      const related=submit&&(!form||e.type==='submit')?inputs.filter(f=>area.contains(f)&&(form||!f.form)&&(!/search|搜/i.test(fieldName(f))||/search|搜/i.test(text))):[];
      const names=related.map(f=>fieldName(f)||f.type||'正文');
      const scope=/^(refresh|view|edit|刷新|查看|编辑)$/i.test(text)?token(heading):'';
      const key=(related.length?'form':nav?'nav':'button')+':'+token(text)+':'+names.map(token).join('|')+scope;
      if(nodes.has(key))continue;
      const item={key,label:text,nav,form:!!related.length,inputs:names,fields:related.map(describe),auth:related.some(f=>f.type==='password'),
        shortable:related.some(f=>/title|标题/i.test(fieldName(f))&&!f.value&&f.minLength<=1),
        blocked:names.some((t,i)=>related[i].required&&related[i].tagName!=='SELECT'&&/\bid\b|userId|productId/i.test(t)&&!reference(t))};
      if(/verify|approve|^request$|^return$|^edit$|审核|批准|^编辑$/i.test(text)&&!nav){
        let scope=e.parentElement;
        for(let i=0;scope&&i<3;i++,scope=scope.parentElement){
          if(scope.innerText.includes(account(0))||scope.innerText.includes(marker(0))){item.owned=true;break}
        }
      }
      item.demoForm=item.auth&&/sign in|log in|登录/i.test(text)&&!!sampleLogin();
      item.assignable=related.some(f=>f.tagName==='SELECT'&&[...f.options].some(o=>o.text.includes(account(0))));
      if(/^cancel$|^取消$/i.test(text)&&!nav&&!form){
        const row=e.closest('tr,[role=row],article,[class*="-card"]');
        item.pendingOwned=!!row&&/pending|待处理/i.test(row.innerText)&&
          (row.innerText.includes(account(0))||row.innerText.includes(marker(0)));
      }
      nodes.set(key,{item,e,related});
      if(nodes.size>=65)break;
    }
    for(const f of inputs.filter(f=>f.tagName==='SELECT'&&!f.form)){
      const names=[...f.options].map(o=>o.text.trim());
      const workflow=names.some(n=>/^to ?do$/i.test(n))&&names.includes('In Progress')&&names.includes('Done');
      if(!workflow&&(!names.includes('Pending')||!names.some(n=>/^(Completed|Delivered)$/.test(n))))continue;
      const submit=candidates.find(e=>/^update status$/i.test(label(e))&&e.parentElement.contains(f));
      const row=f.closest('article,tr,.card,[role=row],[class*="-card"]');
      const own=!!row&&(row.innerText.includes(marker(0))||row.innerText.includes(account(0)));
      if(!submit&&!own)continue;
      for(const o of f.options){
        const state=o.text.trim();
        if(!/^(Pending|In Progress|Processing|Shipped|Delivered|Completed|Done)$/.test(state)||o.disabled)continue;
        const key='transition:'+state;
        nodes.set(key,{item:{key,label:'状态 → '+state,transition:state,selected:o.selected,owned:own,workflow},e:f,option:o,submit,related:[]});
      }
    }
    return {heading,items:[...nodes.values()].map(n=>n.item),invalid,demoLogin:inputs.some(i=>i.type==='password')&&/demo|演示/i.test(document.body.innerText),
      ...flags()};
  }
  function flags(){
    const text=document.body.innerText;
    return {awaiting:/pending verification|verification required|waiting for (?:admin )?approval|等待审核/i.test(text),
      markers:[0,1].map(n=>text.includes(marker(n)))};
  }
  function reference(t){
    for(const [k,id] of ids)if(k.length>=3&&t.toLowerCase().includes(k))return id;
  }
  function value(f,mode,actor){
    const t=fieldName(f);
    if(f.type==='password')return identity?.password||(demo?'GlassboxTest123!':'Paper'+rand+'!45');
    if(identity&&/username|用户名/i.test(t))return identity.user;
    if(/^(?:section|book name|section name)\b/i.test(t))return marker(0);
    if(/copies/i.test(t))return '1';
    if(f.type==='email'||/e-?mail|邮箱/i.test(t))return demo?'admin@example.test':person+'@example.com';
    if(f.type==='tel'||/phone|电话|手机/i.test(t))return '2025550136';
    if(f.type==='date')return new Date(Date.now()+86400000*7).toISOString().slice(0,10);
    if(f.type==='time')return f.min||'10:00';
    if(f.type==='datetime-local')return new Date(Date.now()+86400000*7).toISOString().slice(0,16);
    if(f.type==='url')return 'https://example.test/';
    if(/title|标题/i.test(t)&&mode==='short')return 'X';
    if(/title|标题/i.test(t)||mode==='edit'&&(f.value?.includes(marker(actor))||f.value==='X'&&f.type==='text'))return marker(actor)+(mode==='edit'?' revised':'');
    if(/\bid\b|userId|productId/i.test(t))return reference(t);
    if(f.type==='number'||/\b(price|stock|quantity|qty|amount)\b/i.test(t))return String(Math.min(f.max?+f.max:Infinity,Math.max(+f.min||0,/price/i.test(t)?12:2)));
    if(/address|地址/i.test(t))return '21 Garden Street';
    if(/zip|postal/i.test(t))return '10001';
    if(/city|城市/i.test(t))return 'Austin';
    if(/country|国家/i.test(t))return 'USA';
    if(/search|搜索/i.test(t))return 'Glassbox';
    if(/name|用户名|姓名/i.test(t))return person;
    if(/tag|标签/i.test(t))return 'testing';
    if(f.isContentEditable||f.tagName==='TEXTAREA'||/description|body|about/i.test(t))return mode==='edit'?'Revised glassbox sample':'A local example for a project walkthrough.';
    return mode==='edit'?'Glassbox revised':'Glassbox demo';
  }
  const canonical=v=>String(v).toLowerCase().replace(/[^a-z0-9]/g,'');
  function check(){
    if(!probe)return {};
    const {invalid,applied}=probe;
    probe=null;
    return {目标字段无效:invalid,已设置探测值:applied};
  }
  function witness(raw,reply=false){
    if(!probe?.test||typeof raw!=='string'||raw.length>100000)return {};
    const {test,expected}=probe;
    if(!test.field||expected==null)return {};
    try{
      const obj=JSON.parse(raw);
      const match=v=>v&&typeof v==='object'&&!Array.isArray(v)&&
        (!test.other||Object.entries(v).some(([k,x])=>canonical(k)===canonical(test.other)&&Number(x)===100))&&Object.entries(v).some(([k,x])=>
        canonical(k)===canonical(test.field)&&(typeof x==='string'||typeof x==='number')&&
        (test.length?String(x).length===expected.length:test.scale>1?Number(x)===Math.round(Number(expected)*test.scale):String(x)===expected));
      const seen=!!(match(obj)||match(obj?.data));
      return reply?{返回字段吻合:seen}:{提交字段吻合:seen};
    }catch{return {}}
  }
  async function act({key,mode,useDemo,actor=0,persona,test},interrupted=()=>false){
    probe=null;
    const node=nodes.get(key);
    if(!node||!node.e.isConnected||!visible(node.e))return false;
    let {e,related,option,submit}=node;
    person=account(actor);
    identity=node.item.demoForm?sampleLogin():identities[persona];
    demo=!!useDemo;
    if(option){
      e.value=option.value;
      e.dispatchEvent(new Event('change',{bubbles:true}));
      if(submit){
        await new Promise(resolve=>setTimeout(resolve,55));
        if(interrupted()||!submit.isConnected||!visible(submit))return false;
        submit.click();
      }
      return true;
    }
    for(let i=0;i<related.length;i++){
      if(!e.isConnected){
        // Controlled forms can remount on each change. Only continue on an
        // equivalent rendered form with the original field order.
        scene();
        const fresh=nodes.get(key);
        if(!fresh||fresh.related.length!==related.length)return false;
        ({e,related}=fresh);
      }
      const f=related[i];
      const target=test?.index===i;
      if(node.item.auth&&!f.required&&!/name|mail|password|user|phone|登录|姓名/i.test(fieldName(f))&&!['email','password'].includes(f.type))continue;
      if(test?.preserve?.includes(i))continue;
      if(f.type==='radio'||f.type==='checkbox'){if(f.required&&!f.checked)f.click();continue}
      if(f.tagName==='SELECT'){
        if(mode==='assign'){
          const owner=[...f.options].find(o=>!o.disabled&&o.text.includes(account(0)));
          if(owner){f.value=owner.value;f.dispatchEvent(new Event('change',{bubbles:true}));continue}
        }
        if(!target&&f.value&&!f.selectedOptions[0]?.disabled)continue;
        const choices=[...f.options].filter(o=>o.value&&!o.disabled);
        const option=target&&test.last?choices.at(-1):choices[0];
        if(!option)continue;
        f.value=option.value;
      }else{
        if(test?.pair!=null&&f.type==='text'&&i>Math.max(test.index,test.pair)){
          await new Promise(resolve=>setTimeout(resolve,45));
          if(interrupted())return false;
          if(f.value)continue;
        }
        const next=target&&test.empty?'':target&&test.length?'X'.repeat(Math.min(test.length,512)):
          target&&Number.isFinite(test.number)&&f.type==='number'?String(test.number):
          test?.pair===i&&f.type==='number'?'100':value(f,mode,actor);
        if(next==null||(!target&&!f.required&&next==='Glassbox demo'&&!f.value&&f.type==='text'&&related.some(g=>g.value)))continue;
        if(f.isContentEditable)f.textContent=next;
        else Object.getOwnPropertyDescriptor(f.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(f,next);
        f.dispatchEvent(new Event('input',{bubbles:true}));
      }
      f.dispatchEvent(new Event('change',{bubbles:true}));
    }
    await new Promise(resolve=>setTimeout(resolve,35));
    if(interrupted())return false;
    if(!e.isConnected){
      scene();
      const fresh=nodes.get(key);
      if(!fresh||fresh.related.length!==related.length)return false;
      ({e,related}=fresh);
    }
    if(test&&related[test.index]){
      const f=related[test.index];
      const expected=test.empty?'':test.length?'X'.repeat(Math.min(test.length,512)):Number.isFinite(test.number)?String(test.number):f.value;
      probe={test,expected,applied:f.value===expected,invalid:!!f.validity&&!f.validity.valid};
    }
    if(!e.isConnected||e.disabled)return false;
    e.scrollIntoView({block:'nearest'});
    e.click();
    return true;
  }
  return {scene,act,flags,check,witness};
}
