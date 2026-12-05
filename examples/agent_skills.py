"""技能插件与任务规划：ReAct 轨迹 + 按需加载的 SOP。

零第三方依赖。运行：python3 examples/agent_skills.py
"""

# ---------------------------------------------------------------------------
# 1. 工具层
# ---------------------------------------------------------------------------
def weather(city: str) -> str:
    return f"{city} 明天 11°C~19°C，多云转小雨"


def calc(expression: str) -> str:
    values = {"19 - 11": 8, "3 + 5": 8}
    if expression not in values:
        return f"Error: 演示只支持 {list(values)}"
    return str(values[expression])


def checklist(target: str) -> str:
    return f"{target}: 发现 1 处未处理异常、2 处命名问题"


def test(cmd: str) -> str:
    return f"{cmd}: 23 passed, 1 skipped"


TOOLS = {
    "weather": weather,
    "calc": calc,
    "checklist": checklist,
    "test": test,
}


# ---------------------------------------------------------------------------
# 2. 技能层：一个技能 = 一份可复用的 SOP
# ---------------------------------------------------------------------------
SKILLS = {
    "weather_report": {
        "description": "查天气、算温差，再给一句穿衣建议",
        "keywords": ("天气", "穿", "温度", "伞", "温差"),
        "steps": [
            {"thought": "先查天气，别凭感觉说。", "tool": "weather", "args": {"city": "杭州"}},
            {"thought": "有了温度范围，再算昼夜温差。", "tool": "calc", "args": {"expression": "19 - 11"}},
        ],
        "final": "杭州 11~19°C，温差 8°C。穿件风衣，带伞。",
    },
    "code_review": {
        "description": "按检查单过一遍代码，再跑测试",
        "keywords": ("代码", "审查", "review", "bug", "测试"),
        "steps": [
            {"thought": "先按清单看常见问题。", "tool": "checklist", "args": {"target": "utils.py"}},
            {"thought": "静态检查完了，跑一遍测试确认。", "tool": "test", "args": {"cmd": "pytest -q"}},
        ],
        "final": "先修未处理异常，再处理命名；测试目前基本通过。",
    },
    "general": {
        "description": "没有专用技能时的兜底回答",
        "keywords": (),
        "steps": [],
        "final": "这个问题我先按常识回答，暂时没有专用技能可用。",
    },
}


def route(goal: str) -> str:
    """用一个粗糙的关键词匹配模拟技能路由。真实项目里会让模型来选。"""
    best_name, best_score = "general", 0
    for name, skill in SKILLS.items():
        score = sum(1 for word in skill["keywords"] if word in goal)
        if score > best_score:
            best_name, best_score = name, score
    return best_name


# ---------------------------------------------------------------------------
# 3. 执行层：Thought -> Action -> Observation 的 ReAct 轨迹
# ---------------------------------------------------------------------------
def run_skill(goal: str) -> str:
    name = route(goal)
    skill = SKILLS[name]
    print(f"选中技能：{name} —— {skill['description']}\n")

    for index, step in enumerate(skill["steps"], start=1):
        print(f"Step {index}")
        print(f"  Thought:     {step['thought']}")
        print(f"  Action:      {step['tool']}({step['args']})")
        try:
            observation = TOOLS[step["tool"]](**step["args"])
        except Exception as exc:
            observation = f"Error: {exc}"
        print(f"  Observation: {observation}\n")

    return skill["final"]


if __name__ == "__main__":
    print("=== ReAct + 技能插件演示 ===\n")
    answer = run_skill("杭州明天适合穿什么？会不会下雨？")
    print(f"Final: {answer}")
