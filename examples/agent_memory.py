"""Agent 记忆插件：短期窗口、早先摘要、长期记忆检索。

零第三方依赖。运行：python3 examples/agent_memory.py
"""

from itertools import count


def bigrams(text: str) -> set[str]:
    """中文没有空格，用相邻两字做一个粗糙的分词。"""
    if len(text) < 2:
        return {text} if text else set()
    return {text[i:i + 2] for i in range(len(text) - 1)}


class MemoryStore:
    def __init__(self) -> None:
        self._ids = count(1)
        self.items: list[dict] = []

    def add(self, text: str, tags: tuple[str, ...] = ()) -> dict:
        item = {"id": next(self._ids), "text": text, "tags": list(tags)}
        self.items.append(item)
        return item

    def search(self, query: str, limit: int = 3) -> list[dict]:
        query_tokens = bigrams(query)
        scored = []
        for item in self.items:
            haystack = item["text"] + " " + " ".join(item["tags"])
            score = len(query_tokens & bigrams(haystack))
            if score:
                scored.append((score, item))
        scored.sort(key=lambda pair: (-pair[0], pair[1]["id"]))
        return [item for _, item in scored[:limit]]


def summarize(history: list[dict], keep_from: int = 4) -> str:
    """把较早的对话压成几行摘要。真实项目里这一步会调 LLM。"""
    older = history[:-keep_from]
    lines = []
    for msg in older:
        if msg["role"] in ("user", "assistant"):
            snippet = msg["content"].replace("\n", " ")
            lines.append(f"- {msg['role']}: {snippet[:36]}")
    return "早先对话摘要：\n" + "\n".join(lines)


def build_context(
    goal: str,
    history: list[dict],
    store: MemoryStore,
    recent_n: int = 4,
) -> list[dict]:
    """拼出这一轮真正送给模型的消息。"""
    messages = [{"role": "system", "content": "你是一个记得住用户偏好的助手。"}]

    recalled = store.search(goal)
    if recalled:
        facts = "\n".join(f"- {item['text']}" for item in recalled)
        messages.append({"role": "system", "content": "相关记忆：\n" + facts})

    if len(history) > recent_n:
        messages.append({"role": "system", "content": summarize(history, recent_n)})

    messages.extend(history[-recent_n:])
    messages.append({"role": "user", "content": goal})
    return messages


if __name__ == "__main__":
    store = MemoryStore()
    store.add("用户在杭州，出门常带伞", tags=("偏好", "天气"))
    store.add("用户对花生过敏", tags=("偏好", "健康"))
    store.add("项目使用 Python 3.11", tags=("项目",))

    history = [
        {"role": "user", "content": "我住在杭州。"},
        {"role": "assistant", "content": "记下了，杭州。"},
        {"role": "user", "content": "最近老下雨。"},
        {"role": "assistant", "content": "出门记得看天气。"},
        {"role": "user", "content": "昨天那把伞找不到了。"},
        {"role": "assistant", "content": "要不要我提醒你买一把？"},
    ]

    print("=== 这一轮送进模型的上下文 ===\n")
    for msg in build_context("明天出门要带伞吗？", history, store):
        print(f"[{msg['role']}] {msg['content']}\n")
