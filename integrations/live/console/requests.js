// Browser client supplied by Glassbox for services without an application UI.
const field=id=>document.getElementById(id);
const method=field('method'),path=field('endpoint'),payload=field('payload');
const status=field('status'),result=field('result'),route=field('route');
route.add(new Option('自定义请求',''));
routes.forEach((r,i)=>route.add(new Option(r.method+' '+r.path+'　'+r.label,String(i))));
field('total').textContent=routes.length+' 个接口';
route.onchange=()=>{
  const item=routes[route.value];if(!item)return;
  method.value=item.method;path.value=item.path;payload.value=item.example||'';
};
field('query').onsubmit=async e=>{
  e.preventDefault();
  const start=performance.now();
  status.className='';status.textContent='请求中…';field('send').disabled=true;
  try{
    if(!/^\/(?!\/)/.test(path.value)||/[{}]/.test(path.value))throw Error('请填写本地路径并替换路径参数。');
    const body=method.value==='GET'?null:payload.value.trim()||null;
    if(body)JSON.parse(body);
    const headers=body?{'Content-Type':'application/json'}:{};
    const response=await fetch(path.value,{method:method.value,headers,body});
    const raw=await response.text();
    status.className=response.ok?'ok':'bad';
    status.textContent='HTTP '+response.status+' · '+Math.round(performance.now()-start)+' ms';
    try{result.textContent=JSON.stringify(JSON.parse(raw),null,2)}
    catch{result.textContent=raw||'无返回内容'}
    result.scrollTop=0;
  }catch(err){status.textContent='请求未完成';status.className='bad';result.textContent=err.message}
  finally{field('send').disabled=false}
};
