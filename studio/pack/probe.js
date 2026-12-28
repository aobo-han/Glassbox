// Runtime for the compiler in integrations/instrument.mjs. Never enumerate
// arguments: reading properties can trigger getters and reactive subscriptions.
(()=>{
  let rows=[],dropped=0;
  const hidden=/password|secret|cookie|authorization|token|credential|密钥|密码/i;
  function describe(v){
    if(v===null)return 'null';
    if(v===undefined)return 'undefined';
    if(typeof v==='string')return v.slice(0,96)||'（空）';
    if(typeof v==='number'||typeof v==='boolean')return v;
    if(typeof v==='bigint')return String(v);
    if(Array.isArray(v))return '数组';
    return typeof v==='object'?'对象':typeof v;
  }
  const wording={
    'network-call':['调用请求方法','这是前端调用位置。实际发送、响应和 SQL 以对应请求序号的记录为准。'],
    render:['执行组件','已进入组件函数，不代表界面完成更新。'],
    handler:['执行回调','处理函数开始运行。'],
    call:['调用函数','进入函数体。'],
    state:['执行赋值','读取赋值表达式的返回值，不能单凭赋值断言页面已经变化。'],
    condition:['判断条件','这里记录的是条件表达式的实际值。'],
    read:['取得数据','当前语句读取了这个值。'],
    result:['返回结果','函数返回表达式的值。'],
    invoke:['执行调用','该调用已返回，异步操作可能仍未完成。']
  };
  function event(file,line,kind,name,v,keys){
    try{
      if(rows.length>=7000){dropped++;return v}
      const [verb,detail]=wording[kind]||['执行语句','已记录到实际执行。'];
      const values={};
      if(keys){
        for(let i=0;i<keys.length;i++){
          if(!hidden.test(keys[i]))values[keys[i]]=describe(v[i]);
        }
      }else if(!hidden.test(name))values[kind==='condition'?'条件值':'值']=describe(v);
      rows.push({file,line,kind,title:verb+' · '+name,detail,values});
    }catch{}
    return v;
  }
  const trace={reset(){rows=[];dropped=0},read(){return rows.slice()},get dropped(){return dropped}};
  Object.defineProperties(globalThis,{__gbEvent:{value:event},__gbTrace:{value:Object.freeze(trace)}});
})();
