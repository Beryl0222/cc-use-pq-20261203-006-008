# 展签语义核对台

策展人员可以把一册展览的中文、法文讲述按展区整理，核对译稿有没有认错作品、丢掉材料或作者的说法，以及哪些未解决问题会影响出刊。随附的目录为虚构示例。

使用 Node.js 22 和锁定的 TypeScript 工具链。安装依赖后运行 `npm run build`。

```sh
npm start -- help
npm start -- inspect examples/catalogue.json /tmp/label-report.json /tmp/label-journal.json examples/fixed-pairs.json
npm start -- release examples/catalogue.json /tmp/label-journal.json examples/complete-stone.json /tmp/stone-edition.json examples/fixed-pairs.json
npm start -- replay examples/catalogue.json /tmp/label-journal.json /tmp/stone-edition.json examples/fixed-pairs.json
npm run acceptance
```

## 输入和语义范围

册内的展区、文段、实体、来源使用稳定编号。文段按每种语言的讲述顺序输入，同展区必须连续。每个已登记的作者、材质或形制说法关联一个来源版次、一段引文和明确极性；同一属性的不同值允许并存。属性识别使用明确的中法短语，示例包括“作者为”及 `gravé par`。服务支持保留词典之外的普通文字，对已触发但无法唯一定位的说法保留待核，跨句回指和隐含属性不在本版的自动解释范围内。

名称匹配使用展区限定、重音折叠及最长词项；报告中的 `start`、`end` 是原字符串的 UTF-16 半开区间。`quote` 保留原文。引语和推测不当作目录事实。对照允许一对一、一对二、二对一和缺译段。固定配对按段编号给出，不能交叉或跨展区。替代路径差距用于提示人工复核，无替代路径时差距为 `null`。

## 复核和出刊

`inspect` 写出每处问题的编号、证据指纹、状态、文段原文和展区可交付情况。`decide` 接受一个记录头和一组动作。

```json
{"expectedHead":null,"actions":[{"issue":"报告给出的编号","evidence":"报告给出的证据指纹","action":"hold","reviewer":"editor-1","reason":"随展登记卡仍待确认"}]}
```

动作可选 `hold`、`accept` 或 `withdraw`。必收段缺译、两边明确指向不同作品、原始证据直接否定说法等需要修订原稿。刊发前锁定的复核头可用于重放，后续编辑或撤回不会改变旧版读本。异常退出留下的 `JOURNAL.lock` 需要管理员在确认写入进程确实退出后处理。日志链用于检查记录一致性，发布记录可由同一输入和原复核日志独立重算。

`complete` 请求所选展区均具备出刊资格。`selected-ready` 输出当前可发的子集。缺译的可选文段列在内部报告，不进入读本。输出需要单独路径。可用 `compare` 查看同一册两个版次的影响范围，`assess` 用人工给定的配对、原文位置和说法样本核对识别结果。未核定的数据单独列出。
