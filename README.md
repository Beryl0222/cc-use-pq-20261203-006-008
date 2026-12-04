# 展签语义核对台

策展人员可以把一册展览的中文、法文讲述按展区整理，核对译稿有没有认错作品、丢掉材料或作者的说法，以及哪些未解决问题会影响出刊。随附的目录为虚构示例。

使用 Node.js 22 和锁定的 TypeScript 工具链。安装依赖后运行 `npm run build`。

```sh
npm start -- help
npm start -- inspect examples/catalogue.json /tmp/label-report.json /tmp/label-journal.json examples/fixed-pairs.json
npm start -- release examples/catalogue.json /tmp/label-journal.json examples/complete-stone.json /tmp/stone-edition.json examples/fixed-pairs.json
npm start -- replay examples/catalogue.json /tmp/label-journal.json /tmp/stone-edition.json examples/fixed-pairs.json
npm run acceptance
npm run verify:seal
```

`npm run verify:seal` 用印章借展的两版虚构材料复核实物层：`examples/seal-loan.json`（原作一枚、复制件两枚，材料与复刻者均有借展清单和复制说明）与 `examples/seal-swap.json`（换入两件同源作品《潮纹》《回澜》的代用件，只有一条仅载原作事实的 `orig-card` 来源）。脚本会跑两种语言的 `inspect`、`object-index`、`release`、`replay`、`compare` 并断言分桶与出刊结果。

## 输入和语义范围

册内的展区、文段、实体、来源使用稳定编号。文段按每种语言的讲述顺序输入，同展区必须连续。每个已登记的作者、材质或形制说法关联一个来源版次、一段引文和明确极性；同一属性的不同值允许并存。属性识别使用明确的中法短语，示例包括“作者为”及 `gravé par`。服务支持保留词典之外的普通文字，对已触发但无法唯一定位的说法保留待核，跨句回指和隐含属性不在本版的自动解释范围内。

名称匹配使用展区限定、重音折叠及最长词项；报告中的 `start`、`end` 是原字符串的 UTF-16 半开区间。`quote` 保留原文。引语和推测不当作目录事实。对照允许一对一、一对二、二对一和缺译段。固定配对按段编号给出，不能交叉或跨展区。替代路径差距用于提示人工复核，无替代路径时差距为 `null`。

## 作品、原物件与复制件三层

印章借展中，抽象**作品**（固定题名与目录作者/材料关系）、本次实际展出的**原物件**（`objects[].role = "original"`）和**复制件/代用件**（`role = "copy"`）必须分开。册内可选地提供：

- `objects`：实物条目 `{id, role, work, names:{zh,fr}, display:{section,slot}|null, evidence:{source,quotation}|null}`。`work` 指向作品；`evidence` 是借展材料中证实“该实物是该作品原作/复制件”的引文；`display.slot` 是临展柜位（如 `vitrine`、`vitrine-right`），换展柜样件只改这一安排，不改文段。
- `objectFacts`：实物层属性 `{id, object, predicate, target, polarity, source, quotation}`，谓词除 `author/material/form` 外增加 `maker`（复刻/制作者，值为人物）。实物句的材料与复刻者只查这一层；`author` 与 `maker` 在实物层按同一“制作者”属性组互相回查。

指称识别：中文“展柜里的那枚”“展柜右侧的那枚”“那两枚复制件”与法文 `la pièce dans la vitrine`、`La copie de droite dans la vitrine`、`Les deux copies dans la vitrine` 等明确短语按槽位解析到当前 `display` 占据的实物；槽位唯一则链接，多件占据或复数指称多件则保留候选并判为未确定。实物自己的称呼（如“潮纹复制件甲”）走别名匹配。

语境继承与配对核对：题名（《潮纹》/`«Marée»`）默认链接作品层；但在配对中，若一侧有明确实物锚点，另一侧只有馆方通用的原作标题（法语习惯把原作标题用于所有展陈物标题），且属性组与值一致，该说法会按配对锚点继承到同一实物并改用实物记录重新核对——翻译把复制件制作者回填给原作时不再误判原作。配对两侧各有实物锚点且指向不同物件时，即使题名完全吻合也报 `object-mismatch`（blocker，不可人工接受，须修订原稿）。同一文段在不同版次随 `display` 重新解析，不会复用旧版实物判断。

`concordance` 结果每个作品新增 `layers`：`original`（作品/原作层说法，含原作物件上的说法）、`copies[]`（每件具体复制件一个桶，含 `display`、关系证据与中英说法）、`undetermined`（无法定位到具体实物的说法）与 `references`（实物指称区间）。专用入口 `object-index BOOK JOURNAL WORKS REPORT [RULES]` 只输出该三层索引，请求格式与 `concordance` 相同。报告 `readings[].objectMentions` 与 `signals.objects` 同步给出实物指称和信号。新问题种类 `object-missing-fact`、`object-opposed-fact`、`unclear-object`、`object-mismatch` 进入同一复核日志链；其中实物缺证可像 `missing-fact` 一样挂起或接受待补，实物反证与跨物件错配必须改稿。出刊仍按展区与配对就绪度交付：原作独立介绍所在展区证据齐全即可发布；展品材料无据的展区保留在 `skipped`，不影响原作读本，发布结果可按原日志重放。

示例：`examples/seal-loan.json` + `seal-loan-pairs.json` 是证据齐全的首展版（`release ... examples/seal-loan-pairs.json` 可整册出刊）；`examples/seal-swap.json` + `seal-swap-pairs.json` 是换入两件同源作品代用件后的版次，配合 `seal-originals-request.json`（只发 `originals`）与 `seal-swap-request.json`（`selected-ready` 两个展区）复核。

## 复核和出刊

`inspect` 写出每处问题的编号、证据指纹、状态、文段原文和展区可交付情况。`decide` 接受一个记录头和一组动作。

```json
{"expectedHead":null,"actions":[{"issue":"报告给出的编号","evidence":"报告给出的证据指纹","action":"hold","reviewer":"editor-1","reason":"随展登记卡仍待确认"}]}
```

动作可选 `hold`、`accept` 或 `withdraw`。必收段缺译、两边明确指向不同作品、原始证据直接否定说法等需要修订原稿。刊发前锁定的复核头可用于重放，后续编辑或撤回不会改变旧版读本。异常退出留下的 `JOURNAL.lock` 需要管理员在确认写入进程确实退出后处理。日志链用于检查记录一致性，发布记录可由同一输入和原复核日志独立重算。

`complete` 请求所选展区均具备出刊资格。`selected-ready` 输出当前可发的子集。缺译的可选文段列在内部报告，不进入读本。输出需要单独路径。可用 `compare` 查看同一册两个版次的影响范围，`assess` 用人工给定的配对、原文位置和说法样本核对识别结果。`concordance` 按作品汇总名称、说法与复核状态，其 `layers` 字段和 `object-index` 命令把说法分别归入原作层、具体复制件桶和未确定桶。未核定的数据单独列出。
