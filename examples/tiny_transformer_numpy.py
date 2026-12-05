"""最小 GPT 的前向传播、loss 与采样，纯 NumPy 实现。

运行：
    python3 examples/tiny_transformer_numpy.py

这个脚本不训练权重。它把结构跑通，打印每一步的张量形状，
最后用随机初始化的权重采样一段文本。
"""

import numpy as np

BLOCK_SIZE = 8
D_MODEL = 32
N_HEADS = 4
N_LAYERS = 2
HIDDEN = 4 * D_MODEL
SEED = 7


def softmax(x, axis=-1):
    x = x - np.max(x, axis=axis, keepdims=True)
    e = np.exp(x)
    return e / np.sum(e, axis=axis, keepdims=True)


def layer_norm(x, gamma, beta, eps=1e-5):
    mu = x.mean(axis=-1, keepdims=True)
    var = x.var(axis=-1, keepdims=True)
    return gamma * (x - mu) / np.sqrt(var + eps) + beta


def causal_mask(n):
    return np.triu(np.ones((n, n)) * -1e9, k=1)


def split_heads(x, n_heads):
    """(T, C) -> (h, T, C/h)"""
    t, c = x.shape
    return x.reshape(t, n_heads, c // n_heads).transpose(1, 0, 2)


def merge_heads(x):
    """(h, T, C/h) -> (T, C)"""
    h, t, dh = x.shape
    return x.transpose(1, 0, 2).reshape(t, h * dh)


def self_attention(x, wq, wk, wv, wo, mask):
    """x: (T, C) -> out: (T, C), weights: (h, T, T)"""
    q = split_heads(x @ wq, N_HEADS)
    k = split_heads(x @ wk, N_HEADS)
    v = split_heads(x @ wv, N_HEADS)

    dh = q.shape[-1]
    scores = q @ k.transpose(0, 2, 1) / np.sqrt(dh)
    scores = scores + mask[None, : x.shape[0], : x.shape[0]]
    weights = softmax(scores, axis=-1)
    out = merge_heads(weights @ v)
    return out @ wo, weights


def ffn(x, w1, b1, w2, b2):
    h = np.maximum(0, x @ w1 + b1)
    return h @ w2 + b2


def transformer_block(x, params, mask):
    attn, weights = self_attention(
        x,
        params["wq"],
        params["wk"],
        params["wv"],
        params["wo"],
        mask,
    )
    x = layer_norm(x + attn, params["ln1_gamma"], params["ln1_beta"])
    fed = ffn(x, params["w1"], params["b1"], params["w2"], params["b2"])
    x = layer_norm(x + fed, params["ln2_gamma"], params["ln2_beta"])
    return x, weights


def init_params(vocab_size):
    rng = np.random.default_rng(SEED)
    c = D_MODEL
    params = {
        "wte": rng.normal(0, 0.02, (vocab_size, c)),
        "wpe": rng.normal(0, 0.02, (BLOCK_SIZE, c)),
    }
    for i in range(N_LAYERS):
        params[f"L{i}"] = {
            "wq": rng.normal(0, 0.02, (c, c)),
            "wk": rng.normal(0, 0.02, (c, c)),
            "wv": rng.normal(0, 0.02, (c, c)),
            "wo": rng.normal(0, 0.02, (c, c)),
            "ln1_gamma": np.ones(c),
            "ln1_beta": np.zeros(c),
            "ln2_gamma": np.ones(c),
            "ln2_beta": np.zeros(c),
            "w1": rng.normal(0, 0.02, (c, HIDDEN)),
            "b1": np.zeros(HIDDEN),
            "w2": rng.normal(0, 0.02, (HIDDEN, c)),
            "b2": np.zeros(c),
        }
    params["wout"] = rng.normal(0, 0.02, (c, vocab_size))
    return params


def gpt_forward(tokens, params, verbose=False):
    t = len(tokens)
    if t > BLOCK_SIZE:
        raise ValueError(f"最多 {BLOCK_SIZE} 个 token，收到 {t} 个")

    x = params["wte"][tokens] + params["wpe"][:t]
    if verbose:
        print(f"embedding + position  -> x: {x.shape}")

    mask = causal_mask(BLOCK_SIZE)
    attention_weights = []
    for i in range(N_LAYERS):
        x, weights = transformer_block(x, params[f"L{i}"], mask)
        attention_weights.append(weights)
        if verbose:
            print(f"block {i}              -> x: {x.shape}, attn: {weights.shape}")

    logits = x @ params["wout"]
    if verbose:
        print(f"lm head                -> logits: {logits.shape}")
    return logits, attention_weights


def cross_entropy(logits, targets):
    probs = softmax(logits, axis=-1)
    picked = probs[np.arange(len(targets)), targets]
    return -np.mean(np.log(picked + 1e-9))


def sample(logits, temperature=1.0):
    probs = softmax(logits / temperature, axis=-1)
    return int(np.random.choice(len(probs), p=probs))


def encode(text, stoi):
    return [stoi[c] for c in text]


def decode(ids, itos):
    return "".join(itos[i] for i in ids)


def main():
    corpus = "hello world i like transformer and python"
    chars = sorted(set(corpus))
    stoi = {c: i for i, c in enumerate(chars)}
    itos = {i: c for c, i in stoi.items()}
    vocab_size = len(chars)

    params = init_params(vocab_size)
    tokens = encode("hello wo", stoi)

    print("词表大小:", vocab_size)
    print("输入 token:", tokens, "->", decode(tokens, itos))
    logits, weights = gpt_forward(tokens, params, verbose=True)

    loss = cross_entropy(logits[:-1], np.array(tokens[1:]))
    print("随机权重的 loss:", round(float(loss), 4))

    context = tokens[:4]
    generated = []
    for _ in range(24):
        logits, _ = gpt_forward(context, params)
        nxt = sample(logits[-1], temperature=0.9)
        context.append(nxt)
        context = context[-BLOCK_SIZE:]
        generated.append(nxt)

    print("随机权重生成:", decode(tokens[:4] + generated, itos))
    print("说明：没有训练，所以输出是乱码；结构本身已经跑通。")


if __name__ == "__main__":
    main()
