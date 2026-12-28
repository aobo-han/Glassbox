# 跳跃游戏 · 证据适配器

来自 [bijanhi/jumpinggame @ 65d554e](https://github.com/bijanhi/jumpinggame/tree/65d554e2f68a83f9ae52227eea0d56898b0eab94)，原件与 CC0 许可保留在 `upstream/`。这是基于旧版 Glassbox-Lab 的独立研究副本，没有改写原始实验。

在研究版根目录运行 `node lab/check.mjs`。只需 Node.js 24，不访问网络或模型。检查使用原始 game.js 和插桩副本在模拟 DOM 下进行逐帧对照，比较数值和布尔状态、矩形和文字绘制指令；它不检查真实浏览器像素或自然语言解释质量。

`recorded-input.json` 是测试材料，提取自原来的 22 帧 `Glassbox-Experiment.json` 和 86 帧 `work/lab-test/blind.json`。对前者保存前后状态作回归依据，对后者只保留操作；预期没有作为提示词交给模型。另设的强制分支、改色和抑制写入都是隔离反例。

## 调用

`trial(tape, changes, runId, origin)` 按同一输入在一个新实例里运行。每帧用一个 0–7 的整数掩码表示左（1）、右（2）和空格（4）的组合。记录的是输入变化事件，不是键盘硬件信号。需要补试时，请传入相应的来源标签，并给每次试验分配唯一标识。若省略 origin，有改动时默认 experiment，无改动时默认 original。

- `frames` 为逐帧快照；`metrics` 为末帧的数值和布尔状态。颜色等绘图属性应查看 draw 记录。
- `events` 按执行先后排列；time 和 frame 均从 1 开始，以帧为单位，初始化归入第 1 帧。reach 表示该帧到达某行，按行与帧去重，不等于语句执行次数。condition 区分 comparison 和 branch；强制分支时，matched 是条件的原值，result 是覆盖后的分支结果。write 记录实际完成的游戏对象字段赋值，change 只在该次赋值改变值时出现；输入与绘图另计。
- `countTrace(frames)[line]` 提供 visit、write、change、yes/no（分支）、comparisonYes/comparisonNo（比较）。每个分项的 count 为对应事件次数，frames 为涉及的帧数。没有观测到该类事件时不生成该分项。坐标、速度等状态的旧值和新值直接来自赋值两侧；此实现只针对已审阅样本中的普通数据属性。

## 重建

仅构建时需要 Acorn 8.15.0。在已有该模块的环境中，从研究版目录运行 `node lab/build-probe.mjs /path/to/node_modules/acorn`；可由 Node 自动解析时省略路径。输出覆盖 `lab/probe-game.js`，随后运行上述检查。生成器只处理这里的固定项目，不应用于运行任意上传代码、未审阅仓库或模型输出。
