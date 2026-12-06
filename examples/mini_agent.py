"""一个最小 Agent：模型下指令，程序执行工具，再把结果带回来。

运行：
1. 零配置演示：python3 examples/mini_agent.py
2. 接真实模型：先设置 OPENAI_API_KEY，再运行上面的命令
"""

import json
import os
import urllib.request


def plugin_weather(city):
    fake_db = {
        "杭州": "11°C~19°C，多云转小雨",
        "北京": "2°C~10°C，晴",
    }
    if city not in fake_db:
        return f"Error: 未找到 '{city}'"
    return fake_db[city]


def plugin_calc(expression):
    table = {"19 - 11": 8}
    if expression not in table:
        return f"Error: 这个演示只支持 {list(table)}"
    return str(table[expression])


PLUGINS = {"weather": plugin_weather, "calc": plugin_calc}

PLUGIN_DESCRIPTIONS = """你可以调用以下工具，每次选一个：
1. weather(city)：查天气，例如 city="杭州"
2. calc(expression)：算算式，目前只支持 "19 - 11"

只返回下面两种格式之一，不要写解释：
{"type": "call", "plugin": "weather", "args": {"city": "杭州"}}
{"type": "final", "content": "给用户的回答"}
""".strip()


def mock_llm(messages):
    done = 0
    for m in messages:
        if m["role"] == "plugin":
            done += 1

    if done == 0:
        return {"type": "call", "plugin": "weather", "args": {"city": "杭洲"}}
    if done == 1:
        return {"type": "call", "plugin": "weather", "args": {"city": "杭州"}}
    if done == 2:
        return {"type": "call", "plugin": "calc", "args": {"expression": "19 - 11"}}
    return {
        "type": "final",
        "content": "杭州 11~19°C，有雨，温差 8°C，带伞。",
    }


def real_llm(messages):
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
    return json.loads(data["choices"][0]["message"]["content"])


def call_llm(messages):
    if os.environ.get("OPENAI_API_KEY"):
        return real_llm(messages)
    return mock_llm(messages)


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
            obs = f"Error: 未知工具 {name}"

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
