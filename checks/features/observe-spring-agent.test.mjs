import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {delimiter,join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {existsSync,mkdirSync,mkdtempDisposableSync,readdirSync,readFileSync,writeFileSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {startMysql} from '../../core/observe-mysql.mjs';

// A standalone application: no project-specific test hooks or external services.
// Point GLASSBOX_SPRING_LIBS at an unpacked Boot MVC + JPA application's lib dir.
const source=String.raw`package notes;
import jakarta.persistence.*;
import org.springframework.boot.*;
import org.springframework.boot.autoconfigure.*;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
@SpringBootApplication
@RestController
public class Main {
    public static void main(String[] args) { SpringApplication.run(Main.class,args); }
    final Notes notes;
    public Main(Notes notes) { this.notes=notes; }
    @PostMapping("/save") public String save() {
        return notes.store(false);
    }
    @PostMapping("/undo") public String rollback() {
        return notes.store(true);
    }
    @GetMapping("/load") public String load() {
        return Long.toString(notes.count());
    }
}
@Entity
class Note {
    @Id @GeneratedValue(strategy=GenerationType.IDENTITY) Long id;
    String message;
}
interface NoteRepository extends JpaRepository<Note,Long> {}
@Service
class Notes {
    final NoteRepository repo;
    Notes(NoteRepository repo) { this.repo=repo; }
    @Transactional public String store(boolean undo) {
        Note note=new Note();
        note.message="PRIVATE";
        repo.save(note);
        if(undo)throw new IllegalStateException();
        return "ok";
    }
    public long count() {
        return repo.count();
    }
}
`;

test('Spring MVC + JPA：按请求记录项目路由、仓库调用与实际 MySQL 提交/回滚',async t=>{
  const {GLASSBOX_MYSQL_BIN:bin,GLASSBOX_SPRING_LIBS:libs,GLASSBOX_JAVA_HOME:jdk}=process.env;
  if(!bin||!libs||!jdk)return t.skip('需指定 MySQL 8 bin、Spring lib 目录和 JDK');
  using tmp=mkdtempDisposableSync(join(tmpdir(),'gb spring '));
  const root=tmp.path,classes=join(root,'agent'),app=join(root,'backend/src/main/java');
  const rel='backend/src/main/java/notes/Main.java';
  const cp=readdirSync(libs).filter(f=>f.endsWith('.jar')&&!/security|docker-compose/.test(f))
    .map(f=>join(libs,f)).join(delimiter);
  const jdkBin=exe=>join(jdk,'bin',exe+(process.platform==='win32'?'.exe':''));
  const run=(exe,...args)=>execFileSync(jdkBin(exe),args,{cwd:root,windowsHide:true,timeout:40000});
  const exported='--add-exports=java.base/jdk.internal.org.objectweb.asm=ALL-UNNAMED';
  mkdirSync(join(app,'notes'),{recursive:true});
  writeFileSync(join(root,rel),source);
  writeFileSync(join(root,'manifest.txt'),'Premain-Class: GlassboxAgent\n');
  run('javac',exported,'-encoding','UTF-8','-d',classes,fileURLToPath(new URL('../../core/GlassboxAgent.java',import.meta.url)));
  run('jar','cfm','agent.jar','manifest.txt','-C',classes,'.');
  run('javac','-proc:none','-g','-cp',cp,'-d',app,rel);
  const old=process.env.GLASSBOX_DATABASE;
  delete process.env.GLASSBOX_DATABASE;
  t.after(()=>{if(old)process.env.GLASSBOX_DATABASE=old});
  const db=await startMysql(root);
  const portFile=join(root,'port'),trace=join(root,'trace');
  const env={...process.env,...db.env,GLASSBOX_JAVA_PORT_FILE:portFile,GLASSBOX_JAVA_TRACE:trace,
    GLASSBOX_SOURCE_ROOT:root,GLASSBOX_CONTROL:'test-control',SERVER_ADDRESS:'127.0.0.1',SERVER_PORT:'0',
    SPRING_DATASOURCE_URL:'jdbc:mysql://127.0.0.1:'+db.env.GLASSBOX_MYSQL_PORT+'/'+db.env.GLASSBOX_MYSQL_DATABASE,
    SPRING_DATASOURCE_USERNAME:db.env.GLASSBOX_MYSQL_USER,SPRING_DATASOURCE_PASSWORD:db.env.GLASSBOX_MYSQL_PASSWORD,
    SPRING_JPA_HIBERNATE_DDL_AUTO:'create'};
  const child=spawn(jdkBin('java'),[exported,'-Xmx320m','-XX:TieredStopAtLevel=1','-javaagent:agent.jar',
    '-cp',app+delimiter+cp,'notes.Main'],{cwd:root,env,windowsHide:true,stdio:'ignore'});
  const done=once(child,'exit');
  try{
    const deadline=Date.now()+55000;
    while(!existsSync(portFile)&&child.exitCode===null&&Date.now()<deadline)await sleep(200);
    assert.ok(existsSync(portFile),'应用未启动');
    const base='http://127.0.0.1:'+readFileSync(portFile,'utf8');
    const send=id=>fetch(base+'/'+id,{method:id==='load'?'GET':'POST',signal:AbortSignal.timeout(15000),
      headers:{'x-glassbox-control':env.GLASSBOX_CONTROL,'x-glassbox-request':id}});
    assert.equal((await send('save')).status,200);
    assert.equal((await send('undo')).status,500);
    assert.equal(await (await send('load')).text(),'1');
    const raw=readFileSync(trace,'utf8');
    assert.doesNotMatch(raw,/PRIVATE|test-control/);
    const rows=raw.trim().split('\n').map(JSON.parse);
    const at=(id,kind,frag)=>rows.some(s=>s.id===id&&s.file===rel&&s.kind===kind&&
      source.split('\n')[s.line-1]?.includes(frag));
    assert.ok(at('save','route','return notes.store(false)'));
    assert.ok(at('save','backend','Note note=new Note()'));
    assert.ok(at('save','backend','repo.save(note)'));
    for(const [id,op] of [['save','INSERT'],['save','COMMIT'],['undo','ROLLBACK'],['load','SELECT']]){
      assert.ok(rows.some(s=>s.id===id&&s.op===op&&s.file===rel&&s.line>0),id+': '+op);
    }
    assert.ok(!rows.some(s=>s.id==='load'&&s.op==='INSERT'));
  }finally{
    child.kill();
    await done;
    await db.close();
  }
});
