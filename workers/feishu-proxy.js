// 飞书公开文档代理：解决浏览器侧的三个问题
// 1) 飞书页面没有 CORS 头，浏览器直连拿不到；
// 2) 桌面 UA 会被 302 到登录页，需要移动 UA 并跟随重定向收集 Cookie；
// 3) 文档图片需要带文档会话 Cookie 与 Referer 才能下载。
//
// 路由：
//   GET /doc?url=<分享链接>                                   -> 返回文档 SSR HTML
//   GET /image?doc=<分享链接>&token=<图片token>&mount=<块id>   -> 返回图片
//
// 部署（Cloudflare Workers）：
//   Dashboard -> Workers & Pages -> Create -> Worker -> 粘贴本文件 -> Deploy
// 本地调试：
//   node workers/feishu-proxy.js        # 默认 http://localhost:8787
//   PORT=9000 node workers/feishu-proxy.js

const MOBILE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1";
const FEISHU_HOST = /(^|\.)(?:feishu\.cn|feishu\.com|larksuite\.com|larkoffice\.com)$/i;
const FEISHU_DOC_PATH =
  /^\/(?:docx|doc|docs|wiki|sheets|sheet|base|slides|mindnote|mindnotes|file|drive)\/[^/]+/i;

// 同一 Worker 实例内的文档会话缓存（Cookie 约 10 分钟有效）
const sessions =
  globalThis.__feishuSessions || (globalThis.__feishuSessions = new Map());

function corsHeaders(extra = {}) {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,OPTIONS",
    "access-control-allow-headers": "content-type",
    "access-control-max-age": "86400",
    ...extra,
  };
}

function errorResponse(message, status = 400) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...corsHeaders() },
  });
}

function normalizeShareUrl(input) {
  let candidate = String(input || "").trim();
  if (candidate.startsWith("//")) candidate = `https:${candidate}`;
  else if (!/^https?:\/\//i.test(candidate)) candidate = `https://${candidate}`;

  const url = new URL(candidate);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("只支持 http/https 链接");
  }
  if (url.username || url.password || url.port) {
    throw new Error("链接不能包含用户名、密码或端口");
  }
  url.protocol = "https:";
  if (!FEISHU_HOST.test(url.hostname)) throw new Error("这不是飞书 / Lark 文档链接");
  if (!FEISHU_DOC_PATH.test(url.pathname)) throw new Error("链接路径不是文档或知识库");
  url.hash = "";
  return url.toString();
}

function collectCookies(headers, cookies) {
  const list =
    typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : (() => {
          const raw = headers.get("set-cookie");
          return raw ? [raw] : [];
        })();

  for (const cookie of list) {
    const pair = cookie.split(";", 1)[0];
    const eq = pair.indexOf("=");
    if (eq <= 0) continue;
    cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
}

async function fetchDocPage(shareUrl) {
  let current = shareUrl;
  const cookies = new Map();

  for (let hop = 0; hop < 10; hop += 1) {
    const headers = {
      "user-agent": MOBILE_UA,
      "accept-language": "zh-CN,zh;q=0.9",
    };
    if (cookies.size > 0) {
      headers.cookie = [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
    }

    const response = await fetch(current, { headers, redirect: "manual" });
    collectCookies(response.headers, cookies);

    const location = response.headers.get("location");
    if ([301, 302, 303, 307, 308].includes(response.status) && location) {
      current = new URL(location, current).toString();
      continue;
    }
    return {
      response,
      finalUrl: current,
      cookieString: [...cookies].map(([name, value]) => `${name}=${value}`).join("; "),
    };
  }
  throw new Error("重定向次数过多");
}

async function getSession(shareUrl) {
  const cached = sessions.get(shareUrl);
  if (cached && Date.now() - cached.at < 9 * 60 * 1000) return cached;

  const { response, finalUrl, cookieString } = await fetchDocPage(shareUrl);
  if (!response.ok) throw new Error(`抓取文档失败：HTTP ${response.status}`);

  const session = { finalUrl, cookieString, at: Date.now() };
  sessions.set(shareUrl, session);
  return session;
}

async function handleDoc(url) {
  const shareUrl = normalizeShareUrl(url.searchParams.get("url"));
  const { response, finalUrl } = await fetchDocPage(shareUrl);
  const html = await response.text();

  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "x-final-url": finalUrl,
      ...corsHeaders(),
    },
  });
}

async function handleImage(url) {
  const doc = normalizeShareUrl(url.searchParams.get("doc"));
  const token = url.searchParams.get("token");
  const mount = url.searchParams.get("mount");
  if (!token || !mount) return errorResponse("缺少图片 token 或 mount 参数");

  const session = await getSession(doc);
  const imageUrl =
    `https://internal-api-space.feishu.cn/space/api/box/stream/download/v2/cover/${encodeURIComponent(token)}/` +
    `?mount_node_token=${encodeURIComponent(mount)}&mount_point=docx_image` +
    `&width=1280&height=1280&policy=equal&fallback_source=1`;

  const headers = {
    "user-agent": MOBILE_UA,
    referer: session.finalUrl,
  };
  if (session.cookieString) headers.cookie = session.cookieString;

  const response = await fetch(imageUrl, { headers });
  if (!response.ok) return errorResponse(`图片下载失败：HTTP ${response.status}`, 502);

  return new Response(await response.arrayBuffer(), {
    headers: {
      "content-type": response.headers.get("content-type") || "application/octet-stream",
      "cache-control": "public, max-age=86400",
      ...corsHeaders(),
    },
  });
}

async function handle(request) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }

  const url = new URL(request.url);
  try {
    if (url.pathname === "/doc") return await handleDoc(url);
    if (url.pathname === "/image") return await handleImage(url);
    return errorResponse("可用路由：/doc?url=…、/image?doc=…&token=…&mount=…", 404);
  } catch (error) {
    const debug = typeof process !== "undefined" && process.env?.DEBUG;
    const message =
      debug && error?.stack
        ? `${error.message}\n${error.stack}`
        : error?.message || String(error);
    return errorResponse(message);
  }
}

export default { fetch: handle };

// 本地 Node 运行（部署到 Cloudflare 时这段不会执行）
if (typeof addEventListener === "undefined") {
  (async () => {
    const http = await import("node:http");
    const port = Number(process.env.PORT || 8787);

    http.createServer(async (req, res) => {
      try {
        const request = new Request(`http://127.0.0.1:${port}${req.url}`, {
          method: req.method,
          headers: req.headers,
        });
        const response = await handle(request);
        res.statusCode = response.status;
        response.headers.forEach((value, key) => res.setHeader(key, value));
        res.end(Buffer.from(await response.arrayBuffer()));
      } catch (error) {
        res.statusCode = 500;
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.end(JSON.stringify({ error: error?.message || String(error) }));
      }
    }).listen(port, () => {
      console.log(`feishu-proxy 已启动：http://localhost:${port}`);
    });
  })();
}
