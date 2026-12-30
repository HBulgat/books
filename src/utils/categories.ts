export interface Subcategory {
  id: string;
  name: string;
  description: string;
}

export interface Category {
  id: string;
  name: string;
  description: string;
  color: string;
  soft: string;
  tint: string;
  icon: string;
  subcategories?: Subcategory[];
}

export const categories: Category[] = [
  {
    id: "agent",
    name: "Agent",
    description: "从基础概念出发，拆解 Plugin、Loop、Model、Context、Harness、多代理协作与前沿演进。",
    color: "#8a6b4f",
    soft: "#efe6da",
    tint: "#f9f4eb",
    icon: "✦",
    subcategories: [
      {
        id: "intro",
        name: "简介",
        description: "什么是 Agent、Agent 有什么作用、发展历程与全景架构。",
      },
      {
        id: "plugin",
        name: "Plugin",
        description: "Tool、Skill、MCP、Memory、RAG、Subagent 与 Hooks 等能力扩展。",
      },
      {
        id: "loop",
        name: "Loop",
        description: "最小循环、ReAct、Plan-and-Execute、自纠错、人工介入与状态机编排。",
      },
      {
        id: "model",
        name: "Model",
        description: "模型能力上限、原生工具调用、推理模型、多模型路由与后训练。",
      },
      {
        id: "context",
        name: "Context",
        description: "上下文构成、退化现象、压缩裁剪、外部文件系统与 Prompt Caching。",
      },
      {
        id: "harness",
        name: "Harness",
        description: "运行外壳、沙箱隔离、权限护栏、熔断恢复、Trace 观测与评测体系。",
      },
      {
        id: "multi-agent",
        name: "Multi-Agent",
        description: "单代理与多代理取舍、协作模式、上下文隔离、通信协议与并发管控。",
      },
      {
        id: "case-studies",
        name: "架构拆解",
        description: "Coding、Deep Research、GUI/Browser 与个人后台 Agent 的工程剖析。",
      },
      {
        id: "frontier",
        name: "Agent 前沿发展",
        description: "Computer Use、长程自主运行、自我进化、开放协议与端侧本地 Agent。",
      },
    ],
  },
  {
    id: "data-structures",
    name: "数据结构",
    description: "梳理线性结构、树、图与高级数据结构的核心定义、内存表示、操作复杂度与工程实现。",
    color: "#4a6b5d",
    soft: "#e4ede8",
    tint: "#f3f7f5",
    icon: "◈",
    subcategories: [
      {
        id: "basics",
        name: "基础概念",
        description: "时间复杂度、空间复杂度与算法效率分析基础。",
      },
      {
        id: "linear",
        name: "线性结构",
        description: "数组、链表、栈、队列与哈希表的内存布局与常见操作。",
      },
      {
        id: "tree",
        name: "树",
        description: "二叉树、平衡树、B/B+ 树、堆与字典树的结构与演进。",
      },
      {
        id: "graph",
        name: "图",
        description: "图的基本概念、存储结构、遍历方式以及最短路径与拓扑排序等经典算法。",
      },
      {
        id: "advanced",
        name: "高级结构",
        description: "并查集、跳表、布隆过滤器与线段树等工程常用结构。",
      },
    ],
  },
];

const uncategorized: Category = {
  id: "未分类",
  name: "未分类",
  description: "尚未归入任何分类的文章。",
  color: "#8a8378",
  soft: "#ece8e0",
  tint: "#f7f4ee",
  icon: "◇",
};

export function getCategory(id: string | undefined): Category {
  return categories.find((category) => category.id === id) ?? uncategorized;
}

export function getSubcategory(
  categoryId: string | undefined,
  subcategoryId: string | undefined,
): Subcategory | undefined {
  if (!subcategoryId) return undefined;
  const category = getCategory(categoryId);
  return category.subcategories?.find((sub) => sub.id === subcategoryId);
}

export function sortArticlesInCategory<
  T extends { data: { subcategory?: string; order: number; pubDate: Date } },
>(category: Category, items: T[]): T[] {
  const subOrder = new Map(
    (category.subcategories ?? []).map((sub, index) => [sub.id, index]),
  );
  return [...items].sort((a, b) => {
    const subA = subOrder.get(a.data.subcategory ?? "") ?? Number.MAX_SAFE_INTEGER;
    const subB = subOrder.get(b.data.subcategory ?? "") ?? Number.MAX_SAFE_INTEGER;
    if (subA !== subB) return subA - subB;
    if (a.data.order !== b.data.order) return a.data.order - b.data.order;
    return b.data.pubDate.valueOf() - a.data.pubDate.valueOf();
  });
}

export function groupByCategory<T extends { data: { category?: string } }>(
  items: T[],
): { category: Category; items: T[] }[] {
  const groups = categories.map((category) => ({
    category,
    items: items.filter((item) => (item.data.category ?? "未分类") === category.id),
  }));

  const others = items.filter(
    (item) => !categories.some((category) => category.id === (item.data.category ?? "未分类")),
  );

  if (others.length > 0) groups.push({ category: uncategorized, items: others });

  return groups.filter((group) => group.items.length > 0);
}

export function groupBySubcategory<
  T extends { data: { subcategory?: string; order: number; pubDate: Date } },
>(
  category: Category,
  items: T[],
): { subcategory: Subcategory; items: T[] }[] {
  const subs = category.subcategories ?? [];
  const sortItems = (list: T[]) =>
    [...list].sort(
      (a, b) => a.data.order - b.data.order || b.data.pubDate.valueOf() - a.data.pubDate.valueOf(),
    );

  const groups = subs.map((subcategory) => ({
    subcategory,
    items: sortItems(items.filter((item) => item.data.subcategory === subcategory.id)),
  }));

  const definedIds = new Set(subs.map((sub) => sub.id));
  const others = sortItems(
    items.filter((item) => !item.data.subcategory || !definedIds.has(item.data.subcategory)),
  );

  if (others.length > 0) {
    groups.push({
      subcategory: {
        id: "other",
        name: "其他",
        description: "暂未归入具体二级分类的文章。",
      },
      items: others,
    });
  }

  return groups;
}
