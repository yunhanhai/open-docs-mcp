/** 数据源适配器接口 — 所有文档源（npm、pypi、github、web）实现此接口 */

/** 库的元信息 */
export interface LibraryMeta {
  id: string;          // 内部标识，如 "npm:react@19.1.0"
  name: string;        // 显示名称
  source: string;      // "npm" | "pypi" | "github" | "web"
  version?: string;
  description?: string;
  homepage?: string;
  repoUrl?: string;
}

/** 抓取到的原始文档 */
export interface RawDocument {
  url: string;         // 来源 URL
  content: string;     // 原始内容
  format: "html" | "markdown" | "text";
  path: string;        // 文档路径，如 "api/hooks/useEffect.md"
}

/** 数据源适配器 */
export interface SourceAdapter {
  /** 适配器名称 */
  name: string;

  /** 解析查询，返回匹配的库列表 */
  resolve(query: string): Promise<LibraryMeta[]>;

  /** 抓取库的文档内容 */
  fetch(library: LibraryMeta): Promise<RawDocument[]>;
}
