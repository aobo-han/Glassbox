# 隔离 SQL 引擎

运行环境：Windows x64、Node.js 20+、npm。安装只写入本项目的依赖目录及 `.workbench/engines`。MySQL 由固定版本的下载器从 Oracle CDN 获取，PostgreSQL 16.16 来自锁定的 npm 二进制包。无需 Docker 或系统数据库服务。

```powershell
./integrations/sql/install.ps1
node integrations/sql/smoke.mjs
```

安装可能需要访问 npm 和 Oracle CDN。脚本在自身进程内临时设置下载目录。运行验证会启动真实的本地数据库，并并发创建三个隔离库，执行 SQL，独立回读，随后删除库及账号。

```js
import {provision} from './integrations/sql/database.mjs';
const db = await provision('postgresql', [
  {table:'tasks', key:'id', field:'status', enum:['done']}
]);
try {
  await db.executeFile('schema.sql');
  console.log(await db.snapshot());
  // db.host / port / user / password / database / url 可供应用连接。
} finally {
  await db.close();
}
```

`engine` 为 `postgresql` 或 `mysql`。每个 Node 进程按需启动专用引擎，同一进程内多个供应实例共用引擎，各自创建随机账号和数据库。只监听 127.0.0.1，使用随机端口和密码；最后一个实例关闭后，引擎短暂空闲即停止并清理自己的运行目录。应用应在结束时调用 `close()`。异常终止可能遗留 `.workbench/engines/runs` 下的专用运行目录；确认对应进程已退出后可手动清理。

快照通过独立连接读取表行数；仅对显式 watch 的单列主键整数记录读取整数或允许列表中的短字符串。敏感字段名称会被过滤。SQL 文件作为数据库原生 SQL 执行，不支持客户端专用命令（例如 psql 的反斜线命令或 mysql 的 DELIMITER）。
