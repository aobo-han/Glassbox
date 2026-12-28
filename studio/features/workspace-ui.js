import {make,btn} from './shell.js';

const time=t=>t>=1000?(t/1000).toFixed(2)+' s':Math.round(t*10)/10+' ms';
function stats(run){
  const passed=run.cases.filter(c=>c.status==='pass').length;
  const failed=run.cases.filter(c=>c.status==='fail').length;
  const skipped=run.cases.length-passed-failed;
  return {passed,failed,skipped,total:run.cases.length};
}
export function workspaceBar(level,s,run,show){
  const data=s.execution;
  if(s.pending){
    level.append(make('span','status','正在运行 '+s.workspace.files.length+' 个测试文件，采集进程和 Worker…'));
    return;
  }
  if(s.testError)level.append(make('span','warn',s.testError));
  if(data){
    const {passed,failed,skipped,total}=stats(data);
    btn(level,failed?'warn':'link',passed+'/'+total+' 通过 · '+failed+' 失败'+(skipped?' · '+skipped+' 跳过':'')+' · '+time(data.duration),show);
    if(data.finished)level.append(make('span','status',new Date(data.finished).toLocaleTimeString('zh-CN',{hour12:false})+' 实测'));
  }else if(!s.testError){
    btn(level,'link','Node.js · '+s.workspace.files.length+' 个测试文件',show);
  }
  const b=btn(level,'action',data?'重新运行测试':'运行测试',run);
  b.id='gr-workspace-run';
  b.title='在绑定的本机目录中运行 node --test';
}

function sourceStart(s,file){
  return Math.max(1,s.project.sources[file]?.split('\n').findIndex(l=>l.trim())+1||1);
}

function cases(panel,s,source){
  const data=s.execution;
  const list=make('div','test-list');
  const failed=file=>data?.cases.some(c=>c.file===file&&c.status==='fail');
  const files=[...new Set([...s.workspace.files,...(data?.cases.map(r=>r.file)||[])])];
  files.sort((a,b)=>Number(failed(b))-Number(failed(a)));
  for(const [index,file] of files.entries()){
    const rows=data?.cases.filter(r=>r.file===file)||[];
    const details=make('details'),summary=make('summary');
    const lane=data?.lanes.find(l=>!l.threadId&&l.file===file);
    const first=rows[0]?.line||sourceStart(s,file);
    if(!data){
      btn(list,'spec-source',file+' ↗',()=>source(file,first,true));
      continue;
    }
    details.open=failed(file)||index===0||s.item?.file===file;
    const desc=failed(file)?rows.filter(r=>r.status==='fail').length+' 失败':rows.filter(r=>r.ok).length+'/'+rows.length+' 通过';
    summary.append(make('strong','',file),make('span',failed(file)?'warn':'',desc),
      make('small','status',lane?time(lane.end-lane.start):''));
    details.append(summary);
    for(const row of rows){
      const b=btn(details,'case-row '+row.status,'',()=>source(file,row.line,true));
      b.append(make('span','',{pass:'通过',skip:'跳过',fail:'失败'}[row.status]),make('span','',row.label),
        make('small','status',time(row.duration)),make('code','','L'+row.line+' ↗'));
      if(row.error)b.append(make('small','warn',row.error));
    }
    list.append(details);
  }
  panel.append(list);
}

export function workspacePanel(panel,s,source){
  const graph=s.view==='threads',data=s.execution;
  const strip=make('div','strip');
  strip.append(make('strong','',graph?'线程图 · 测试运行':'项目测试 · node --test'));
  panel.append(strip);
  if(graph){
    if(!data){
      panel.append(make('div','padded',s.pending?'正在采集运行区间…':'运行测试后可查看主线程和 Worker 的实测时间线。'));
      return;
    }
    timeline(panel,strip,data,source);
  }else{
    strip.append(make('span','status',s.workspace.files.length+' 个测试文件 · '+s.project.version.slice(0,8)));
    cases(panel,s,source);
  }
}

export function workspaceEvidence(s){
  const r=s.execution;
  const related=r.cases.filter(row=>row.status==='fail'||row.file===s.item?.file);
  return [{范围:'整份工程的 Node.js 测试，不代表单个功能覆盖率',...stats(r),
    工作线程:r.lanes.filter(l=>l.threadId>0).length},...related.slice(0,6).map(({file,line,label,status})=>({file,line,label,status}))];
}

function timeline(panel,strip,data,source){
  const processes=data.lanes.filter(row=>row.threadId===0);
  const workers=data.lanes.length-processes.length;
  strip.append(make('span','status',processes.length+' 个进程 · '+workers+' 个 Worker · 区间为观测时长，非 CPU 占用'));
  const box=make('div','thread-table');
  const filter=make('select');
  filter.setAttribute('aria-label','筛选测试进程');
  filter.add(new Option('全部进程','all'));
  if(workers)filter.add(new Option('有 Worker 的进程','workers',false,processes.length>8));
  for(const row of processes)filter.add(new Option(row.file,String(row.pid)));
  strip.append(filter);panel.append(box);
  function draw(){
    const selected=filter.value;
    const withWorker=new Set(data.lanes.filter(l=>l.threadId).map(l=>l.pid));
    const lanes=data.lanes.filter(l=>selected==='all'||(selected==='workers'?withWorker.has(l.pid):String(l.pid)===selected));
    const start=selected==='all'?0:Math.min(...lanes.map(l=>l.start));
    const end=selected==='all'?data.duration:Math.max(...lanes.map(l=>l.end));
    const span=Math.max(end-start,0.01);
    const header=make('div','axis'),ticks=make('div','ticks');
    for(let i=0;i<=4;i++)ticks.append(make('span','',time(start+span*i/4)));
    header.append(make('span','','进程 / 线程'),make('span','','测试文件 / 创建位置'),ticks,make('span','','观测时长'));
    box.replaceChildren(header);
    for(const row of lanes){
      const worker=row.threadId>0;
      const site=row.site||data.cases.find(c=>c.file===row.file);
      const url=site?site.file+':'+site.line:row.file;
      const name=worker?'Worker '+row.threadId:'主线程';
      const b=btn(box,'thread-row '+(worker?'worker':'main-thread'),'',()=>site&&source(site.file,site.line,true));
      b.disabled=!site;
      b.title=row.file+' · '+time(row.start)+' → '+time(row.end)+(site?' · 打开 '+url:'');
      const track=make('span','track'),bar=make('span','period');
      bar.style.left=(row.start-start)/span*100+'%';
      bar.style.width=(row.end-row.start)/span*100+'%';
      track.append(bar);
      const label=make('span','',name);
      label.prepend(make('code','',row.pid+' '));
      b.append(label,make('code','origin',url),track,make('code','',time(row.end-row.start)));
    }
  }
  filter.onchange=draw;draw();
}
