export interface Category {
  id: string;
  name: string;
  description: string;
  color: string;
  soft: string;
  tint: string;
  icon: string;
}

export const categories: Category[] = [
  {
    id: "c-language",
    name: "C 语言程序设计",
    description: "跟着教材学 C 语言，每篇配一个能动手的交互实验。",
    color: "#9c7c54",
    soft: "#f0e9dd",
    tint: "#faf6ee",
    icon: "⌘",
  },
  {
    id: "llm",
    name: "大语言模型",
    description: "从零理解语言模型、Transformer 和大模型是怎么工作的。",
    color: "#6b7f7a",
    soft: "#e9eeea",
    tint: "#f5f8f5",
    icon: "◈",
  },
  {
    id: "agent",
    name: "AI Agent 智能体",
    description: "从零基础看懂 Agent 怎么思考与调工具，一路深入到 ReAct、记忆、MCP 与工程实践。",
    color: "#8a6b4f",
    soft: "#efe6da",
    tint: "#f9f4eb",
    icon: "✦",
  },
  {
    id: "mysql",
    name: "MySQL 核心原理",
    description: "结合高频面试考点，从架构、B+ 树索引、事务与 MVCC、锁、三大日志到 Buffer Pool 与高可用系统讲透。",
    color: "#a26850",
    soft: "#f3e7e0",
    tint: "#fbf3ee",
    icon: "⬡",
  },
  {
    id: "data-structure",
    name: "数据结构",
    description: "从线性表、栈与队列到树、图与散列，用可动手的实验讲清每种结构解决什么问题。",
    color: "#6b7f7a",
    soft: "#e9eeea",
    tint: "#f5f8f5",
    icon: "◉",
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
