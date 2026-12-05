"""工具插件的工程外壳：重试、超时、幂等、人工确认和调用日志。

零第三方依赖。运行：python3 examples/agent_toolkit.py
"""

import time
import uuid


# ---------------------------------------------------------------------------
# 1. 工具本身：返回值统一成字符串，错误也写成字符串
# ---------------------------------------------------------------------------
SEARCH_STATE = {"calls": 0}


def fake_search(query: str) -> str:
    """模拟一个偶尔超时的搜索接口。"""
    SEARCH_STATE["calls"] += 1
    if SEARCH_STATE["calls"] <= 2:
        raise TimeoutError("上游搜索接口超时")
    return f"找到关于「{query}」的 3 条结果"


DELETED: set[str] = set()


def delete_file(path: str) -> str:
    """模拟删除文件。重复删除同一个路径时直接跳过。"""
    if path in DELETED:
        return f"已删除过 {path}，跳过重复执行"
    DELETED.add(path)
    return f"已删除 {path}"


TOOLS = {
    "search": fake_search,
    "delete_file": delete_file,
}

TOOL_SCHEMAS = {
    "search": {"query": "str"},
    "delete_file": {"path": "str"},
}

CONFIRM_REQUIRED = {"delete_file"}


# ---------------------------------------------------------------------------
# 2. 调用日志：每一步都能回头查
# ---------------------------------------------------------------------------
TRACE: list[dict] = []


def log(event: str, **fields) -> None:
    TRACE.append({"event": event, **fields})
    print(f"[{event}] " + " ".join(f"{k}={v}" for k, v in fields.items()))


# ---------------------------------------------------------------------------
# 3. 统一外壳：校验参数、重试、幂等、人工确认
# ---------------------------------------------------------------------------
def call_tool(
    name: str,
    args: dict,
    *,
    human_confirmed: bool = False,
    max_retries: int = 3,
) -> str:
    call_id = uuid.uuid4().hex[:8]

    if name not in TOOLS:
        return f"Error: 未知工具 {name}"

    expected = set(TOOL_SCHEMAS[name])
    if set(args) != expected:
        return f"Error: {name} 的参数应为 {sorted(expected)}"

    if name in CONFIRM_REQUIRED and not human_confirmed:
        log("blocked", call_id=call_id, tool=name, reason="需要人工确认")
        return f"Error: {name} 需要人工确认后才能执行"

    started = time.monotonic()
    for attempt in range(1, max_retries + 1):
        try:
            result = TOOLS[name](**args)
            log(
                "tool_ok",
                call_id=call_id,
                tool=name,
                attempt=attempt,
                ms=round((time.monotonic() - started) * 1000, 2),
            )
            return result
        except TimeoutError as exc:
            log("tool_timeout", call_id=call_id, tool=name, attempt=attempt, error=str(exc))
            if attempt == max_retries:
                return f"Error: 重试 {attempt} 次仍然超时"
        except Exception as exc:
            log("tool_error", call_id=call_id, tool=name, attempt=attempt, error=str(exc))
            return f"Error: {name} 执行失败 ({exc})"

    return "Error: 不该走到这里"


if __name__ == "__main__":
    print("=== 工具调用演示 ===\n")

    print("1) 搜索：前两次超时，第三次成功")
    print(call_tool("search", {"query": "MCP 教程"}))

    print("\n2) 删除文件：没有确认，拦下来")
    print(call_tool("delete_file", {"path": "./notes.tmp"}))

    print("\n3) 确认后删除，再删一次")
    print(call_tool("delete_file", {"path": "./notes.tmp"}, human_confirmed=True))
    print(call_tool("delete_file", {"path": "./notes.tmp"}, human_confirmed=True))

    print(f"\n共记录 {len(TRACE)} 条调用日志")
