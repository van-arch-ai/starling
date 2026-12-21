# 调研记录 · 2026-12-20

这份清单区分了现有能力、论文结果和合聚变需要验证的假设。路径按当前工作目录的同级项目排列。这里只记录观察和接口，工程独立实现，不引入 Multica 的源码、视觉资源、文案或提示词。

## 产品参照

[Multica 官方项目](https://github.com/multica-ai/multica/tree/499642a7d65c1b03931d450f28ff2515c5965d54) 的本地快照为 `main@499642a7d`。读过产品说明和执行流程，未启动应用。下面是可以重新设计的用户能力。

| 观察到的行为 | 合聚变的设计问题 |
| --- | --- |
| 工作项承载需求与历史，执行记录可有多次 | 用户换人或重跑，哪些结论依然成立？ |
| 连接的机器主动领取工作并调用本地工具 | 断线后怎样确认是否已执行？如何防止重复提交？ |
| 人、Agent 和小队都能接任务 | 谁负责验收？小队怎样动态选择合适成员？ |
| 讨论、文档、进度和产物同处一个工作区 | 哪条信息值得下一项任务复用？谁有权看到它？ |

保留行为层面的参照。合聚变自行定义领域对象、接口、状态迁移、交互和测试。原项目及论文作者的代码均不作为工程依赖。

## 已有知识系统

本地 [KBClient](../../../KBClient/README.md) 和 [KBServer](../../../KBServer/README.md) 均标记为 0.1.0。以下为源码核对结果，接口运行验证另记。没有读取现有密钥、用户数据或日志。

| 事实与定位 | 对设计的影响 |
| --- | --- |
| [客户端工具](../../../KBClient/lib/tools.js) 通过 MCP 暴露检索、回读、读页等操作。[会话文件](../../../KBClient/lib/session.js) 默认记录最后一次检索。 | 多个 Agent 共用默认文件会相互覆盖。按检索隔离会话，不能把两个成员的 S1 当同一来源。 |
| [HTTP 客户端](../../../KBClient/lib/kb-client.js) 保留结构化响应，[MCP 文本](../../../KBClient/lib/format.js) 只展示其中一部分。 | 取证使用结构化字段。避免从标题、短标签或格式化文本反推来源。 |
| [检索及回读](../../../KBServer/app/services/kb-service/src/http/kb-search-endpoint.ts) 区分原文、页面和摘要，支持完整性信息。[原文键](../../../KBServer/app/services/kb-service/src/http/kb-read-source-endpoint.ts) 来自规范化 URL。 | 记录来源标识、版本或内容摘要、段落和可见范围。短标签与会话凭据仅在当前检索中使用。 |
| [可见范围](../../../KBServer/app/services/kb-service/src/http/kb-visibility.ts) 过滤检索结果。[领域配置](../../../KBServer/app/services/kb-service/src/kb/scope-guard.ts) 显式列举成员。 | 知道链接不等于获准阅读。跨成员共享前，以收件人身份重新验证，连标题和提炼后的结论都受限。 |
| [写入口](../../../KBServer/app/services/kb-service/src/http/kb-propose-endpoint.ts) 对普通批次先存证据，再生成页，流式 preview 同样有写入。 | starling 待审区必须与 KB 写入分开。即使页面恢复，证据也可能已落库。 |
| [写入准备](../../../KBServer/app/services/kb-service/src/http/kb-write-endpoint.ts) 接受每页 `base_version_no` 和字符串数组 `notes`，代码与部分旧示例的 notes 形状不同。 | 采用数组。更新时带读取的版本号，新页带 0。遇到 409 先比较新旧版本。 |
| [来源格式](../../../KBServer/app/services/kb-service/src/llm-wiki/personal-wiki-policy.ts) 明确识别 `multica://` 中的工作项、消息和文档版本，另有文档别名。[页类型](../../../KBServer/app/services/kb-service/src/llm-wiki/personal-wiki-node-types.ts) 为 client、contact、project、session、topic。 | 不能假定 `starling://` 已受支持。先做独立来源往返验证。业务上的“决策”不直接用作 KB 页类型。 |

当前副本的 `KBServer/node_modules/@kbhub` 存在指向原安装目录的 Windows 目录联接。联调时显式解析本工作区内的包，避免意外加载其他副本。现有目录保持原样。

## 论文

Yun 等，*Graph-of-Agents: A Graph-based Framework for Multi-Agent LLM Collaboration*，ICLR 2026，[本地 PDF](../../../2604.17148v1.pdf) · [arXiv v1](https://arxiv.org/abs/2604.17148v1)。本次只依据用户提供的 v1，16 页。核查范围为图 2、§3、§4、表 1–5 和附录 B。

- §3.2 描述一次提问内的模型选择、回答互评、两次定向修订和汇总。§4.1 主实验包含 6 个 7–8B 模型，覆盖 6 个基准，MMLU 抽取 57 类各 50 题，MMLU-Pro 抽取 14 类各 150 题。
- 表 2 的 MMLU-Pro 实验中，MoA、GoA Max、GoA Mean 分别用 19、11、12 次模型调用，准确率分别为 53.33、54.78、54.27。它比较的是特定多模型方案。单 Agent 成本需单测。
- 表 5 在两个基准中比较了删去回传、交换顺序、取消加权和调整人数等变体。保留双向修订有依据。三人和阈值 0.05 仅作试验起点。
- 论文没有验证企业长期知识治理、权限继承、多进程写文件或多周任务交接。这些都属于合聚变要单独设计和验证的部分。
