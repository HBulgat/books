"""给 Agent 加一层结构化输出校验，避免模型多说一句就把 Loop 带崩。

零第三方依赖。运行：python3 examples/structured_agent.py
设置 OPENAI_API_KEY 后会自动切到真实接口。
"""

import ast
import json
import operator
import os
import urllib.request


# ---------------------------------------------------------------------------
# 1. 工具层：插件和它们各自接受的参数
# ---------------------------------------------------------------------------
def plugin_weather(city: str) -> str:
    fake_db = {
        "杭州": "11°C~19°C，多云转小雨",
        "北京": "2°C~10°C，晴",
    }
    if city not in fake_db:
        return f"Error: 未找到 '{city}'，可选城市: {list(fake_db.keys())}"
    return fake_db[city]


def safe_calc(expression: str) -> str:
    """只放开数字和四则运算，不用 eval。"""
    if len(expression) > 80:
        raise ValueError("表达式太长")

    ops = {
        ast.Add: operator.add,
        ast.Sub: operator.sub,
        ast.Mult: operator.mul,
        ast.Div: operator.truediv,
    }

    def walk(node):
        if isinstance(node, ast.Expression):
            return walk(node.body)
        if isinstance(node, ast.Constant) and type(node.value) in (int, float):
            return node.value
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub):
            return -walk(node.operand)
        if isinstance(node, ast.BinOp) and type(node.op) in ops:
            left = walk(node.left)
            right = walk(node.right)
            if isinstance(node.op, ast.Div) and right == 0:
                raise ValueError("不能除以 0")
            return ops[type(node.op)](left, right)
        raise ValueError("只支持数字和 + - * /")

    return str(walk(ast.parse(expression, mode="eval")))


def plugin_calc(expression: str) -> str:
    try:
        return safe_calc(expression)
    except Exception as exc:
        return f"Error: 算不了 ({exc})"


PLUGINS = {"weather": plugin_weather, "calc": plugin_calc}
PLUGIN_ARGS = {"weather": ("city",), "calc": ("expression",)}

PLUGIN_DESCRIPTIONS = """你是一个会调用工具的助手。
可用插件：
- weather(city: str)：查天气
- calc(expression: str)：算四则运算，只支持数字和 + - * /

每轮只返回一个 JSON，不要写解释文字：
{"type": "call", "plugin": "插件名", "args": {...}}
或者：
{"type": "final", "content": "最终回答"}

字段名、类型、插件名必须完全准确。""".strip()


# ---------------------------------------------------------------------------
# 2. 模型层：先拿到原始文本，校验交给下面的门去做
# ---------------------------------------------------------------------------
def mock_llm(messages: list[dict]) -> str:
    outputs = [
        '好的，我查一下：{"type": "call", "plugin": "weather", "args": {"city": "杭州"}}',
        '{"type": "call", "plugin": "weather", "args": {"city": "杭州"}}',
        '{"type": "call", "plugin": "calc", "args": {"expression": "19 - 11"}}',
        '{"type": "final", "content": "杭州 11~19°C，温差 8°C，带把伞。"}',
    ]
    index = len([m for m in messages if m["role"] in ("plugin", "repair")])
    return outputs[min(index, len(outputs) - 1)]


def real_llm(messages: list[dict]) -> str:
    api_key = os.environ["OPENAI_API_KEY"]
    base_url = os.environ.get("OPENAI_BASE_URL", "https://api.openai.com/v1").rstrip("/")
    model = os.environ.get("OPENAI_MODEL", "gpt-4o-mini")

    api_messages = [{"role": "system", "content": PLUGIN_DESCRIPTIONS}]
    for msg in messages:
        role = "assistant" if msg["role"] == "assistant" else "user"
        api_messages.append({"role": role, "content": msg["content"]})

    payload = json.dumps({
        "model": model,
        "messages": api_messages,
        "response_format": {"type": "json_object"},
        "temperature": 0,
    }).encode("utf-8")

    req = urllib.request.Request(
        f"{base_url}/chat/completions",
        data=payload,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    return data["choices"][0]["message"]["content"]


def call_llm(messages: list[dict]) -> str:
    if os.environ.get("OPENAI_API_KEY"):
        return real_llm(messages)
    return mock_llm(messages)


# ---------------------------------------------------------------------------
# 3. 校验层：模型输出先过这道门，再进 Loop
# ---------------------------------------------------------------------------
def validate_decision(raw: str) -> tuple[dict | None, str]:
    try:
        decision = json.loads(raw)
    except json.JSONDecodeError:
        return None, "不是合法的 JSON"

    if not isinstance(decision, dict):
        return None, "顶层必须是对象"

    kind = decision.get("type")
    if kind == "final":
        if set(decision) != {"type", "content"}:
            return None, "final 只能有 type 和 content"
        if not isinstance(decision["content"], str):
            return None, "content 必须是字符串"
        return decision, ""

    if kind == "call":
        if set(decision) != {"type", "plugin", "args"}:
            return None, "call 只能有 type、plugin、args"
        name = decision["plugin"]
        if name not in PLUGINS:
            return None, f"未知插件 {name}"
        if not isinstance(decision["args"], dict):
            return None, "args 必须是对象"
        expected = set(PLUGIN_ARGS[name])
        if set(decision["args"]) != expected:
            return None, f"{name} 的参数应为 {sorted(expected)}"
        if not all(isinstance(decision["args"][key], str) for key in expected):
            return None, "参数值必须是字符串"
        return decision, ""

    return None, "type 只能是 call 或 final"


def repair_message(raw: str, error: str) -> dict:
    return {
        "role": "repair",
        "content": f"上次输出不合法：{error}\n原始输出：{raw}\n请只返回合法 JSON，不要解释。",
    }


# ---------------------------------------------------------------------------
# 4. Loop 层：带格式修复、重复动作拦截和步数上限
# ---------------------------------------------------------------------------
def run_agent(user_goal: str, max_steps: int = 8) -> str:
    messages = [{"role": "user", "content": user_goal}]
    seen: set[str] = set()

    for step in range(1, max_steps + 1):
        raw = call_llm(messages)
        decision, error = validate_decision(raw)

        if error:
            print(f"[Step {step}] 格式不对：{error}；让模型重写一次")
            messages.append(repair_message(raw, error))
            continue

        fingerprint = json.dumps(decision, ensure_ascii=False, sort_keys=True)
        if fingerprint in seen:
            return "卡住了：同一个动作重复出现，提前结束。"
        seen.add(fingerprint)

        if decision["type"] == "final":
            return decision["content"]

        name = decision["plugin"]
        args = decision["args"]
        try:
            observation = PLUGINS[name](**args)
        except Exception as exc:
            observation = f"Error: 插件异常 ({exc})"

        print(f"[Step {step}] {name}({args}) -> {observation}")
        messages.append({"role": "assistant", "content": json.dumps(decision, ensure_ascii=False)})
        messages.append({"role": "plugin", "content": observation})

    return "达到最大步数，任务提前结束。"


if __name__ == "__main__":
    mode = "真实接口" if os.environ.get("OPENAI_API_KEY") else "本地演示"
    print(f"=== Structured Agent（{mode}）===\n")
    print("最终回复:", run_agent("杭州明天适合穿风衣吗？顺便算一下昼夜温差。"))
