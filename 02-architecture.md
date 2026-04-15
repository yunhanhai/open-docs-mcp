# OpenDocs MCP — 架构设计方案

> 项目定位：Context7 的开源免费替代品，完全自托管的库文档查询 MCP 服务器

---

## 1. 设计目标

| 目标 | 优先级 | 说明 |
|------|--------|------|
| 完全免费、无速率限制 | P0 | 核心诉求 |
| 开箱即用 | P0 | `npx open-docs-mcp` 一条命令启动 |
| 离线可用 | P0 | 首次索引后无需网络 |
| 搜索质量对标 Context7 | P0 | 混合搜索（FTS + 向量） |
| 版本精确匹配 | P1 | 从 lockfile 获取对应版本文档 |
| 零嵌入模型依赖 | P1 | FTS5 作为默认搜索，向量搜索作为可选增强 |
| 社区协作 | P2 | 共享文档索引配方（Recipes） |
| token 效率优化 | P2 | 会话去重、智能截断 |

---

## 2. 总体架构

```
┌─────────────────────────────────────────────────────────┐
│                     MCP 客户端                           │
│          (Claude Code / Cursor / VS Code)               │
└───────────────────────┬─────────────────────────────────┘
                        │ MCP Protocol (stdio / SSE)
                        ▼
┌─────────────────────────────────────────────────────────┐
│                   MCP Server 层                          │
│  ┌──────────────┐  ┌──────────────┐  ┌───────────────┐ │
│  │resolve-library│  │  query-docs  │  │ index-library │ │
│  │     (tool)    │  │    (tool)    │  │    (tool)     │ │
│  └──────┬───────┘  └──────┬───────┘  └──────┬────────┘ │
│         │                 │                  │          │
│  ┌──────▼─────────────────▼──────────────────▼────────┐ │
│  │                 核心引擎 (Core)                      │ │
│  │  ┌─────────┐ ┌──────────┐ ┌───────────┐           │ │
│  │  │ 解析器  │ │  搜索器  │ │  索引器   │           │ │
│  │  │Resolver │ │ Searcher │ │  Indexer  │           │ │
│  │  └────┬────┘ └────┬─────┘ └─────┬─────┘           │ │
│  └───────┼───────────┼─────────────┼──────────────────┘ │
│          │           │             │                    │
│  ┌───────▼───────────▼─────────────▼──────────────────┐ │
│  │               存储层 (Storage)                      │ │
│  │  ┌────────────────┐  ┌──────────────────────┐      │ │
│  │  │  SQLite + FTS5 │  │ sqlite-vec (可选)    │      │ │
│  │  │  (默认搜索)    │  │ (向量搜索增强)       │      │ │
│  │  └────────────────┘  └──────────────────────┘      │ │
│  └────────────────────────────────────────────────────┘ │
│                                                         │
│  ┌────────────────────────────────────────────────────┐ │
│  │              数据源适配层 (Sources)                  │ │
│  │  ┌─────────┐ ┌────────┐ ┌──────┐ ┌─────────────┐ │ │
│  │  │llms.txt │ │ GitHub │ │ npm  │ │ 网站爬取    │ │ │
│  │  │         │ │  API   │ │ PyPI │ │(Readability) │ │ │
│  │  └─────────┘ └────────┘ └──────┘ └─────────────┘ │ │
│  └────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────┘
```

---

## 3. 核心模块设计

### 3.1 MCP Tool 定义

```typescript
// Tool 1: 解析库名
interface ResolveLibraryInput {
  query: string;       // 用户输入的库名，如 "react", "vue3", "express"
}
interface ResolveLibraryOutput {
  libraries: Array<{
    id: string;        // 内部唯一标识 "npm:react@19.1.0"
    name: string;      // 显示名称 "React"
    version: string;   // 版本号
    source: string;    // 来源 "npm" | "pypi" | "github" | "custom"
    indexed: boolean;  // 是否已索引
    description: string;
  }>;
}

// Tool 2: 查询文档
interface QueryDocsInput {
  libraryId: string;   // 由 resolve-library 返回的 id
  query: string;       // 查询内容，如 "useEffect cleanup function"
  maxTokens?: number;  // 返回的最大 token 数，默认 5000
}
interface QueryDocsOutput {
  results: Array<{
    content: string;   // Markdown 格式的文档片段
    source: string;    // 来源 URL 或文件路径
    relevance: number; // 相关度评分 0-1
    section: string;   // 所属章节
  }>;
  totalTokens: number;
}

// Tool 3: 索引库（按需触发）
interface IndexLibraryInput {
  source: string;      // "npm:react" | "pypi:django" | "github:vuejs/vue" | "url:https://..."
  version?: string;    // 指定版本，默认 latest
  force?: boolean;     // 强制重新索引
}
```

### 3.2 数据源适配器（Source Adapters）

采用策略模式，每个数据源实现统一接口：

```typescript
interface SourceAdapter {
  /** 是否能处理此来源 */
  canHandle(source: string): boolean;

  /** 获取库的元信息 */
  resolve(query: string): Promise<LibraryMeta[]>;

  /** 抓取文档内容，返回原始文档列表 */
  fetch(libraryId: string, version?: string): Promise<RawDocument[]>;
}

interface RawDocument {
  url: string;         // 来源 URL
  content: string;     // 原始内容（HTML 或 Markdown）
  format: "html" | "markdown" | "rst" | "text";
  path: string;        // 文档路径，如 "api/hooks/useEffect"
}
```

**适配器优先级（文档获取时按序尝试）**：

```
1. llms.txt     — 如果库提供了 llms.txt，直接使用（最标准、最干净）
2. GitHub docs  — 从仓库的 docs/ 目录读取 Markdown 文件
3. README       — 回退到 README.md
4. 官网爬取     — 使用 Readability + Turndown 从官方文档站提取
```

各适配器实现要点：

| 适配器 | 数据来源 | 解析策略 | 版本策略 |
|--------|----------|----------|----------|
| **LlmsTxtAdapter** | `{domain}/llms.txt` | 直接使用，已是 LLM 友好格式 | URL 路径含版本号 |
| **NpmAdapter** | npm registry API → GitHub repo | 包元信息 → README → docs/ | `package.json` version |
| **PypiAdapter** | PyPI JSON API → GitHub repo | 同上 | `requirements.txt` / `pyproject.toml` |
| **GitHubAdapter** | GitHub API (Contents/Trees) | 遍历 docs/ 目录，Markdown 优先 | git tag 精确匹配 |
| **WebAdapter** | 目标站点 HTML | Readability 提取 + Turndown 转 MD | URL 路径推断 |

### 3.3 文档处理管道（Document Pipeline）

```
原始文档 → 清洗 → 分块 → 索引 → 存储

[RawDocument]
    │
    ▼
[Cleaner] ── HTML→Markdown (Turndown)
    │         移除导航/页脚噪音 (Readability)
    │         规范化 Markdown 格式
    ▼
[Chunker] ── 按语义边界分块
    │         • Markdown 标题 (##, ###) 作为主分割点
    │         • 代码块完整保留，不拆分
    │         • 每块 200-800 token，带上下文重叠
    │         • 保留章节层级路径（如 "API > Hooks > useEffect"）
    ▼
[Indexer] ── FTS5 全文索引（默认）
    │         sqlite-vec 向量索引（可选）
    ▼
[SQLite DB] ── 本地持久化
```

**分块策略细节**：

```typescript
interface Chunk {
  id: string;          // 哈希 ID
  libraryId: string;   // 所属库
  content: string;     // 分块内容（Markdown）
  sectionPath: string; // 章节路径 "API > Hooks > useEffect"
  sourceUrl: string;   // 来源 URL
  tokenCount: number;  // token 数量
  headings: string[];  // 包含的标题
  codeBlocks: number;  // 代码块数量（用于相关度加权）
}
```

### 3.4 搜索引擎

**两层搜索架构**：

```
查询
 │
 ├──→ [FTS5 全文搜索] ──→ BM25 评分 ──→ 结果集 A
 │                                          │
 │    (如果启用向量搜索)                      │
 ├──→ [sqlite-vec 向量搜索] ──→ 余弦相似度 ──→ 结果集 B
 │                                          │
 └──→ [Reciprocal Rank Fusion] ←────────────┘
              │
              ▼
        合并排序 → Top K 结果
```

**默认模式（零依赖）**：仅 FTS5，不需要任何嵌入模型

**增强模式（可选）**：FTS5 + sqlite-vec，需要嵌入模型（支持）：
- Ollama 本地模型（推荐，完全免费离线）
- OpenAI API
- 其他兼容 OpenAI 格式的 API

**搜索优化**：
- 代码块加权：含代码示例的分块权重 +20%
- 标题匹配加权：查询词命中标题的分块权重 +30%
- 新鲜度加权：最近索引的文档微幅加权

### 3.5 存储层

使用单一 SQLite 文件，便于分发和团队共享：

```sql
-- 库元信息
CREATE TABLE libraries (
  id TEXT PRIMARY KEY,          -- "npm:react@19.1.0"
  name TEXT NOT NULL,           -- "React"
  source TEXT NOT NULL,         -- "npm"
  version TEXT,
  description TEXT,
  homepage TEXT,
  repo_url TEXT,
  indexed_at TEXT,              -- ISO8601 时间戳
  content_hash TEXT,            -- 内容哈希，用于增量更新检测
  doc_count INTEGER DEFAULT 0
);

-- 文档分块
CREATE TABLE chunks (
  id TEXT PRIMARY KEY,
  library_id TEXT NOT NULL REFERENCES libraries(id),
  content TEXT NOT NULL,
  section_path TEXT,            -- "API > Hooks > useEffect"
  source_url TEXT,
  token_count INTEGER,
  code_block_count INTEGER DEFAULT 0,
  headings TEXT,                -- JSON array
  created_at TEXT
);

-- FTS5 全文索引
CREATE VIRTUAL TABLE chunks_fts USING fts5(
  content,
  section_path,
  headings,
  content='chunks',
  content_rowid='rowid',
  tokenize='porter unicode61'
);

-- 向量索引（可选，启用向量搜索时创建）
-- CREATE VIRTUAL TABLE chunks_vec USING vec0(
--   embedding FLOAT[384]
-- );

-- 库名别名（用于模糊匹配）
CREATE TABLE aliases (
  alias TEXT PRIMARY KEY,       -- "vue3", "vuejs", "vue.js"
  library_id TEXT NOT NULL REFERENCES libraries(id)
);
```

### 3.6 版本匹配模块

从项目的锁文件精确定位库版本：

```typescript
interface VersionResolver {
  /** 从项目目录检测依赖及版本 */
  detectDependencies(projectDir: string): Promise<Dependency[]>;
}

interface Dependency {
  name: string;
  version: string;     // 精确版本号
  source: "npm" | "pypi" | "cargo" | "go";
  lockfile: string;    // 来源锁文件路径
}
```

**支持的锁文件**：

| 生态 | 锁文件 | 版本文件 |
|------|--------|----------|
| Node.js | `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock` | `package.json` |
| Python | `poetry.lock`, `Pipfile.lock`, `uv.lock` | `pyproject.toml`, `requirements.txt` |
| Rust | `Cargo.lock` | `Cargo.toml` |
| Go | `go.sum` | `go.mod` |

---

## 4. 技术选型

| 组件 | 选型 | 理由 |
|------|------|------|
| 运行时 | Node.js (TypeScript) | MCP SDK 官方支持最好，npm 生态分发方便 |
| MCP SDK | `@modelcontextprotocol/sdk` | 官方 SDK |
| 数据库 | `better-sqlite3` | 高性能、同步 API、零配置 |
| 全文搜索 | SQLite FTS5 | 内置于 SQLite，零额外依赖 |
| 向量搜索 | `sqlite-vec`（可选） | SQLite 扩展，轻量，无需外部服务 |
| HTML 提取 | `@mozilla/readability` + `turndown` | 业界标准，MIT 许可 |
| HTML 解析 | `linkedom` 或 `jsdom` | Readability 需要 DOM 环境 |
| HTTP 请求 | `undici` 或原生 `fetch` | Node.js 内置，无额外依赖 |
| 分块 | 自研（基于 Markdown 标题 + 代码块边界） | 文档场景专用，比通用分块器更精准 |
| 嵌入模型 | Ollama（本地）/ OpenAI API（可选） | 两种方案覆盖离线和在线场景 |
| 包管理 | pnpm | 快速，磁盘占用小 |
| 构建 | tsup | 简单、快速的 TypeScript 打包 |

---

## 5. 项目结构

```
open-docs-mcp/
├── src/
│   ├── index.ts                 # 入口，MCP Server 启动
│   ├── server.ts                # MCP Server 定义，注册 tools
│   ├── core/
│   │   ├── resolver.ts          # 库名解析（模糊匹配 + 别名）
│   │   ├── indexer.ts           # 文档索引管理
│   │   └── searcher.ts          # 搜索引擎（FTS + 向量 RRF 融合）
│   ├── sources/
│   │   ├── adapter.ts           # SourceAdapter 接口定义
│   │   ├── llmstxt.ts           # llms.txt 适配器
│   │   ├── npm.ts               # npm registry 适配器
│   │   ├── pypi.ts              # PyPI 适配器
│   │   ├── github.ts            # GitHub API 适配器
│   │   └── web.ts               # 通用网站爬取适配器
│   ├── pipeline/
│   │   ├── cleaner.ts           # HTML→Markdown 清洗
│   │   ├── chunker.ts           # 语义分块
│   │   └── embedder.ts          # 嵌入生成（可选）
│   ├── storage/
│   │   ├── database.ts          # SQLite 数据库管理
│   │   ├── migrations.ts        # Schema 迁移
│   │   └── fts.ts               # FTS5 搜索封装
│   ├── version/
│   │   ├── detector.ts          # 锁文件检测
│   │   ├── npm-lock.ts          # package-lock.json 解析
│   │   ├── pnpm-lock.ts         # pnpm-lock.yaml 解析
│   │   ├── poetry-lock.ts       # poetry.lock 解析
│   │   └── cargo-lock.ts        # Cargo.lock 解析
│   └── utils/
│       ├── tokens.ts            # token 计数
│       ├── hash.ts              # 内容哈希
│       └── logger.ts            # 日志
├── recipes/                     # 社区文档索引配方
│   ├── react.json
│   ├── vue.json
│   └── django.json
├── package.json
├── tsconfig.json
├── tsup.config.ts
└── README.md
```

---

## 6. 数据流详解

### 6.1 首次索引流程

```
用户调用 index-library(source: "npm:react")
    │
    ▼
NpmAdapter.resolve("react")
    │ → npm registry API: GET https://registry.npmjs.org/react
    │ → 获取 homepage, repository, version
    ▼
NpmAdapter.fetch("react", "19.1.0")
    │
    ├── 1. 尝试 llms.txt: GET {homepage}/llms.txt
    │   └── 成功 → 直接使用
    │
    ├── 2. 尝试 GitHub docs/: GitHub API Contents
    │   └── 成功 → 下载所有 .md/.mdx 文件
    │
    ├── 3. 尝试 README: GitHub API README
    │   └── 成功 → 使用 README
    │
    └── 4. 回退 官网爬取: Readability + Turndown
        └── 爬取 homepage 及其子页面（深度 ≤ 2）
    │
    ▼
Pipeline: Clean → Chunk → Index
    │
    ▼
SQLite: 存储 chunks + FTS5 索引
    │
    ▼
返回: { indexed: true, chunkCount: 142, tokenCount: 85000 }
```

### 6.2 查询流程

```
用户调用 query-docs(libraryId: "npm:react@19.1.0", query: "useEffect cleanup")
    │
    ▼
检查库是否已索引
    │ → 未索引：自动触发索引流程（或返回提示）
    │ → 已索引：继续
    ▼
Searcher.search(libraryId, query, maxTokens: 5000)
    │
    ├── FTS5 搜索: SELECT ... FROM chunks_fts WHERE chunks_fts MATCH 'useEffect cleanup'
    │   └── BM25 排序 → Top 20
    │
    ├── (可选) 向量搜索: 生成 query embedding → sqlite-vec 余弦相似度
    │   └── Top 20
    │
    ├── RRF 融合排序
    │   └── score = Σ 1/(k + rank_i)，k=60
    │
    └── Token 预算控制
        └── 从高到低累加 chunk，直到接近 maxTokens
    │
    ▼
返回: { results: [...], totalTokens: 4800 }
```

### 6.3 库名解析流程

```
用户调用 resolve-library(query: "vue")
    │
    ▼
1. 本地别名匹配
   │ → aliases 表: "vue" → "npm:vue@3.5.0" ✓
   │
2. 本地已索引库模糊匹配
   │ → libraries 表: LIKE '%vue%'
   │
3. 远程注册表搜索
   │ → npm: GET https://registry.npmjs.org/-/v1/search?text=vue
   │ → pypi: GET https://pypi.org/pypi/vue/json
   │
   ▼
返回候选列表，按相关度排序
```

---

## 7. 配置设计

```jsonc
// ~/.open-docs-mcp/config.json
{
  // 数据库文件路径
  "dbPath": "~/.open-docs-mcp/docs.db",

  // 搜索模式: "fts" (默认) | "hybrid" (FTS + 向量)
  "searchMode": "fts",

  // 向量搜索配置（仅 searchMode=hybrid 时生效）
  "embedding": {
    "provider": "ollama",          // "ollama" | "openai" | "custom"
    "model": "all-minilm:l6-v2",  // Ollama 模型名
    "endpoint": "http://localhost:11434"
  },

  // 默认返回的最大 token 数
  "maxTokens": 5000,

  // 文档源优先级
  "sourcePriority": ["llmstxt", "github", "npm", "pypi", "web"],

  // 爬取限制
  "crawl": {
    "maxDepth": 2,           // 网站爬取最大深度
    "maxPages": 50,          // 每个库最多爬取页数
    "timeout": 30000,        // 单页超时 ms
    "respectRobotsTxt": true
  },

  // 自动更新
  "autoUpdate": {
    "enabled": false,        // 是否自动检查文档更新
    "intervalHours": 168     // 检查间隔（默认 7 天）
  },

  // 预索引的库（启动时自动索引）
  "preIndex": [
    "npm:react",
    "npm:vue",
    "pypi:django"
  ]
}
```

---

## 8. 分阶段实施计划

### Phase 1：MVP（能用）— 预计 2-3 周

**目标**：替代 Context7 的核心查询能力

- [ ] MCP Server 骨架（stdio 模式）
- [ ] SQLite + FTS5 存储层
- [ ] resolve-library tool（本地 + npm registry）
- [ ] query-docs tool（FTS5 搜索）
- [ ] NpmAdapter（从 GitHub 获取 README + docs/）
- [ ] 基础分块器（按 Markdown 标题分割）
- [ ] `npx open-docs-mcp` 一条命令启动

**验收标准**：能查询 React、Vue、Express 的文档并返回有用结果

### Phase 2：增强搜索（好用）— 预计 2 周

- [ ] llms.txt 适配器
- [ ] PyPI 适配器
- [ ] Web 爬取适配器（Readability + Turndown）
- [ ] 语义分块器（代码块感知、上下文重叠）
- [ ] 向量搜索（sqlite-vec + Ollama）
- [ ] RRF 混合搜索
- [ ] 版本匹配（package-lock.json / pnpm-lock.yaml）

**验收标准**：搜索质量主观评测接近 Context7

### Phase 3：生态建设（好用+好推广）— 预计 2 周

- [ ] index-library tool（用户按需索引）
- [ ] Recipes 社区配方系统
- [ ] 自动更新机制（content hash 检测变更）
- [ ] 更多锁文件支持（poetry.lock, Cargo.lock, go.sum）
- [ ] GitHub adapter 完善（支持 monorepo、子目录文档）
- [ ] Docker 镜像
- [ ] context-bench 基准测试集成

**验收标准**：发布到 npm，有 README、配置文档、10+ 预置 Recipes

---

## 9. 与 docs-mcp-server 的关系

[arabold/docs-mcp-server](https://github.com/arabold/docs-mcp-server) 是目前最成熟的开源方案。两种策略：

### 策略 A：Fork 并改造（推荐，如果目标是快速可用）

**优点**：
- 节省 Phase 1 的 60%+ 工作量（存储、爬取、MCP 骨架已实现）
- 继承其 1,200+ stars 的社区验证
- Apache 2.0 许可证允许自由修改和分发

**需要改造的部分**：
- 简化配置（降低首次使用门槛）
- 添加 llms.txt 支持
- 添加版本匹配
- 添加 Recipes 配方系统
- 让 FTS5 作为默认搜索（去掉对嵌入模型的硬依赖）

### 策略 B：从零构建（推荐，如果目标是学习和完全控制）

**优点**：
- 完全掌控架构和代码质量
- 可以做更激进的设计选择
- 更轻量、更聚焦

**需要注意**：Phase 1 工作量显著增大

### 建议

**先选策略 B 做 MVP**，保持轻量。如果遇到瓶颈（如爬取、分块的边界情况过多），再参考 docs-mcp-server 的实现。不盲目 fork，但也不重复造轮子。

---

## 10. 差异化竞争点

与现有方案相比，本项目的独特价值：

| 特性 | Context7 | docs-mcp-server | 本方案 |
|------|----------|-----------------|--------|
| 零配置启动 | 是（SaaS） | 否（需配嵌入模型） | 是（FTS5 默认） |
| 免费无限制 | 否 | 是 | 是 |
| llms.txt 优先 | 否 | 否 | 是 |
| 版本精确匹配 | 否 | 部分 | 是（锁文件） |
| 社区配方 | 否 | 否 | 是（Recipes） |
| 离线使用 | 否 | 是 | 是 |
| 一条命令部署 | 否 | 部分 | 是（npx） |
