"""读懂一个能训练、会说话的微型 Transformer（纯 Python，零第三方依赖）。

改写自 Andrej Karpathy 的 microgpt：
- 项目说明：https://karpathy.github.io/2026/02/12/microgpt/
- 原始源码：https://gist.github.com/karpathy/8627fe009c40f57531cb18360106ce95

本站版本增加了中文注释、小语料和教学输出；Value 自动求导、RMSNorm、
多头注意力与参数命名沿用原项目，并非独立原创实现。

运行：
    python3 examples/micro_gpt.py

包含：
1. 标量自动求导引擎 Value（支持 +、*、**、exp、log、relu、backward）
2. 字符级分词器（Tokenizer）
3. Token Embedding + Position Embedding
4. RMSNorm + 多头因果自注意力（Multi-Head Causal Self-Attention）+ MLP + 残差连接
5. Adam 优化器 + 交叉熵损失训练循环
6. 温度采样生成（Autoregressive Generation）
"""

import math
import random

random.seed(42)


# ---------------------------------------------------------------------------
# 1. 自动求导引擎（Autograd）：PyTorch loss.backward() 的最小本质
# ---------------------------------------------------------------------------
class Value:
    __slots__ = ("data", "grad", "_children", "_local_grads")

    def __init__(self, data, _children=(), _local_grads=()):
        self.data = float(data)
        self.grad = 0.0
        self._children = _children
        self._local_grads = _local_grads

    def __add__(self, other):
        other = other if isinstance(other, Value) else Value(other)
        return Value(self.data + other.data, (self, other), (1.0, 1.0))

    def __radd__(self, other):
        return self + other

    def __mul__(self, other):
        other = other if isinstance(other, Value) else Value(other)
        return Value(self.data * other.data, (self, other), (other.data, self.data))

    def __rmul__(self, other):
        return self * other

    def __neg__(self):
        return self * -1.0

    def __sub__(self, other):
        return self + (-other)

    def __rsub__(self, other):
        return other + (-self)

    def __truediv__(self, other):
        return self * (other ** -1)

    def __pow__(self, power):
        return Value(self.data ** power, (self,), (power * (self.data ** (power - 1)),))

    def exp(self):
        e = math.exp(self.data)
        return Value(e, (self,), (e,))

    def log(self):
        return Value(math.log(self.data), (self,), (1.0 / self.data,))

    def relu(self):
        return Value(max(0.0, self.data), (self,), (1.0 if self.data > 0 else 0.0,))

    def backward(self):
        topo = []
        visited = set()

        def build(v):
            if v not in visited:
                visited.add(v)
                for child in v._children:
                    build(child)
                topo.append(v)

        build(self)
        self.grad = 1.0
        for v in reversed(topo):
            for child, lg in zip(v._children, v._local_grads):
                child.grad += lg * v.grad


# ---------------------------------------------------------------------------
# 2. 基础线性代数与神经网络积木
# ---------------------------------------------------------------------------
def make_matrix(rows, cols, std=0.08):
    return [[Value(random.gauss(0, std)) for _ in range(cols)] for _ in range(rows)]


def linear(x, w):
    """x: [C], w: [out, C] -> [out]"""
    return [sum(wi * xi for wi, xi in zip(row, x)) for row in w]


def softmax(logits):
    max_val = max(v.data for v in logits)
    exps = [(v - max_val).exp() for v in logits]
    total = sum(exps)
    return [e / total for e in exps]


def rmsnorm(x):
    """均方根归一化，现代大模型（如 LLaMA）常用的稳定数值层"""
    ms = sum(xi * xi for xi in x) / len(x)
    scale = (ms + 1e-5) ** -0.5
    return [xi * scale for xi in x]


# ---------------------------------------------------------------------------
# 3. 模型超参数与权重初始化
# ---------------------------------------------------------------------------
CORPUS = [
    "hello world",
    "hello python",
    "hello transformer",
    "python is fun",
    "transformer is smart",
    "attention is all you need",
    "hello attention",
    "world of python",
]

BOS = "<BOS>"
chars = sorted(set("".join(CORPUS)))
vocab = [BOS] + chars
stoi = {ch: i for i, ch in enumerate(vocab)}
itos = {i: ch for i, ch in enumerate(vocab)}
VOCAB_SIZE = len(vocab)

N_EMBD = 16       # 向量维度 C
N_HEAD = 4        # 注意力头数 H
HEAD_DIM = N_EMBD // N_HEAD
N_LAYER = 1       # Transformer Block 层数
BLOCK_SIZE = 28   # 最大上下文长度 T


def init_model():
    sd = {
        "wte": make_matrix(VOCAB_SIZE, N_EMBD),
        "wpe": make_matrix(BLOCK_SIZE, N_EMBD),
        "lm_head": make_matrix(VOCAB_SIZE, N_EMBD),
    }
    for i in range(N_LAYER):
        sd[f"l{i}.wq"] = make_matrix(N_EMBD, N_EMBD)
        sd[f"l{i}.wk"] = make_matrix(N_EMBD, N_EMBD)
        sd[f"l{i}.wv"] = make_matrix(N_EMBD, N_EMBD)
        sd[f"l{i}.wo"] = make_matrix(N_EMBD, N_EMBD)
        sd[f"l{i}.w1"] = make_matrix(4 * N_EMBD, N_EMBD)
        sd[f"l{i}.w2"] = make_matrix(N_EMBD, 4 * N_EMBD)
    params = [p for mat in sd.values() for row in mat for p in row]
    return sd, params


# ---------------------------------------------------------------------------
# 4. Transformer 单步前向传播（带 KV Cache，天然满足因果掩码）
# ---------------------------------------------------------------------------
def gpt_step(token_id, pos_id, keys, values, sd):
    # 词向量 + 位置向量
    tok_emb = sd["wte"][token_id]
    pos_emb = sd["wpe"][pos_id]
    x = [t + p for t, p in zip(tok_emb, pos_emb)]
    x = rmsnorm(x)

    for i in range(N_LAYER):
        # --- (A) Multi-Head Causal Self-Attention ---
        x_res = x
        x_norm = rmsnorm(x)
        q = linear(x_norm, sd[f"l{i}.wq"])
        k = linear(x_norm, sd[f"l{i}.wk"])
        v = linear(x_norm, sd[f"l{i}.wv"])
        keys[i].append(k)
        values[i].append(v)

        x_attn = []
        for h in range(N_HEAD):
            s = h * HEAD_DIM
            e = s + HEAD_DIM
            q_h = q[s:e]
            k_hist = [kt[s:e] for kt in keys[i]]
            v_hist = [vt[s:e] for vt in values[i]]

            # Q · K^T / sqrt(d_head)
            scores = [
                sum(q_h[j] * k_t[j] for j in range(HEAD_DIM)) / math.sqrt(HEAD_DIM)
                for k_t in k_hist
            ]
            weights = softmax(scores)

            # 加权求和 Value
            head_out = [
                sum(weights[t] * v_hist[t][j] for t in range(len(v_hist)))
                for j in range(HEAD_DIM)
            ]
            x_attn.extend(head_out)

        x = [a + b for a, b in zip(linear(x_attn, sd[f"l{i}.wo"]), x_res)]

        # --- (B) Feed-Forward Network (MLP: C -> 4C -> C) ---
        x_res = x
        x_norm = rmsnorm(x)
        h = [z.relu() for z in linear(x_norm, sd[f"l{i}.w1"])]
        x = [a + b for a, b in zip(linear(h, sd[f"l{i}.w2"]), x_res)]

    logits = linear(x, sd["lm_head"])
    return logits


# ---------------------------------------------------------------------------
# 5. 训练与生成
# ---------------------------------------------------------------------------
def main():
    sd, params = init_model()
    print(f"词表大小: {VOCAB_SIZE}, 总参数量: {len(params)}")

    # Adam 优化器状态
    lr = 0.02
    beta1, beta2, eps = 0.85, 0.99, 1e-8
    m = [0.0] * len(params)
    v = [0.0] * len(params)

    steps = 180
    for step in range(1, steps + 1):
        doc = CORPUS[(step - 1) % len(CORPUS)]
        tokens = [stoi[BOS]] + [stoi[ch] for ch in doc] + [stoi[BOS]]
        n = min(BLOCK_SIZE, len(tokens) - 1)

        keys = [[] for _ in range(N_LAYER)]
        values = [[] for _ in range(N_LAYER)]
        losses = []

        for pos in range(n):
            logits = gpt_step(tokens[pos], pos, keys, values, sd)
            probs = softmax(logits)
            loss_t = -probs[tokens[pos + 1]].log()
            losses.append(loss_t)

        loss = sum(losses) / n
        loss.backward()

        lr_t = lr * (1.0 - step / (steps + 10))
        for idx, p in enumerate(params):
            m[idx] = beta1 * m[idx] + (1.0 - beta1) * p.grad
            v[idx] = beta2 * v[idx] + (1.0 - beta2) * (p.grad ** 2)
            m_hat = m[idx] / (1.0 - beta1 ** step)
            v_hat = v[idx] / (1.0 - beta2 ** step)
            p.data -= lr_t * m_hat / (math.sqrt(v_hat) + eps)
            p.grad = 0.0

        if step in (1, 30, 60, 120, 180):
            print(f"step {step:3d}/{steps} | loss = {loss.data:.4f}")

    # 用训练好的模型生成文本
    print("\n--- 训练后生成测试 ---")
    for prompt in ["hello ", "python ", "attention "]:
        keys = [[] for _ in range(N_LAYER)]
        values = [[] for _ in range(N_LAYER)]
        seq = [stoi[BOS]] + [stoi[ch] for ch in prompt]
        out_chars = list(prompt)

        for pos, tid in enumerate(seq):
            logits = gpt_step(tid, pos, keys, values, sd)

        for pos in range(len(seq), BLOCK_SIZE):
            probs = softmax([l / 0.5 for l in logits])
            weights = [p.data for p in probs]
            nxt = random.choices(range(VOCAB_SIZE), weights=weights, k=1)[0]
            if itos[nxt] == BOS:
                break
            out_chars.append(itos[nxt])
            logits = gpt_step(nxt, pos, keys, values, sd)

        print(f"提示 '{prompt}' -> {''.join(out_chars)}")


if __name__ == "__main__":
    main()
