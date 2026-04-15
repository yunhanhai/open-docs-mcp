# Context7 开源替代方案 — 调研报告

> 调研日期：2026-04-15

## 1. 背景

Context7 是一个通过 MCP 协议为 AI 编码助手提供库文档查询的服务。核心功能：
- `resolve-library-id` — 将库名解析为内部 ID
- `get-library-docs` — 根据查询返回文档片段和代码示例

**收费现状**（2026年1月起）：免费层 1,000 请求/月、60 请求/小时。对重度用户已不够用。

---

## 2. 现有开源项目

### 2.1 可直接替代 Context7 的项目

#### docs-mcp-server（arabold）— 最成熟的开源方案

| 属性 | 值 |
|------|------|
| GitHub | [arabold/docs-mcp-server](https://github.com/arabold/docs-mcp-server) |
| Stars | ~1,236 |
| 许可证 | Apache 2.0 |
| 最后更新 | 2026-03-30 |
| 语言 | TypeScript |

**功能**：
- 从网站、GitHub、npm、PyPI、本地文件抓取文档
- 语义分块 + 向量嵌入（OpenAI / Ollama / Gemini / AWS Bedrock）
- SQLite 存储（sqlite-vec 向量搜索 + FTS5 全文搜索混合检索）
- 版本感知，Web UI 管理界面
- Docker / npx / 嵌入模式部署

**优点**：完全本地运行，无速率限制，便携式 SQLite 数据库（1-5MB 可团队共享），积极维护

**缺点**：需要配置嵌入模型（OpenAI key 或本地 Ollama），需自行抓取和索引，首次设置成本高

**适用性**：**强烈推荐** — 可作为 fork 基础或核心依赖

---

#### GitMCP — 将 GitHub 仓库转为文档源

| 属性 | 值 |
|------|------|
| GitHub | [idosal/git-mcp](https://github.com/idosal/git-mcp) |
| Stars | ~7,800 |
| 许可证 | MIT |
| 网站 | gitmcp.io |

**功能**：将任何 GitHub 仓库转化为 MCP 文档源，优先读取 llms.txt / llms-full.txt / README.md

**优点**：零配置，利用 llms.txt 新兴标准，完全免费开源

**缺点**：依赖仓库有 llms.txt，搜索能力有限（获取 > 搜索）

**适用性**：**推荐作为补充** — 适合有 llms.txt 的项目

---

#### Rtfmbro — 版本精确匹配的轻量方案

| 属性 | 值 |
|------|------|
| GitHub | [marckrenn/rtfmbro-mcp](https://github.com/marckrenn/rtfmbro-mcp) |
| Stars | ~83 |
| 许可证 | MIT |
| 最后更新 | 2025-06-19 |

**功能**：从 lockfile 精确匹配 git tag 获取文档，SHA 缓存机制

**优点**：版本精确匹配，即时抓取无需预索引

**缺点**：项目小且近 10 个月未更新，无语义搜索

**适用性**：可参考其 lockfile 版本解析逻辑

---

### 2.2 文档聚合/搜索工具

#### DevDocs（CyberAGI）— 自托管文档爬取

| 属性 | 值 |
|------|------|
| GitHub | [cyberagiinc/DevDocs](https://github.com/cyberagiinc/DevDocs) |
| Stars | ~2,059 |
| 许可证 | Apache 2.0 |
| 最后更新 | 2026-02-04 |

**功能**：带 Web UI 的文档爬取和 MCP 服务器，智能爬取（深度控制、并行处理）

**适用性**：可作为爬取引擎参考

---

#### DevDocs-MCP（madhan-g-p）— 基于 devdocs.io 的离线方案

| 属性 | 值 |
|------|------|
| GitHub | [madhan-g-p/DevDocs-MCP](https://github.com/madhan-g-p/DevDocs-MCP) |
| Stars | ~9 |
| 许可证 | MIT |

**功能**：从 devdocs.io API 懒加载文档并缓存到本地，项目感知（根据 package.json 版本锁定）

**适用性**：概念有价值（devdocs.io 数据源），但项目太不成熟

---

#### DocsetMCP — Dash/Zeal 离线文档桥接

| 属性 | 值 |
|------|------|
| GitHub | [codybrom/DocsetMCP](https://github.com/codybrom/DocsetMCP) |

**功能**：读取本地 Dash 格式 .docset 文件，跨 165+ 文档集搜索

**适用性**：Docset 格式是已验证的文档打包标准，可作为离线后端参考

---

### 2.3 闭源竞品（仅供对标）

| 项目 | 特点 | 限制 |
|------|------|------|
| **Docfork** | 混合搜索（语义+BM25+RRF）、AST 感知分块、Cabinets 项目隔离 | 后端不开源，1,000 请求/月 |
| **Nia** (YC S25) | 3,000+ 预索引包、Oracle 研究代理、上下文共享 | 后端闭源，免费仅 25 请求 |
| **Ref.tools** | 会话感知过滤（节省 60% token）、智能去重 | 后端闭源 |
| **Deepcon** | context-bench 90% 准确率（Context7 65%） | 完全闭源，$8-$20/月 |

---

### 2.4 底层基础设施

#### 爬取引擎

| 工具 | Stars | 许可证 | 说明 |
|------|-------|--------|------|
| **Crawl4AI** | ~62,300 | Apache 2.0 | 网页转 LLM-ready Markdown，反爬虫，内置 MCP（v0.8+） |
| **Firecrawl** | ~40,000 | AGPL-3.0 | 强大但 AGPL 许可可能有限制 |
| **Readability + Turndown** | — | MIT | Mozilla 的 HTML 主内容提取 + HTML 转 Markdown |

#### 标准与生态

| 资源 | 说明 |
|------|------|
| **llms.txt** | 新兴标准，越来越多文档平台自动生成 |
| **MCP SDK** | 官方 TypeScript/Python SDK |
| **context-bench** | 文档 MCP 基准测试框架 |
| **awesome-mcp-servers** | 社区 MCP 服务器列表 |

---

## 3. 竞品搜索策略对比

| 策略 | 使用者 | 优点 | 缺点 |
|------|--------|------|------|
| 预索引 + 语义搜索 | Context7, Nia, Deepcon | 查询快，结果精准 | 需要维护索引，覆盖面受限 |
| 混合搜索（语义+BM25+RRF） | Docfork, docs-mcp-server | 兼顾精确匹配和语义理解 | 需要嵌入模型 |
| 实时抓取 + 缓存 | Rtfmbro, DevDocs-MCP | 永远最新，无索引维护 | 首次查询慢 |
| llms.txt 标准读取 | GitMCP | 零成本，标准化 | 依赖库支持该标准 |
| 会话感知过滤 | Ref.tools | 节省 token | 实现复杂 |
| AST 感知分块 | Docfork | 保留代码结构边界 | 实现复杂，语言相关 |

---

## 4. 关键结论

1. **docs-mcp-server 是最佳起点** — 最成熟、Apache 2.0、可 fork、有完整的爬取-索引-搜索-MCP 全链路
2. **llms.txt 是大趋势** — 越来越多文档站原生支持，应作为首选数据源
3. **混合搜索是标配** — 纯关键词或纯语义都不够，FTS5 + 向量搜索的组合是业界共识
4. **版本匹配是差异化机会** — 从 lockfile 精确获取对应版本文档，大部分竞品做得不好
5. **token 效率是隐藏痛点** — Ref.tools 的会话感知去重思路值得借鉴
6. **完全离线能力是硬需求** — 企业用户和隐私敏感场景需要零外部依赖方案
