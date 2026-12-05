"""
从零手搓一个极简 AI Agent：Agent = LLM + Loop + Plugin
无需安装任何第三方库（仅用 Python 标准库）。

运行方式：
1. 零配置体验（内置模拟决策）：
   python3 examples/mini_agent.py

2. 接入真实大模型（OpenAI 兼容接口）：
   export OPENAI_API_KEY="你的key"
   # 可选：export OPENAI_BASE_URL="https://api.openai.com/v1"
   # 可选：export OPENAI_MODEL="gpt-4o-mini"
   python3 examples/mini_agent.py
"""

import json
import os
import urllib.request


# ==========================================
# 1. Plugin 层：给 Agent 挂载可插拔能力
# ==========================================
def plugin_weather(city: str) -> str:
    """查询城市天气"""
    fake_db = {
        "杭州": "11°C~19°C，多云转小雨，东北风 3 级",
        "北京": "2°C~10°C，晴，北风 4 级",
    }
    if city not in fake_db:
        return f"Error: 未找到城市 '{city}'，可选城市: {list(fake_db.keys())}"
    return fake_db[city]


def plugin_calc(expression: str) -> str:
    """精确计算数学表达式"""
    try:
        return str(eval(expression, {"__builtins__": {}}, {}))
    except Exception as e:
        return f"Error: 计算失败 ({e})"


PLUGINS = {
    "weather": plugin_weather,
    "calc": plugin_calc,
}

PLUGIN_DESCRIPTIONS = """
你可以调用以下 Plugin（每次选一个，或直接给出最终答案）：
1. weather(city: str) -> 查询城市天气
2. calc(expression: str) -> 计算数学表达式，如 "19 - 11"

请严格返回以下两种 JSON 之一，不要输出多余文字：
- 调用插件：{"type": "call", "plugin": "插件名", "args": {...}}
- 给出最终答复：{"type": "final", "content": "给用户的最终回答"}
""".strip()


# ==========================================
# 2. LLM 层：支持零配置 Mock 模式，也支持真实 API
# ==========================================
def mock_llm(messages: list[dict]) -> dict:
    obs_count = len([m for m in messages if m["role"] == "plugin"])
    if obs_count == 0:
        return {"type": "call", "plugin": "weather", "args": {"city": "杭洲"}}  # 故意错字演示纠错
    if obs_count == 1:
        return {"type": "call", "plugin": "weather", "args": {"city": "杭州"}}
    if obs_count == 2:
        return {"type": "call", "plugin": "calc", "args": {"expression": "19 - 11"}}
    return {
        "type": "final",
        "content": "杭州明天 11~19°C 多云转小雨，昼夜温差 8°C，非常适合穿防风风衣并记得带伞。",
    }


def real_llm(messages: list[dict]) -> dict:
    api_key = os.environ["OPENAI_API_KEY"]
    base_url = os.environ.get("OPENAI_BASE_URL", "https://api.openai.com/v1").rstrip("/")
    model = os.environ.get("OPENAI_MODEL", "gpt-4o-mini")

    api_messages = [{"role": "system", "content": PLUGIN_DESCRIPTIONS}]
    for msg in messages:
        role = "user" if msg["role"] in ("user", "plugin") else "assistant"
        prefix = "[Plugin 返回] " if msg["role"] == "plugin" else ""
        api_messages.append({"role": role, "content": prefix + msg["content"]})

    payload = json.dumps({
        "model": model,
        "messages": api_messages,
        "response_format": {"type": "json_object"},
        "temperature": 0.2,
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


def call_llm(messages: list[dict]) -> dict:
    if os.environ.get("OPENAI_API_KEY"):
        return real_llm(messages)
    return mock_llm(messages)


# ==========================================
# 3. Loop 层：极简、稳定、带安全保护的调度循环
# ==========================================
def run_agent(user_goal: str, max_steps: int = 8) -> str:
    messages = [{"role": "user", "content": user_goal}]

    for step in range(1, max_steps + 1):
        try:
            decision = call_llm(messages)
        except Exception as e:
            return f"Error: 调用 LLM 失败 ({e})"

        if decision.get("type") == "final":
            return decision.get("content", "")

        name = decision.get("plugin", "")
        args = decision.get("args", {})
        print(f"[Step {step}] 调用 Plugin: {name}({args})")

        if name not in PLUGINS:
            obs = f"Error: 未知 Plugin '{name}'，可用: {list(PLUGINS.keys())}"
        else:
            try:
                obs = PLUGINS[name](**args)
            except Exception as e:
                obs = f"Error: Plugin 执行异常 ({e})"

        print(f"[Step {step}] Plugin 返回: {obs}")
        messages.append({"role": "assistant", "content": json.dumps(decision, ensure_ascii=False)})
        messages.append({"role": "plugin", "content": str(obs)})

    return "已达到最大执行步数（max_steps），任务提前终止。"


if __name__ == "__main__":
    mode = "真实大模型模式" if os.environ.get("OPENAI_API_KEY") else "零配置本地演示模式"
    print(f"=== 启动 Mini Agent ({mode}) ===\n")
    answer = run_agent("杭州明天适合穿风衣吗？顺便帮我算一下昼夜温差。")
    print("\n最终回复:", answer)
