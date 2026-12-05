"""一个极小的 MCP 风格工具服务器：JSON-RPC、tools/list、tools/call、白名单和流式输出。

不是完整 MCP SDK，只是把协议形状跑通。运行：python3 examples/mcp_mini.py
"""

import json
import subprocess
import sys
import time
import uuid


# MCP 2026-07-28 起，每个请求都要带 _meta。
META = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientInfo": {"name": "mini-host", "version": "0.1.0"},
    "io.modelcontextprotocol/clientCapabilities": {},
}

TOOLS = [
    {
        "name": "search",
        "description": "搜索公开资料，返回摘要文本",
        "inputSchema": {
            "type": "object",
            "properties": {"query": {"type": "string"}},
            "required": ["query"],
        },
    },
    {
        "name": "run_snippet",
        "description": "运行一段白名单内的 Python 片段",
        "inputSchema": {
            "type": "object",
            "properties": {"code": {"type": "string"}},
            "required": ["code"],
        },
    },
]

# 演示用的白名单。真实沙箱要用容器或虚拟机，这里只是把边界画出来。
ALLOWED_SNIPPETS = {"ping": "print('pong')"}


def tool_search(query: str) -> str:
    return f"找到关于「{query}」的 3 条资料"


def tool_run_snippet(code: str) -> str:
    if code not in ALLOWED_SNIPPETS:
        return "Error: 这段代码不在白名单里"
    try:
        proc = subprocess.run(
            [sys.executable, "-c", ALLOWED_SNIPPETS[code]],
            capture_output=True,
            text=True,
            timeout=1,
        )
    except subprocess.TimeoutExpired:
        return "Error: 代码执行超时"
    return proc.stdout.strip() or proc.stderr.strip() or "(无输出)"


def handle(request: dict) -> dict:
    method = request.get("method")
    request_id = request.get("id")

    if method == "tools/list":
        return {
            "jsonrpc": "2.0",
            "id": request_id,
            "result": {"resultType": "complete", "tools": TOOLS},
        }

    if method == "tools/call":
        params = request.get("params", {})
        name = params.get("name")
        args = params.get("arguments", {})

        try:
            if name == "search":
                text = tool_search(**args)
            elif name == "run_snippet":
                text = tool_run_snippet(**args)
            else:
                text = f"Error: 未知工具 {name}"
        except Exception as exc:
            text = f"Error: 参数不对 ({exc})"

        return {
            "jsonrpc": "2.0",
            "id": request_id,
            "result": {
                "content": [{"type": "text", "text": text}],
                "isError": text.startswith("Error:"),
            },
        }

    return {
        "jsonrpc": "2.0",
        "id": request_id,
        "error": {"code": -32601, "message": f"未知方法 {method}"},
    }


def send(method: str, params: dict | None = None) -> dict:
    request = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": method,
        "params": params or {},
        "_meta": META,
    }
    print("→", json.dumps(request, ensure_ascii=False))
    response = handle(request)
    print("←", json.dumps(response, ensure_ascii=False), "\n")
    return response


def stream_answer(text: str):
    for part in text.split("。"):
        if not part:
            continue
        time.sleep(0.02)
        yield part + "。"


if __name__ == "__main__":
    trace_id = uuid.uuid4().hex[:8]
    print(f"=== MCP 风格工具服务器 trace_id={trace_id} ===\n")

    send("tools/list")
    send("tools/call", {"name": "search", "arguments": {"query": "MCP 教程"}})
    send("tools/call", {"name": "run_snippet", "arguments": {"code": "ping"}})
    send("tools/call", {"name": "run_snippet", "arguments": {"code": "__import__('os')"}})

    print("流式输出：", end="", flush=True)
    for chunk in stream_answer("资料找到了，正在整理答案。"):
        print(chunk, end="", flush=True)
    print()
