"""纯 Python 的“猜下一个字符”程序。没有 numpy，没有神经网络。

运行：
    python3 examples/guess_next_char.py
"""

from collections import defaultdict

text = "hello world hello python hello transformer"

table = defaultdict(lambda: defaultdict(int))
for current, nxt in zip(text, text[1:]):
    table[current][nxt] += 1


def guess(char):
    if char not in table:
        return None, {}
    options = table[char]
    best = max(options, key=options.get)
    return best, dict(options)


if __name__ == "__main__":
    for char in "helopw":
        best, options = guess(char)
        print(f"{char!r} 后面最常出现 {best!r}，全部统计：{options}")
