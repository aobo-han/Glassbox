# 用 VS Code、命令行和桌面助手探索项目

下文介绍 **0.4.0 本地预览版，尚未发布**。从功能名、按钮文字或函数入手，按位置核对源码；有适合运行的项目时，先预测，再查看实测结果。

## 安装本地预览版

用 Node.js 24，在 Git 检出的仓库根目录执行。只试用终端时可以直接运行 `node cli.mjs explore .`，也可以把 `.` 换成自己的项目目录。

**VS Code 桌面版 1.96 及以上**：从源码构建后，在「扩展 → ⋯ → 从 VSIX 安装…」选 `dist/Glassbox-Code.vsix`。有本地包时可直接安装。

```sh
npm ci
npm ci --prefix integrations
npm ci --prefix plugins/vscode --ignore-scripts
npm run build:vscode
```

**CLI**：构建后安装本机生成的包。

```sh
npm ci
npm run build:cli
npm install -g ./dist/glassbox-research-0.4.0.tgz
```

## 从功能找到代码

在 VS Code 打开受信任的本机工程文件夹，点活动栏的 **Glassbox**。也可以在该目录的终端中输入 `glassbox`，或者从其他位置运行 `glassbox explore ./项目目录`。

| 想做什么 | VS Code 功能目录 | 终端连续探索 |
| --- | --- | --- |
| 找到功能 | 搜索功能、函数或文件，点一项 | `/保存` 搜索，输入编号打开，`n` / `p` 翻页 |
| 定位依据 | 展开分组，点文件位置 | 输入编号或 `文件:行号`，当前文件可用 `:行号`；`[` / `]` 前后读 |
| 问“谁用到了它？” | 输入问题，点「查找依据」 | 直接输入问题再回车 |
| 看关联 | 展开「查看结构」 | `s` |
| 返回或更新 | 点「返回」「功能目录」或「刷新目录」 | `b` 返回，`m` 回目录，`u` 刷新，`?` 帮助，`q` 退出 |
| 查看历史 | 点「探索记录」，选择问题 | `l` 列出记录，输入编号或 `r 2` 查看 |

目录问答在本机查找，不需要模型。能识别的入口包括部分 JavaScript 事件、接口和 C/C++ 函数。只记得终端出现过的提示时，试试搜索 `cout`、`printf` 或 `puts` 里直接写出的文字。

**只记得现象也可以问。** 在功能目录直接描述“夜间模式怎么一刷新又变亮了？”或“翻到了第三步，下次打开为什么回到了第二步？”。两端会在已识别的入口中匹配页面文字、相关代码和可定位的存储操作。候选相近时会列出依据让你选择。入口和同名存储键只是线索，不能证明数据已成功写入；没有足够依据时可再补充页面上的词。查看候选不会启动项目。

同名、宏、重载、指针和动态调用都可能影响索引。结构中的连线表示源码关联，不能据此断定某次操作实际经过了哪段代码。[用 Glassbox 自己试一次](../README.md#用一个例子试试)

## 观察没有行为测试的前端

在项目目录输入 `glassbox explore`，用 `/按钮文字` 搜索并输入编号，按 `v` 或输入 `v 我的预测`，确认「运行」。在 VS Code 选中同一功能，展开「观察实际运行」→「自动点击并观察…」，预测可留空。运行后可追问「什么状态变了？」「实际调用了哪些函数？」。输入 `o` 或展开其他执行位置查看次要回调。

例如打开猫猫 Web 前端，搜索「注册账号」。观察时不需要项目专用脚本。两次点击分别使用原始与带源码观察点的内存构建，各用全新的浏览器环境。比对点击前和点击后 500 毫秒的页面文字、控件、路径、存储项数和请求尝试。结果不一致时不展示未核实的调用路径。记录的顺序是点击后首次观测的顺序，不是因果证明。

支持带 index.html 的普通 JS 页面，以及已装项目依赖、有本地 esbuild 或 Vite 的常见 React JSX/TSX 前端。需 Node.js 24 及本机 Chromium、Chrome 或 Edge，也可以设置 `BROWSER_EXE`。构建使用本机项目依赖，不启动项目服务、不读 .env，不加载定制的 Vite 配置。页面不联网；只选择首页已显示、可唯一定位的按钮，不提交登录凭据。依赖自定义插件、登录态、远程数据或更长延时的流程可能无法观察。只在确认信任项目及构建依赖后运行。

## 连续观察：从页面到数据库

打开包含前后端的**工程根目录**，在功能目录点「连续观察…」，或在 `glassbox explore .` 中输入 `f`、确认 `run`。每一步从当前页面选择控件，填写测试账号、提交、进入详情、操作按钮，再选择「刷新页面」。浏览器和后端在这段时间内保持运行。没有预写步骤，也不会自动重复提交写请求。

每一步显示前端发起请求的调用位置、方法、路径、响应码和后端实际进入的路由。浏览器用源码映射找回打包前的位置；中间件、其他请求可在「其他执行位置」查看。选中位置能跳到源码，输入「第 4 步前端怎么发请求」「刷新后数据库怎么读写」可按步骤或层次查找。终端输入 `b` 或点击「结束观察」后可以保存进度。恢复只读回报告，不重放表单和请求。

**如何判断刷新后还在？** 看写入是否提交、另一条数据库连接是否读到变化、刷新后是否真的重新查询、返回的状态和页面是否一致。仅出现 INSERT 或 HTTP 200 都不够。独立回读每次最多比较 12 张表，超过 2,000 行只比较总数；它反映表的净变化，不能单凭行数判断是哪一条记录。

邮箱、双密码并带可选姓名的注册表单可选「注册临时账户」。账号仅在当次会话中供登录使用。下拉框可以按选项选择；同页复选框有唯一标签或相邻标题时，会比较操作前后和刷新后的勾选状态。若写入接口返回带 `id` 的 JSON 对象，后续读取同一集合的 JSON 数组时会比对最近一次写入响应的 ID，标出唯一匹配和常见状态值。只读到同表而没有匹配结果时，不推断是同一条记录。

### 准备运行环境

使用 Node.js 24，先安装项目自身依赖和本机浏览器。前端支持可唯一识别的普通 HTML/JS、常见 JSX/TSX 或 Vite + Vue 3（含 pnpm 工作区）。多个入口时，可显式指定网页。Vue 使用项目安装的 Vite 与 @vitejs/plugin-vue，不执行自定义 Vite 配置。观察的是浏览器里的网页，不是小程序模拟器。

- **FastAPI/Starlette + SQLite**：识别 Python 模块级应用。后端需要从 `DATABASE_URL` 读取 SQLite 地址。优先使用后端或根目录的 `.venv`，然后查找 PATH 上的 Python。能自行建表时可以从空库开始。
- **Spring Boot + MySQL 8**：识别单个包含 `@SpringBootApplication`、Maven pom.xml 和 MySQL 驱动的可独立编译模块。支持 Jakarta Servlet、内嵌 Tomcat、同步 Spring MVC 与 Connector/J；已验证 JPA/Hibernate。启动时在临时副本编译，可能下载 Maven 依赖并执行构建插件。启动独立 MySQL 并覆盖标准 Spring 数据源，观察 Controller、Service、仓库调用、JDBC 读写和事务。请使用项目的建表机制或提供单库 SQL。Gradle、多模块聚合构建、WebFlux 和跨线程后台任务不在此范围。
- **NestJS + mysql2 / TypeORM + MySQL 8**：识别声明 @nestjs/core 和 mysql2 的 CommonJS 包及其 main.ts / src/main.ts 入口，使用工程安装的 TypeScript 编译。为每次会话启动独立的本机 MySQL，生成临时库、账号和端口；向后端注入 `DATABASE_URL` 和常见的 DB_* / MYSQL_* 参数。初始化、迁移、启动期间显示进度。对普通带主键的 InnoDB 表，用请求前的一致性快照和提交后的独立回读比较。没有主键或超过 2,000 行时只比较数量，不能由此认定内容未变。

有依赖或测试数据时，在启动 CLI 或 VS Code 的环境中设置下列可选变量，文件使用绝对路径。更改后需重启 VS Code 使其继承环境。

| 变量 | 用途 |
| --- | --- |
| `GLASSBOX_PYTHON` | 已安装后端依赖的 Python 解释器 |
| `GLASSBOX_WEB_ENTRY` | 可选，网页 index.html 相对于工程根的路径，以 / 分隔 |
| `GLASSBOX_DATABASE` | SQLite 测试库（只读复制），或导入临时 MySQL 的单库 .sql 测试文件 |
| `GLASSBOX_MYSQL_BIN` | 同时包含 mysqld 和 mysql 的 MySQL 8 bin 目录，未设置时查 PATH |
| `GLASSBOX_JAVA_HOME` / `GLASSBOX_MAVEN_HOME` | Spring 所需 JDK 17 或 21 和 Maven 3.9 的安装目录。也可从 JAVA_HOME、MAVEN_HOME、M2_HOME 或 PATH 识别 |
| `GLASSBOX_MAVEN_SETTINGS` | Maven 配置文件绝对路径；默认使用 Maven Central |
| `GLASSBOX_SETUP` | Nest 初始化时依次使用后端 package.json 已声明的脚本名，逗号分隔。默认空库会识别 db:migrate。仅接受 node、tsx、ts-node 加单一源码文件，不执行 shell 命令或脚本钩子。确认前显示名称 |
| `GLASSBOX_FLOW_ENV` | 单独准备的测试环境文件，格式为每行 `KEY=value`。可以配置后端需要的测试参数；不会自动读取项目的 .env |
| `GLASSBOX_LOGIN` 和 `GLASSBOX_PASSWORD` | 可放入上述文件。出现用户名、密码、提交按钮的表单时，可选择「使用临时账户登录」。账号需要已存在或由项目启动时创建 |

例如在已有迁移与测试账号初始化入口的工程里，可用 `GLASSBOX_SETUP=db:migrate,admin:bootstrap`。如果工程校验浏览器 Origin，给应用的测试来源白名单配置 `http://127.0.0.1:43192`。在连续观察中用 `/关键词` 或侧栏筛选操作，填写有唯一标签的普通文本字段、提交并刷新。记录显示 JSON 请求和响应是否包含输入值，以及刷新后的字段是否一致。密码或登录表单不会参与比对。

在本机执行可信工程。浏览器拦截网络，同源 fetch/XHR 和前端源码中唯一可识别的 localhost 或 127.0.0.1 API 地址只转到本次临时后端，不连接地址中原有的服务。其他来源会被阻断。后端与构建工具在本机运行，这不是系统沙箱。使用专用测试数据和测试账号。观察不保存请求体、响应正文、密码、令牌或 SQL 参数；界面文字、路径、布尔字段、常见状态值和表名可能出现在记录中。

暂不覆盖跨域 API、外部登录、WebSocket、长连接、自定义构建插件、依赖未复制资源的后端或其他数据库。观察使用本地串行请求，等待请求结束和至少 400 毫秒空闲；迟到的任务可能不在本步记录中。它不测量生产延迟或并发行为。

## 验证预测

先保存工程文件。打开「验证预测」或在终端输入 `v`，看清将要执行的内容。填写预测后，点「检查并确认运行…」再确认，或在终端输入「运行」。只验证可信项目：程序和测试使用当前账户的权限，临时目录不是安全沙箱。

- **C/C++**：需要 PATH 中有 GCC 的 `gcc` 或 `g++`。只编译一个包含 `main` 的源文件及其头文件，不读取构建脚本；有多个入口时先选一个。程序在临时目录中运行两次，比对标准输出、错误输出和退出码。能取得并匹配 `gcov` 报告时还显示行和分支计数，计数不表示执行顺序。
- **Node.js**：需要 PATH 中有 Node.js 24。在原工程中识别直接引用 `node:test` 的 `*.test.js`、`*.test.mjs` 和 `*.test.cjs`，最多 100 个文件。顶层测试标题包含功能名时，默认运行匹配文件中的所有用例；没有匹配时预览全量范围。可输入 `v all` 或在插件确认框里选运行全部。标题匹配不证明功能被执行。输入 `e` 回看结果、`o` 查看同次运行的其他用例、`t` 看线程；侧栏可展开「其他测试」「查看执行过程」。

### 用 Glassbox 的“保存探索”做一次对照

打开本仓库，在目录里直接问「点了保存探索之后，数据保存到了哪里？」。追问「这个功能是怎么实现的？」看调用行和定义。进入存储函数，再问「谁调用它？」和「重开后从哪里读回来？」。

预测「只切换步骤而不保存，重开后会回到哪一步？」。在已安装项目依赖和浏览器的环境中运行验证，比较两组关闭前的位置、事务次数和重开读回的位置。点实测条目回到对应源码。用 `w` 或「保存进度」记下问题和结果，另一端用 `r` 或「继续上次探索」接着看。此进度与 Web 里被观察的记录分开保存。

项目可在 Node 测试中用 `t.diagnostic('glassbox: ' + JSON.stringify({file, line, label}))` 报告观察。用工程相对路径、从 1 开始的行号和实际断言过的结果；只有通过的用例、当前快照中存在的位置才会显示。示例见 [保存探索测试](../checks/self/storage.test.mjs)。

### 用两组输入试一次

在空目录里新建 `main.cpp`，保存以下代码，再用任一入口打开这个目录：

```cpp
#include <iostream>

int grade(int score) {
  if (score < 0) return -1;
  if (score >= 60) return 1;
  return 0;
}

int main() {
  int score;
  if (!(std::cin >> score)) return 2;
  int pass = grade(score);
  return pass ? 0 : 1;
}
```

选择 `main`，分别输入 `59` 和 `60`，先猜退出码是否相同，再核对结果。终端中可用 `\n` 表示输入中的换行。

第二次换成 `-1` 和 `60`。退出码相同，经过的判断也一样吗？如果有 `gcov` 行计数，点开有差异的行，再对照 `main` 的最后一行，看看哪些不同的返回值在条件里都算真。

## 保存和继续

在功能目录点「保存进度」，或在终端的源码、问答或验证结果页输入 `w`。每次新增一条，旧版单条进度也可以读。两端按工程目录共享本机记录，默认在 `~/.glassbox/explorations`，可含位置、问题、预测、输入、程序输出及所引用文件的内容指纹。它与 Web 工作台的浏览器快照分开存储。

| 操作 | VS Code | CLI |
| --- | --- | --- |
| 查看最新一条 | 继续上次探索 / 查看上次记录 | `r` |
| 选择或检索 | 展开「探索记录」，筛选后点一条 | `l` 看全部，`l 进度` 按标题、问题或状态筛选；输入编号，或用 `r 2` 打开当前列表第 2 条 |
| 关联回看 | 勾选只看当前或最新记录及关联 | `l @2` 查看列表第 2 条及其关联；`l` 取消筛选 |
| 删除 | 单条「删除…」或「清除全部记录…」 | `d 2` 删除当前列表第 2 条；`d` 删除最新一条；`d all` 删除全部。都需确认 |

关联表示记录引用了相同的入口文件或证据文件，不代表两次执行相同。另一端刚保存后，可重新打开列表刷新。查看记录不会自动运行项目、重放请求或重发输入。

**源码改过之后**，先刷新目录（CLI 输入 `u`），再看历史。若引用文件未变，可继续对照位置，旧结果仍标为历史。相关文件变化、被删除或旧版缺少引用范围时，原行号失效，只显示旧问题和报告文字。若能按文件、名称和类型唯一找到当前入口，会提供新版候选；否则请重新选择。点「准备复验」或按 `v`，重新核对范围、输入预测并确认。连续观察需用 `f` 或「连续观察…」重新操作。另存当前问题不会把历史结果当成新实测。

判断范围包括已索引的功能位置、问答引用、实测与测试位置、能解析的本地 JS 模块引用和 C/C++ 本地头文件。动态依赖、环境变量、数据库、外部服务等变化可能无法识别。引用未变不能保证运行结果不变。

## 细读 C/C++ 函数

把光标放入函数或选中几行，右键 **用 Glassbox 讲解**。点步骤定位源码，点「查看」进入候选定义，再点「← 返回」回到调用行或原选区。「跟随光标」会在停稳后更新讲解，输入问题和「检查我的理解」会暂停跟随。编辑后点「读取光标位置」重新读取。受限工作区只读当前文件，不能发送给模型。

只有这个讲解视图提供可选的模型追问。先看「分享预览」中的文件名和代码，确认后可「复制材料」或主动选用 VS Code 聊天模型。选区按行读取，部分敏感行和长行可能省略。继续发送会附上最近四轮问答。移动光标不会发送材料。

终端也可单次查询，无需启动连续探索：

```sh
glassbox features .
glassbox explain
glassbox explain main.cpp:5
glassbox explain . grade
```

不带路径的 `glassbox features` 展示内置「拾页」示例。单次命令可加 `--json`；遇到同名或同一行多个定义时，可按候选 ID 指定函数。静态讲解不会运行程序。

## 已发布的旧版

GitHub 的 [v0.3.0 VSIX](https://github.com/aobo-han/Glassbox/releases/download/v0.3.0/Glassbox-Code.vsix)、[v0.3.0 CLI](https://github.com/aobo-han/Glassbox/releases/download/v0.3.0/glassbox-research-0.3.0.tgz) 和 [v0.3.0 体验包](https://github.com/aobo-han/Glassbox/releases/download/v0.3.0/Glassbox-0.3.0.zip) 提供 C/C++ 静态阅读，不含 0.4.0 的连续探索、运行验证和共享进度。

旧体验包的 `example/main.cpp` 把分数写成常量 `59`，不读取标准输入。可在 `example` 下运行 `glassbox explain grade.hpp:3`，核对调用者怎样使用返回值；要试两组标准输入，请使用上面的预览版示例。

## 在桌面助手里读代码

**以下是 0.4.0 本地预览包的用法。** 有包可直接安装；从仓库构建时先执行 `npm ci`、`npm ci --prefix integrations`，再执行 `npm run build:desktop`。使用仓库作为本地市场前同样要先构建，运行文件在构建时生成。GitHub 上的 [v0.2.0 桌面插件](https://github.com/aobo-han/Glassbox/releases/tag/v0.2.0) 仍是旧版，不带 0.4 探索引擎。

两款助手都需要本地项目、Node.js 24+ 和会话调用本地工具的权限。安装包已含探索脚本和浏览器驱动，不需要在自己的项目安装 Glassbox。没有本地工具权限时，助手仍可按已有权限阅读源码，无法运行验证或存取探索记录。对话由宿主处理，提供给助手的源码、问题和返回内容受宿主的模型及权限设置约束。

### DeepSeek Harness

在「插件 → 添加插件」粘贴 `dist/dsh-plugin-glassbox-0.4.0.tgz` 的完整路径，点「安装 → 立即启用」。打开项目对话，点「探索 → 从现象找代码」，也可以预览源码文件后选「讲解这个文件」。菜单只填入草稿，检查、补充后再发送。也可直接输入 `/glassbox` 加问题。[详细说明](../plugins/harness/README.md)

### Codex

完整解压 `dist/Glassbox-Codex.zip`，保留解压目录。双击「安装 Codex 插件.html」，点「在 Codex 中查看插件」，在应用内安装。没有跳转时按安装页的本地市场说明操作，保留隐藏的 `.agents` 文件夹。

回到自己的项目，新建本地对话，输入 `@` 并搜索 **Glassbox**。要看指定文件，可以附上文件或说明相对路径与行号。

[Codex 插件目录](https://developers.openai.com/plugins/build/plugins) · [本地插件链接](https://learn.chatgpt.com/docs/app/commands) · [离线阅读与单项目技能](Glassbox-Defense.md)

### 试一次跨端探索

1. 在有收藏功能的本地项目问「我的书签怎么刷新就没了？帮我找写入和读回的位置」。先核对文件和行号。如果有多个可能的功能，进一步说明看到的文字。
2. 说「保存这个问题和位置」。同一台电脑、同一用户、同一项目根目录下，在另一款助手、VS Code 或 CLI 打开探索记录。记录按目录区分，不会在不同设备或项目副本间自动同步。
3. 说「只看验证计划」，检查将运行的测试、程序或页面。支持的范围包括 Node 测试、GCC 双输入对照和浏览器单次点击。只在信任项目且了解运行范围时确认。要保留结果，在确认时一并说「验证后保存这次实测」。验证过程中项目可能产生副作用；记录写入失败时可先读回本次输出，无需重跑。
4. 之后可以追问「这次点击实际经过哪里？」或「两组输入的退出码分别是多少？」。引用文件变更后请重新查找，旧位置不能直接当作新版证据。需要多次交互时，请在 VS Code 或 CLI 中[连续观察](#连续观察从页面到数据库)，保存后可在助手里回看。

## 从源码验证

按 [README](../README.md#从源码构建和验证) 安装依赖并构建。桌面助手共用 [技能模板](../integrations/defense/desktop.md) 和 [本地探索入口](../integrations/defense/explore.mjs)。单项目离线版仍使用独立的只读技能。

- `npm run build:preview`：从当前检出重建两个安装包，再组装体验包并核对版本、文件和 SHA256。新增运行模块需先纳入 Git。清单为 `dist/Glassbox-0.4.0.sha256`，可在构建目录用 `npm run verify:preview` 复核。

- `npm run build:desktop`：同步两份技能、构建探索引擎、观察程序及两个桌面包，生成 `dist/Glassbox-Desktop-0.4.0.sha256`。
- `npm run verify:desktop`：从两份归档验证脚本、实测、保存失败与旧版本隔离；不需要登录助手。
- `npm run verify:cross`：先构建以上两组包，准备 g++ 和 Chromium。在临时工程中让四个入口接续一条浏览器实测，再跨助手核对两组 C++ 输入。
- `npm run test:plugins`：检查本机讲解、Harness 菜单、离线侧栏和模拟模型交互。
- `npm run verify:cli`：在临时目录安装 CLI 包，检查跨文件定位和边界条件。
- `node checks/plugins/vscode.mjs`：在 Windows 临时环境安装 VSIX。VS Code 1.151+ 还会在隐藏的扩展宿主中核对选区和命令。
- `node checks/plugins/codex.mjs`：用本机 Codex CLI 在隔离配置中安装、定位示例、查看验证计划并卸载。默认用 dist ZIP，也可传入 ZIP 或解压目录。
- `node checks/plugins/harness.mjs <宿主依赖目录>`：从 TGZ 加载并停用技能，检查实际项目调用。目录内需装有 `@deepseek-ai/cordis@4.3.0` 和 `@deepseek-ai/dsh-skill@0.4.0-rc.1`。

### 持续集成

[Glassbox CI](../.github/workflows/ci.yml) 在每次推送和 PR 上分别构建 Windows、Ubuntu 安装包，复核生成文件、离线安装、四端接续、侧栏和固定对照。Windows 额外运行 `node checks/ci/regression.mjs core`。成功后按平台保留安装包和校验清单 14 天。

默认分支推送、`v*` 标签和手动运行还会测试 VS Code 扩展宿主、Codex 本地市场和 Harness 技能注册，并在单独的 Windows 任务准备数据库、NestJS 和 Spring 依赖，运行 `node checks/ci/regression.mjs sql`。两组回归均要求实际运行且没有失败、跳过或待办。PR 若要验数据库，可手动触发完整工作流。CI 不使用在线模型。

### 复测两个入口

构建后运行 `npm run verify:cli`、`npm run test:plugins`，Windows 再运行 `node checks/plugins/vscode.mjs`。跨端检查会在临时工程比较现象提问的结果，在两端交换记录，改动源码后检查旧行号、取消和确认复验、删除记录是否符合预期。

运行 `npm run test:features` 时，部分框架用例需要额外环境。可选 React 测试依赖按已有锁文件执行 `npm ci --prefix integrations/react/runtime --legacy-peer-deps --ignore-scripts`。连续观察测试需设置 `GLASSBOX_PYTHON`（已装 FastAPI）、`GLASSBOX_VUE_RUNTIME`（已装 Vue 3、Vite、Vue 插件的临时目录）、`GLASSBOX_MYSQL_BIN`、`GLASSBOX_NEST_MODULES`（能解析 NestJS、TypeORM、mysql2 和 TypeScript 的依赖目录）、`GLASSBOX_JAVA_HOME` 及 `GLASSBOX_SPRING_LIBS`（解包的 Boot MVC/JPA 应用 lib 目录）。未设置的用例会提示跳过。另行运行旧的 `test:cycles` 或 `test:async` 时，先准备[隔离 SQL 引擎](../integrations/sql/README.md)。这些测试依赖不影响预览包构建。
