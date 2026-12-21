# 合聚变 · starling

一个让人、Agent 和小队共同处理任务的本机工作台。工作区沿用 Multica 的交互思路，独立实现，保留原有 KBClient 和 KBServer。

[打开全部任务](http://127.0.0.1:4387/#issues) · [浏览器启动](start.cmd) · [Windows 桌面端](desktop.cmd) · [多人协作与移动端](docs/local-team.md) · [停止](stop.cmd) · [操作手册](docs/guide.md) · [v0.4 交付与验证](docs/release.md)

![合聚变任务看板](docs/board.png)

## 从一件任务开始

1. 进入项目，新建任务，或打开示例 [ST-15](http://127.0.0.1:4387/#issue/ST-15)。可以先只写标题。
2. 选择负责人。个人可以直接推进，Agent 可独立运行，小队可使用队长分工或 GoA。查看 [小队](http://127.0.0.1:4387/#squads) 和 [运行记录](http://127.0.0.1:4387/#runs)。
3. 打开交付内容，核对依据，把可执行部分拆为子任务。依赖关键假设的结论由人确认。将合适的做法提交到 [待审核](http://127.0.0.1:4387/#review)。
4. 在 [知识库](http://127.0.0.1:4387/#kb) 确认发布，关联到下一项任务、Agent 或小队。可以将审核后的做法整理成技能或[工作流](http://127.0.0.1:4387/#flows)，在项目里分步移交。

默认使用本机规则。真实内容生成需显式选择 Codex CLI 或已配置的模型。默认监听本机，保留原有免登录体验。在[账号与访问](http://127.0.0.1:4387/#access)开启登录后可邀请成员。

## v0.4 常用入口

| 场景 | 位置 |
| --- | --- |
| 多人同编和资料核对 | [文档](http://127.0.0.1:4387/#docs) · [原文举证与人工裁决](docs/evidence.png) |
| 常用操作和任务恢复 | [快捷操作](http://127.0.0.1:4387/#shortcuts) · [回收站](http://127.0.0.1:4387/#recycle) · [错误分析](http://127.0.0.1:4387/#errors) |
| 切换团队、私有项目和协作权限 | [工作区](http://127.0.0.1:4387/#spaces) · [分工与权限](docs/platform.md) |
| 讨论、审核和复用 | [文档](http://127.0.0.1:4387/#docs) · [知识服务](http://127.0.0.1:4387/#connections) · [派生工作流](docs/derived.png) |
| 计划、条件唤醒和消息接入 | [自动化](http://127.0.0.1:4387/#auto) · [消息渠道](http://127.0.0.1:4387/#auto/channels) |
| 程序调用、Git 和多执行端 | [开发者与执行端](http://127.0.0.1:4387/#keys) · [接入手册](docs/platform.md) |
| 模型调用和成本估算 | [用量分析](http://127.0.0.1:4387/#stats) · [运行日志](http://127.0.0.1:4387/#runs) |

新装副本应与现有 `KBClient`、`KBServer` 放在同一个父目录，保留它们各自的依赖。合聚变目录中运行 `npm ci` 和 `npm start`。Windows 已安装副本可直接双击 `start.cmd`。源码压缩包不含依赖、数据库或账号。

## 工程资料

| 工作内容 | 阅读入口 |
| --- | --- |
| 工作台、数据模型、升级与恢复 | [工作台工程说明](docs/workbench.md) · [架构草案](docs/architecture.md) |
| 知识管理与小队 | [知识规则](docs/knowledge.md) · [GoA 与论文](docs/squad.md) · [材料调研](docs/research/inputs.md) |
| 范围与设计 | [产品](docs/product.md) · [分期](docs/roadmap.md) · [讨论示例](docs/example.md) |
| 变更依据与验证 | [关键决策](docs/decisions.md) · [进展](docs/history.md) · [记录约定](docs/documentation.md) · [测试](test/) |

在本机项目目录执行 `npm test`、`npm run test:ui`、`npm run test:platform` 和 `npm run test:studio`。开发环境与可选配置见[操作手册](docs/guide.md)。
