#!/usr/bin/env node
import { access, mkdir, writeFile } from "node:fs/promises";
import { dirname, extname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import vm from "node:vm";

const MOBILE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1";
const FEISHU_HOST = /(^|\.)(?:feishu\.cn|feishu\.com|larksuite\.com|larkoffice\.com)$/i;
const FEISHU_DOC_PATH =
  /^\/(?:docx|doc|docs|wiki|sheets|sheet|base|slides|mindnote|mindnotes|file|drive)\/[^/]+/i;
const MIME_EXT = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/svg+xml": ".svg",
};
const BOOLEAN_FLAGS = new Set(["draft", "overwrite"]);

const HELP = `用法: npm run import:feishu -- <分享链接> [选项]

选项:
  --slug <name>        输出文件名，默认 feishu-<token 前 12 位>
  --title <text>       文章标题，默认取文档一级标题或文档标题
  --description <text> 摘要，默认取正文开头
  --category <name>    分类，默认「未分类」
  --tags <a,b>         标签，逗号分隔，默认「飞书导入」
  --series <name>      系列名，默认空
  --order <number>     系列序号，默认 0
  --date <YYYY-MM-DD>  发布日期，默认今天
  --draft              生成草稿（draft: true）
  --overwrite          覆盖已存在的文章文件
  --out <path>         自定义输出文件，默认 src/content/articles/<slug>.md
  --assets-dir <path>  图片输出目录，默认 public/downloads/feishu/<slug>
  --asset-prefix <url> 图片在文章中的路径前缀，默认 ../../downloads/feishu/<slug>
  -h, --help           显示帮助

示例:
  npm run import:feishu -- "https://example.feishu.cn/docx/<token>" --slug my-note --category 技术笔记
`;

function parseArgs(argv) {
  const result = { positionals: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      result.help = true;
    } else if (arg.startsWith("--")) {
      const [key, inline] = arg.slice(2).split("=", 2);
      if (BOOLEAN_FLAGS.has(key)) {
        result[key] = true;
        continue;
      }
      const value = inline ?? argv[++i];
      if (value === undefined) throw new Error(`缺少 --${key} 的值`);
      result[key] = value;
    } else {
      result.positionals.push(arg);
    }
  }
  return result;
}

function normalizeShareUrl(input) {
  let candidate = String(input).trim();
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
  if (!FEISHU_HOST.test(url.hostname)) {
    throw new Error("这不是飞书 / Lark 文档链接");
  }
  if (!FEISHU_DOC_PATH.test(url.pathname)) {
    throw new Error("链接路径不是文档、知识库、表格或多维表格");
  }
  url.hash = "";
  return url.toString();
}

const cookieJar = new Map();

function resetSession() {
  cookieJar.clear();
}

function cookieHeader() {
  return [...cookieJar].map(([name, value]) => `${name}=${value}`).join("; ");
}

function absorbCookies(headers) {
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
    cookieJar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
}

async function request(url, init = {}) {
  let current = url;
  for (let hop = 0; hop < 10; hop++) {
    const headers = {
      "user-agent": MOBILE_UA,
      "accept-language": "zh-CN,zh;q=0.9",
      ...init.headers,
    };
    if (cookieJar.size > 0) headers.cookie = cookieHeader();

    const response = await fetch(current, { ...init, headers, redirect: "manual" });
    absorbCookies(response.headers);

    const location = response.headers.get("location");
    if ([301, 302, 303, 307, 308].includes(response.status) && location) {
      current = new URL(location, current).toString();
      continue;
    }
    return { response, finalUrl: current };
  }
  throw new Error("重定向次数过多");
}

function grabObjectLiteral(html, varName) {
  const at = html.indexOf(`window.${varName}`);
  if (at < 0) throw new Error(`页面中未找到 window.${varName}`);
  const eq = html.indexOf("=", at);
  const start = html.indexOf("{", eq);
  if (start < 0 || start - eq > 60) throw new Error(`window.${varName} 不是对象字面量`);

  let depth = 0;
  let inString = false;
  let escaped = false;
  let quote = "";
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === quote) inString = false;
    } else if (ch === '"' || ch === "'" || ch === "`") {
      inString = true;
      quote = ch;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) return html.slice(start, i + 1);
    }
  }
  throw new Error(`window.${varName} 的大括号未闭合`);
}

function parsePageData(html) {
  const literal = grabObjectLiteral(html, "DATA");
  const sandbox = Object.create(null);
  sandbox.window = Object.create(null);
  sandbox.Object = Object;
  sandbox.Array = Array;
  sandbox.Number = Number;
  sandbox.String = String;
  sandbox.Boolean = Boolean;
  sandbox.JSON = JSON;
  sandbox.parseInt = parseInt;
  sandbox.parseFloat = parseFloat;
  sandbox.isNaN = isNaN;
  sandbox.undefined = undefined;

  const context = vm.createContext(sandbox, {
    codeGeneration: { strings: false, wasm: false },
  });
  vm.runInContext(`window.DATA = ${literal};`, context, { timeout: 10000 });
  return context.window.DATA;
}

function sortedValues(map) {
  return Object.entries(map ?? {})
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([, value]) => value ?? "");
}

function plainText(textObj) {
  return sortedValues(textObj?.initialAttributedTexts?.text).join("");
}

function mdUrl(url) {
  return /[\s()<>]/.test(url) ? `<${url}>` : url;
}

function renderSegment(text, styleIds, apool) {
  if (!text) return "";
  const attrs = styleIds
    .map((id) => apool[String(id)])
    .filter(Boolean)
    .map(([name, value]) => ({ name, value }));

  const component = attrs.find((attr) => attr.name === "inline-component");
  if (component) {
    try {
      const data = JSON.parse(component.value);
      if (data.type === "mention_doc") {
        const title = data.data?.title || text.trim() || "文档";
        const url = data.data?.raw_url || "";
        return url ? `[${title}](${mdUrl(url)})` : title;
      }
      if (data.type === "mention_user") {
        return `@${data.data?.name || "用户"}`;
      }
    } catch {
      // 无法解析的内嵌组件保留原文本
    }
  }

  const equation = attrs.find((attr) => attr.name === "equation");
  if (equation?.value) return `$${equation.value}$`;

  if (!text.trim()) return text;

  const link = attrs.find((attr) => attr.name === "link" && attr.value);
  let out = link ? `[${text}](${mdUrl(link.value)})` : text;

  const isCode = attrs.some((attr) => attr.name === "inline-code" && attr.value === "true");
  if (isCode) return `\`${out}\``;

  if (attrs.some((attr) => attr.name === "bold" && attr.value === "true")) out = `**${out}**`;
  if (attrs.some((attr) => attr.name === "italic" && attr.value === "true")) out = `*${out}*`;
  if (attrs.some((attr) => attr.name === "strikethrough" && attr.value === "true")) {
    out = `~~${out}~~`;
  }
  return out;
}

function richTextToMarkdown(textObj) {
  if (!textObj) return "";
  const attributed = textObj.initialAttributedTexts ?? {};
  const full = sortedValues(attributed.text).join("");
  const code = sortedValues(attributed.attribs).join("");
  if (!code) return full;

  const apool = textObj.apool?.numToAttrib ?? {};
  let cursor = 0;
  let styles = [];
  let out = "";

  for (const match of code.matchAll(/([*+])[0-9a-f]+/gi)) {
    const value = parseInt(match[0].slice(1), 16);
    if (match[1] === "*") {
      styles.push(value);
      continue;
    }
    const slice = full.slice(cursor, cursor + value);
    out += renderSegment(slice, styles, apool);
    cursor += value;
    styles = [];
  }

  if (cursor < full.length) out += full.slice(cursor);
  return out;
}

function languageOf(block) {
  const raw = String(block.data?.language || "plain text").toLowerCase();
  const map = {
    "plain text": "text",
    javascript: "js",
    typescript: "ts",
    "c++": "cpp",
    "c#": "csharp",
    shell: "bash",
  };
  const clean = raw.replace(/[^a-z0-9+#-]/g, "");
  return map[raw] || clean || "text";
}

function renderTable(block, blocks) {
  const rows = block.data?.rows_id ?? [];
  const cols = block.data?.columns_id ?? [];
  const cells = block.data?.cell_set ?? {};
  const lines = [];
  let hasContent = false;

  for (const [rowIndex, rowId] of rows.entries()) {
    const values = cols.map((colId) => {
      const cell = cells[`${rowId}${colId}`];
      const child = cell?.block_id ? blocks[cell.block_id] : undefined;
      const text = richTextToMarkdown(child?.data?.text)
        .replace(/\r?\n/g, " ")
        .replace(/\|/g, "\\|");
      if (text.trim()) hasContent = true;
      return text;
    });
    lines.push(`| ${values.join(" | ")} |`);
    if (rowIndex === 0) lines.push(`| ${cols.map(() => "---").join(" | ")} |`);
  }

  return hasContent ? lines.join("\n") : "";
}

function renderView(block, blocks) {
  const lines = [];
  for (const childId of block.data?.children ?? []) {
    const child = blocks[childId];
    if (child?.data?.type === "file") {
      lines.push(`- 附件：${child.data.file?.name || "文件"}`);
    }
  }
  return lines.join("\n");
}

function escapeAlt(text) {
  return String(text || "图片").replace(/[\\[\]\r\n]/g, " ").trim() || "图片";
}

async function downloadImage(block, context) {
  const image = block.data?.image ?? {};
  if (!image.token) return "";

  const url =
    `https://internal-api-space.feishu.cn/space/api/box/stream/download/v2/cover/${encodeURIComponent(image.token)}/` +
    `?mount_node_token=${encodeURIComponent(block.id)}&mount_point=docx_image` +
    `&width=1280&height=1280&policy=equal&fallback_source=1`;

  const { response } = await request(url, { headers: { referer: context.finalUrl } });
  if (!response.ok) {
    console.warn(`  警告：图片 ${image.token} 下载失败（HTTP ${response.status}），已跳过`);
    return "";
  }

  const bytes = Buffer.from(await response.arrayBuffer());
  const ext =
    MIME_EXT[image.mimeType] || extname(image.name || "") || ".png";
  const filename = `${image.token.slice(0, 16)}-${context.imageIndex++}${ext}`;
  await mkdir(context.assetsDir, { recursive: true });
  await writeFile(join(context.assetsDir, filename), bytes);

  const caption = plainText(image.caption?.text).trim();
  const alt = escapeAlt(caption || image.name || "图片");
  return `![${alt}](${context.assetPrefix}/${filename})`;
}

async function renderBlocks(data, context) {
  const blocks = data.block_map ?? {};
  const sequence = data.block_sequence?.length
    ? data.block_sequence
    : Object.keys(blocks);

  const skip = new Set();
  const markChildren = (id) => {
    for (const childId of blocks[id]?.data?.children ?? []) {
      if (skip.has(childId)) continue;
      skip.add(childId);
      markChildren(childId);
    }
  };
  for (const block of Object.values(blocks)) {
    if (block.data?.type === "table" || block.data?.type === "view") {
      markChildren(block.id);
    }
  }

  const out = [];
  let orderedCount = 0;

  if (process.env.DEBUG) {
    console.log(`序列长度：${sequence.length}，首块：${JSON.stringify(sequence.slice(0, 3))}`);
  }

  for (const id of sequence) {
    if (skip.has(id)) continue;
    const block = blocks[id];
    const dataOfBlock = block?.data;
    if (!dataOfBlock || dataOfBlock.hidden) continue;

    const type = dataOfBlock.type;
    if (type !== "ordered") orderedCount = 0;
    if (type === "page" || type === "revision_container") continue;

    if (type === "divider") {
      out.push("---");
    } else if (type === "table") {
      const rendered = renderTable(block, blocks);
      if (rendered) out.push(rendered);
      else console.warn("  警告：表格正文未包含在匿名页面数据中，已跳过该表格");
    } else if (type === "view") {
      const rendered = renderView(block, blocks);
      if (rendered) out.push(rendered);
    } else if (type === "code") {
      const fence = "```";
      out.push(`${fence}${languageOf(block)}\n${plainText(dataOfBlock.text).replace(/\s+$/, "")}\n${fence}`);
    } else if (type === "image") {
      const rendered = await downloadImage(block, context);
      if (rendered) out.push(rendered);
    } else if (type === "file") {
      out.push(`附件：${dataOfBlock.file?.name || "文件"}`);
    } else {
      const md = richTextToMarkdown(dataOfBlock.text);
      if (!md.trim()) continue;
      if (/^heading[1-9]$/.test(type)) {
        out.push(`${"#".repeat(Number(type.slice(-1)))} ${md}`);
      } else if (type === "bullet") {
        out.push(`- ${md}`);
      } else if (type === "ordered") {
        orderedCount += 1;
        out.push(`${orderedCount}. ${md}`);
      } else if (type === "todo") {
        out.push(`- [${dataOfBlock.done ? "x" : " "}] ${md}`);
      } else if (type === "quote") {
        out.push(
          md
            .split("\n")
            .map((line) => `> ${line}`)
            .join("\n"),
        );
      } else {
        out.push(md);
      }
    }
  }

  return out.join("\n\n");
}

function firstPlainText(data) {
  const blocks = data.block_map ?? {};
  const sequence = data.block_sequence ?? Object.keys(blocks);
  const parts = [];
  for (const id of sequence) {
    const type = blocks[id]?.data?.type;
    if (/^(heading[1-9]|text|quote|bullet|ordered|todo|code)$/.test(type || "")) {
      const text = plainText(blocks[id].data.text).trim();
      if (text) parts.push(text);
    }
  }
  return parts.join(" ");
}

function headingTitle(data) {
  const blocks = data.block_map ?? {};
  const sequence = data.block_sequence ?? Object.keys(blocks);
  for (const id of sequence) {
    const type = blocks[id]?.data?.type;
    if (type === "heading1" || type === "heading2") {
      const text = plainText(blocks[id].data.text).trim();
      if (text) return text;
    }
  }
  return "";
}

function yaml(value) {
  return JSON.stringify(String(value ?? ""));
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export async function importFeishuSource(options = {}) {
  resetSession();

  const shareUrl = normalizeShareUrl(options.url);
  const slug =
    options.slug ||
    `feishu-${shareUrl.split("/").pop().replace(/[^\w-]/g, "").slice(0, 12).toLowerCase()}`;
  const assetsDir = resolve(options.assetsDir || join("public", "downloads", "feishu", slug));
  const assetPrefix = options.assetPrefix || `../../downloads/feishu/${slug}`;
  const outputPath = resolve(options.out || join("src", "content", "articles", `${slug}.md`));

  if ((await exists(outputPath)) && !options.overwrite) {
    throw new Error(`文章已存在：${relative(process.cwd(), outputPath)}，可加 --overwrite 覆盖`);
  }

  const log = options.logger?.info?.bind(options.logger) ?? console.log;
  log(`抓取飞书文档：${shareUrl}`);
  const { response, finalUrl } = await request(shareUrl);
  const html = await response.text();
  if (!response.ok) throw new Error(`抓取失败：HTTP ${response.status}`);

  const anonymous = html.match(/isAnonymousAccess\s*:\s*["'](\w+)["']/)?.[1];
  if (anonymous === "False") {
    throw new Error("文档未对匿名开放，请把链接分享范围改为「互联网获得链接的人可阅读」");
  }
  if (/accounts\.feishu\.cn|accounts\.larksuite\.com/.test(finalUrl)) {
    throw new Error(`被重定向到登录页：${finalUrl}`);
  }
  if (!html.includes("window.DATA")) {
    throw new Error("页面中没有文档数据，文档可能已删除或链接没有匿名阅读权限");
  }

  const data = parsePageData(html);
  if (data.meta?.isDeleted) throw new Error("文档已被删除");
  if (!data.clientVars?.data?.block_map) throw new Error("文档数据结构不符合预期");
  if (process.env.DEBUG) {
    log(`块数：${Object.keys(data.clientVars.data.block_map).length}`);
  }

  const doc = data.clientVars.data;
  const renderContext = {
    assetsDir,
    assetPrefix,
    finalUrl,
    imageIndex: 1,
  };
  const body = await renderBlocks(doc, renderContext);
  const bodyPlain = firstPlainText(doc);
  const title = options.title || headingTitle(doc) || data.meta?.title || `飞书文档 ${slug}`;
  const description = options.description || bodyPlain.replace(/\s+/g, " ").slice(0, 120);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(options.date || "")
    ? options.date
    : new Date().toISOString().slice(0, 10);
  const tags = Array.isArray(options.tags)
    ? options.tags.map(String).map((tag) => tag.trim()).filter(Boolean)
    : String(options.tags || "飞书导入")
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean);
  const order = Number.isFinite(Number(options.order)) ? Number(options.order) : 0;

  const frontmatter = [
    "---",
    `title: ${yaml(title)}`,
    `description: ${yaml(description)}`,
    `pubDate: ${date}`,
    `tags: [${tags.map(yaml).join(", ")}]`,
    `category: ${yaml(options.category || "未分类")}`,
    `series: ${yaml(options.series || "")}`,
    `order: ${order}`,
    `draft: ${options.draft ? "true" : "false"}`,
    "references:",
    '  - title: "原始飞书文档"',
    '    author: ""',
    `    url: ${yaml(shareUrl)}`,
    '    note: "由 import:feishu 从公开分享链接导入。"',
    "---",
    "",
  ].join("\n");

  const marker = `<!-- import:feishu slug=${slug} -->\n\n`;
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${frontmatter}${marker}${body}\n`, "utf8");

  return {
    slug,
    path: outputPath,
    assetsDir,
    imageCount: renderContext.imageIndex - 1,
    title,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(HELP);
    return;
  }

  const result = await importFeishuSource({
    url: args.positionals[0],
    slug: args.slug,
    title: args.title,
    description: args.description,
    category: args.category,
    tags: args.tags,
    series: args.series,
    order: args.order,
    date: args.date,
    draft: args.draft,
    overwrite: args.overwrite,
    out: args.out,
    assetsDir: args["assets-dir"],
    assetPrefix: args["asset-prefix"],
  });

  console.log(`已生成文章：${relative(process.cwd(), result.path)}`);
  console.log(`图片目录：${relative(process.cwd(), result.assetsDir)}（${result.imageCount} 张）`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`错误：${error?.message || error}`);
    if (error?.stack && process.env.DEBUG) console.error(error.stack);
    process.exitCode = 1;
  });
}
