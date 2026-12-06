"""从零手搓一个最小 Python Agent（零第三方依赖）。

运行方式：
1. 零配置本地演示：python3 mini_agent.py
2. 接入真实大模型：export OPENAI_API_KEY="sk-..." && python3 mini_agent.py
   （可选）自定义兼容接口：export OPENAI_BASE_URL="https://api.deepseek.com/v1" OPENAI_MODEL="deepseek-chat"
"""

import json
import os
import urllib.request


# ── 1. 定义工具（Plugin）──────────────────────────────────────
def plugin_weather(city):
    fake_db = {
        "杭州": "11°C~19°C，多云转小雨",
        "北京": "2°C~10°C，晴",
    }
    if city not in fake_db:
        return f"Error: 未找到 '{city}' 的天气数据，请检查城市名是否写错"
    return fake_db[city]


def plugin_calc(expression):
    table = {"19 - 11": 8, "10 - 2": 8}
    if expression not in table:
        return f"Error: 当前演示只支持计算 {list(table.keys())}"
    return str(table[expression])


PLUGINS = {
    "weather": plugin_weather,
    "calc": plugin_calc,
}


# ── 2. 写给大模型看的规则说明书（System Prompt）─────────────
SYSTEM_PROMPT = """你是一个严谨的 AI 助手。你可以调用以下工具（每次只能选一个）：
1. weather(city): 查询指定城市的明天天气，例如 city="杭州"
2. calc(expression): 计算数学表达式，目前支持 "19 - 11"

你必须严格只返回下面两种 JSON 格式之一，不要附加任何多余解释：
{"type": "call", "plugin": "weather", "args": {"city": "杭州"}}
{"type": "final", "content": "给用户的最终回答"}
""".strip()


# ── 3. 接通大脑（本地演示 vs 真实大模型）──────────────────────
def mock_llm(messages):
    """零配置本地演示大脑：按已拿到的工具结果数量模拟决策过程。"""
    done = sum(1 for m in messages if m["role"] == "plugin")

    if done == 0:
        # 故意拼错城市名，演示下一轮的自我纠错
        return {"type": "call", "plugin": "weather", "args": {"city": "杭洲"}}
    if done == 1:
        # 看到上一步 Error 后，修正为正确的“杭州”
        return {"type": "call", "plugin": "weather", "args": {"city": "杭州"}}
    if done == 2:
        return {"type": "call", "plugin": "calc", "args": {"expression": "19 - 11"}}
    return {
        "type": "final",
        "content": "杭州明天 11~19°C，多云转小雨，昼夜温差 8°C，适合穿风衣，记得带伞。",
    }


def real_llm(messages):
    """零第三方依赖接入真实大模型（支持 OpenAI / DeepSeek / Qwen 等兼容接口）。"""
    api_key = os.environ["OPENAI_API_KEY"]
    base_url = os.environ.get("OPENAI_BASE_URL", "https://api.openai.com/v1").rstrip("/")
    model = os.environ.get("OPENAI_MODEL", "gpt-4o-mini")

    api_messages = [{"role": "system", "content": SYSTEM_PROMPT}]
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
    return json.loads(data["choices"][0]["message"]["content"])


def call_llm(messages):
    return real_llm(messages) if os.environ.get("OPENAI_API_KEY") else mock_llm(messages)


# ── 4. 核心循环引擎（Loop）────────────────────────────────────
def run_agent(user_goal, max_steps=8):
    messages = [{"role": "user", "content": user_goal}]

    for step in range(1, max_steps + 1):
        decision = call_llm(messages)

        if decision["type"] == "final":
            return decision["content"]

        name = decision["plugin"]
        args = decision["args"]
        if name in PLUGINS:
            obs = PLUGINS[name](**args)
        else:
            obs = f"Error: 未知工具 '{name}'"

        print(f"[Step {step}] {name}({args}) -> {obs}")
        messages.append({
            "role": "assistant",
            "content": json.dumps(decision, ensure_ascii=False),
        })
        messages.append({"role": "plugin", "content": str(obs)})

    return "达到最大步数，提前结束。"


if __name__ == "__main__":
    mode = "真实模型" if os.environ.get("OPENAI_API_KEY") else "本地演示"
    print(f"=== Mini Agent（{mode}）===\n")
    print("最终回复:", run_agent("杭州明天适合穿风衣吗？"))
