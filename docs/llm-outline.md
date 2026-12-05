# 从零手搓 Transformer · 慢教程大纲

## 重置说明

前一版把矩阵、形状、公式和动画一次性塞进来，太难读。现在重置成 5 篇慢教程：

- 每篇只引入一个新东西。
- 每篇最多一个动画，动画必须服务于那一篇的核心问题。
- 先写代码，再解释术语。
- 目标仍然是：读完能自己写出一个最小 Transformer。

## 文章清单

| 序 | 文章 | 这一篇只解决什么 |
| --- | --- | --- |
| 00 | 先写一个会猜字的程序 | 用纯 Python 统计“某个字后面最常跟什么” |
| 01 | 把字变成数字 | 字符编号和词向量的最小版本 |
| 02 | 让程序看上下文 | Attention 的最小版本：给别的字打分再抄信息 |
| 03 | 把零件拼起来 | 一个 block 长什么样，怎么堆成 Transformer |
| 04 | 让它真的学 | loss、采样、训练大循环 |

## 配套代码

- `examples/guess_next_char.py`：第 00 篇，纯 Python，20 行左右。
- `examples/tiny_transformer_numpy.py`：第 03–04 篇，完整的最小 GPT 前向、loss 和采样。

## 写作规则

1. 开头先说“这一篇不解决什么”，把范围收窄。
2. 用能运行的代码带出概念，不用抽象定义开场。
3. 术语第一次出现时用一句大白话解释。
4. 每篇结尾写清楚“你现在能自己写出什么”。

## frontmatter

```yaml
---
title: "..."
description: "..."
pubDate: 2026-12-05
tags: ["大语言模型", "Transformer", "零基础"]
category: "llm"
series: "从零手搓 Transformer"
order: 0
draft: false
---
```

`order` 从 0 开始，按 00–04 递增。
