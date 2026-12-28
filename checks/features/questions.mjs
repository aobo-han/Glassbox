// Frozen before evaluating the new engine. These are authored probes, not
// user transcripts. Check the selected entry AND source, not response wording.
import {createExplorer} from '../../core/explorer.mjs';

const dom=(labels,lines)=>({
  'index.html':labels.map((s,i)=>'<button id="b'+i+'">'+s+'</button>').join(''),
  'page.js':lines.join('\n')
});
const click=(i,body)=>"document.querySelector('#b"+i+"').onclick=()=>"+body+";";
const projects={
  personal:dom(['应用外观','临时记录','放进心愿单','打开'],[
    "const initial=localStorage.getItem('theme');",
    click(0,"localStorage.setItem('theme','dark')"),
    click(1,"sessionStorage.setItem('draft','1')"),
    click(2,"localStorage.setItem('bookmark','yes')"),
    click(3,"alert('欢迎')"),
    "const last=sessionStorage.getItem('draft');",
    "const decoy=sessionStorage.getItem('theme');"
  ]),
  shop:dom(['加入购物袋','搜索商品','创建账户','登入'],[
    click(0,"localStorage.setItem('basket','1')"),
    click(1,'filterProducts()'),click(2,'register()'),click(3,'signIn()'),
    'function filterProducts(){}','function register(){}','function signIn(){}'
  ]),
  reports:dom(['保存报表草稿','保存通知草稿','同步日历','同步日历'],[
    click(0,"localStorage.setItem('draftA','x')"),click(1,"localStorage.setItem('draftB','y')"),
    click(2,"alert('A')"),click(3,"alert('B')")
  ]),
  console:{'score.cpp':'int decide(int x){\n  if(x<80)return 0;\n  return 1;\n}\nint main(){\n  int n; std::cin>>n;\n  std::cout<<"录取结果 "<<decide(n);\n}'}
};
// Expected: one-based entry line, set of candidate entry lines, or no binding.
// Optional field 4 is the active entry line, field 5 required evidence lines.
const probes=[
  ['personal','应用外观怎么实现的？',2],
  ['personal','深色配色为什么刷新后消失？',2,null,[1,2]],
  ['personal','打开后夜间主题又变回去了',2],
  ['personal','我写到一半的内容怎么重开就丢了？',3,null,[3,6]],
  ['personal','书签为什么在第二次打开后没记住？',4],
  ['personal','星标为什么重启后没了？',4],
  ['personal','从哪里读回？',2,2,[1]],
  ['personal','那写入位置呢？',3,3,[3]],
  ['personal','那草稿刷新以后丢了呢？',3,2],
  ['personal','再查一下配色为什么没记住',2,4],
  ['personal','书签丢了是在哪里保存的？',4,3],
  ['personal','火星天气预报怎么不更新了？',null],
  ['personal','导出海报刷新后怎么没了？',null],
  ['shop','加入购物袋在哪里？',1],
  ['shop','加购的东西重开还在吗？',1],
  ['shop','筛选在哪里做的？',2],
  ['shop','注册用户走的是哪段代码？',3],
  ['shop','密码输完为什么登不进去？',4],
  ['shop','换个问题，为什么筛选没反应？',2,3],
  ['shop','那登录口令呢？',4,1],
  ['shop','哪里可以充值话费？',null],
  ['shop','搜索商品和创建账户分别在哪？',[2,3]],
  ['reports','草稿为什么重开后丢失？',[1,2]],
  ['reports','保存通知草稿在哪里？',2],
  ['reports','同步日历',[3,4]],
  ['reports','月球轨道的计算结果为什么不对？',null],
  ['console','录取结果在哪里？',5,null,[7]],
  ['console','decide 的关键判断是什么？',1,1,[2]],
  ['console','谁调用它？',1,1,[7]],
  ['console','每次实际退出码是多少？',5,5,[],{kind:'native',text:'A 退出码 0；B 退出码 7',sites:[],threads:[]}],
  ['shop','刚才通过了几个测试？',2,2,[],{kind:'node',text:'项目测试实测：3 通过，1 失败，0 跳过。',sites:[],threads:[]}],
  ['personal','这次刷新对照有什么区别？',2,2,[],{kind:'browser',text:'移除后恢复了默认颜色',experiment:{kind:'reload'},sites:[],others:[]}]
];

export function measure(make=createExplorer){
  const samples=Object.fromEntries(Object.entries(projects).map(([name,sources])=>[name,make({sources})]));
  return probes.map(([project,q,expected,context,lines=[],record])=>{
    const ex=samples[project];
    const root=f=>f.groups[0].items[0].focus;
    const at=id=>id&&root(ex.features.find(f=>f.id===id));
    const id=context?ex.features.find(f=>root(f)===context)?.id:undefined;
    if(context&&!id)throw Error('Missing test entry for '+q);
    const reply=ex.answer(q,id,undefined,record);
    const actual=at(reply.featureId)??null;
    const candidates=[...new Set(reply.sites.map(s=>at(s.featureId)).filter(Boolean))].sort();
    const selected=Array.isArray(expected)?!actual&&candidates.join()===expected.join():expected===actual;
    const grounded=lines.every(n=>reply.sites.some(s=>s.line===n))&&
      !(project==='personal'&&expected===2&&reply.sites.some(s=>s.line===7))&&
      (!record||reply.text.includes(record.text));
    return {project,q,expected,actual,candidates,grounded,pass:selected&&grounded,
      group:record?'实测':Array.isArray(expected)?'歧义':context?'追问':expected?'定位':'无对应项'};
  });
}
