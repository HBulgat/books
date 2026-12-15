// 浏览器端飞书公开文档解析：抓 HTML 由代理完成，这里负责解析与转 Markdown。
// 不使用 eval / Function，避免把文档页面内容当代码执行。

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

export function normalizeFeishuUrl(input) {
  let candidate = String(input || "").trim();
  if (!candidate) return null;
  if (candidate.startsWith("//")) candidate = `https:${candidate}`;
  else if (!/^https?:\/\//i.test(candidate)) candidate = `https://${candidate}`;

  let url;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password || url.port) return null;
  url.protocol = "https:";
  if (!FEISHU_HOST.test(url.hostname)) return null;
  if (!FEISHU_DOC_PATH.test(url.pathname)) return null;
  url.hash = "";
  return url.toString();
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
  for (let i = start; i < html.length; i += 1) {
    const ch = html[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === quote) inString = false;
    } else if (ch === '"' || ch === "'" || ch === "`") {
      inString = true;
      quote = ch;
    } else if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return html.slice(start, i + 1);
    }
  }
  throw new Error(`window.${varName} 的大括号未闭合`);
}

// 容错式 JS 对象字面量解析器：支持对象、数组、字符串、数字、
// true/false/null/undefined/NaN/Infinity 以及 Object(...) 包装。
function parseObjectLiteral(text) {
  let i = 0;
  const length = text.length;

  const fail = (message) => {
    throw new Error(`${message}（位置 ${i}）`);
  };
  const skipWs = () => {
    while (i < length && /\s/.test(text[i])) i += 1;
  };

  function readString(quote) {
    i += 1;
    let out = "";
    while (i < length) {
      const ch = text[i];
      if (ch === quote) {
        i += 1;
        return out;
      }
      if (ch === "\\") {
        const next = text[i + 1];
        i += 2;
        switch (next) {
          case "n": out += "\n"; break;
          case "t": out += "\t"; break;
          case "r": out += "\r"; break;
          case "b": out += "\b"; break;
          case "f": out += "\f"; break;
          case "v": out += "\v"; break;
          case "0": out += "\0"; break;
          case "\n": break;
          case "u": {
            if (text[i] === "{") {
              const end = text.indexOf("}", i);
              if (end < 0) fail("\\u{} 缺少右花括号");
              out += String.fromCodePoint(parseInt(text.slice(i + 1, end), 16));
              i = end + 1;
            } else {
              out += String.fromCharCode(parseInt(text.slice(i, i + 4), 16));
              i += 4;
            }
            break;
          }
          case "x": {
            out += String.fromCharCode(parseInt(text.slice(i, i + 2), 16));
            i += 2;
            break;
          }
          default:
            out += next ?? "";
        }
        continue;
      }
      out += ch;
      i += 1;
    }
    fail("字符串未闭合");
  }

  function readNumber() {
    const match = /^-?(?:0[xX][0-9a-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(i));
    if (!match) fail("无法解析数字");
    i += match[0].length;
    if (/^0[xX]/.test(match[0])) return parseInt(match[0], 16);
    return Number(match[0]);
  }

  function readIdentifier() {
    const match = /^[A-Za-z_$][\w$]*/.exec(text.slice(i));
    if (!match) fail("无法识别的表达式");
    i += match[0].length;
    return match[0];
  }

  function readValue() {
    skipWs();
    const ch = text[i];
    if (ch === "{") return readObject();
    if (ch === "[") return readArray();
    if (ch === '"' || ch === "'" || ch === "`") return readString(ch);
    if (ch === "-" || (ch >= "0" && ch <= "9")) return readNumber();

    const word = readIdentifier();
    if (word === "true") return true;
    if (word === "false") return false;
    if (word === "null") return null;
    if (word === "undefined") return undefined;
    if (word === "NaN") return NaN;
    if (word === "Infinity") return Infinity;
    if (word === "Object" || word === "Array") {
      skipWs();
      if (text[i] !== "(") fail(`${word} 后缺少左括号`);
      i += 1;
      const value = readValue();
      skipWs();
      if (text[i] !== ")") fail(`${word} 后缺少右括号`);
      i += 1;
      return value;
    }
    fail(`不支持的表达式 ${word}`);
  }

  function readObject() {
    i += 1;
    const obj = {};
    skipWs();
    if (text[i] === "}") {
      i += 1;
      return obj;
    }
    for (;;) {
      skipWs();
      const ch = text[i];
      let key;
      if (ch === '"' || ch === "'") {
        key = readString(ch);
      } else if (ch === "[") {
        i += 1;
        key = String(readValue());
        skipWs();
        if (text[i] !== "]") fail("计算属性名缺少右括号");
        i += 1;
      } else {
        key = readIdentifier();
      }
      skipWs();
      if (text[i] !== ":") fail("对象键后缺少冒号");
      i += 1;
      const value = readValue();
      obj[key] = value;
      skipWs();
      if (text[i] === ",") {
        i += 1;
        skipWs();
        if (text[i] === "}") {
          i += 1;
          return obj;
        }
        continue;
      }
      if (text[i] === "}") {
        i += 1;
        return obj;
      }
      fail("对象缺少逗号或右括号");
    }
  }

  function readArray() {
    i += 1;
    const arr = [];
    skipWs();
    if (text[i] === "]") {
      i += 1;
      return arr;
    }
    for (;;) {
      arr.push(readValue());
      skipWs();
      if (text[i] === ",") {
        i += 1;
        skipWs();
        if (text[i] === "]") {
          i += 1;
          return arr;
        }
        continue;
      }
      if (text[i] === "]") {
        i += 1;
        return arr;
      }
      fail("数组缺少逗号或右括号");
    }
  }

  return readValue();
}

export function extractDoc(html) {
  const anonymous = html.match(/isAnonymousAccess\s*:\s*["'](\w+)["']/)?.[1];
  if (anonymous === "False") {
    throw new Error("文档未对匿名开放，请把链接分享范围改为「互联网获得链接的人可阅读」");
  }
  if (!html.includes("window.DATA")) {
    throw new Error("页面中没有文档数据，可能被重定向到登录页或文档已删除");
  }

  const data = parseObjectLiteral(grabObjectLiteral(html, "DATA"));
  if (data?.meta?.isDeleted) throw new Error("文档已被删除");
  const doc = data?.clientVars?.data;
  if (!doc?.block_map) throw new Error("文档数据结构不符合预期");
  return { meta: data.meta ?? {}, doc };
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

function imageMarkdown(block, imageContext) {
  const image = block.data?.image ?? {};
  if (!image.token) return "";
  const query =
    `doc=${encodeURIComponent(imageContext.shareUrl)}` +
    `&token=${encodeURIComponent(image.token)}` +
    `&mount=${encodeURIComponent(block.id)}`;
  const caption = plainText(image.caption?.text).trim();
  const alt = escapeAlt(caption || image.name || "图片");
  return `![${alt}](${imageContext.proxyBase}/image?${query})`;
}

export function blocksToMarkdown(doc, imageContext) {
  const blocks = doc.block_map ?? {};
  const sequence = doc.block_sequence?.length ? doc.block_sequence : Object.keys(blocks);
  const warnings = [];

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
      else warnings.push("表格正文未包含在匿名页面数据中，已跳过该表格");
    } else if (type === "view") {
      const rendered = renderView(block, blocks);
      if (rendered) out.push(rendered);
    } else if (type === "code") {
      const fence = "```";
      out.push(`${fence}${languageOf(block)}\n${plainText(dataOfBlock.text).replace(/\s+$/, "")}\n${fence}`);
    } else if (type === "image") {
      const rendered = imageMarkdown(block, imageContext);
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
        out.push(md.split("\n").map((line) => `> ${line}`).join("\n"));
      } else {
        out.push(md);
      }
    }
  }

  return { markdown: out.join("\n\n"), warnings };
}

export function firstPlainText(doc) {
  const blocks = doc.block_map ?? {};
  const sequence = doc.block_sequence ?? Object.keys(blocks);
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

export function headingTitle(doc) {
  const blocks = doc.block_map ?? {};
  const sequence = doc.block_sequence ?? Object.keys(blocks);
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

export function buildFrontmatter({ title, description, pubDate, tags, category, series, order, draft, url }) {
  return [
    "---",
    `title: ${yaml(title)}`,
    `description: ${yaml(description)}`,
    `pubDate: ${pubDate}`,
    `tags: [${(tags || []).map(yaml).join(", ")}]`,
    `category: ${yaml(category || "未分类")}`,
    `series: ${yaml(series || "")}`,
    `order: ${Number.isFinite(Number(order)) ? Number(order) : 0}`,
    `draft: ${draft ? "true" : "false"}`,
    "references:",
    '  - title: "原始飞书文档"',
    '    author: ""',
    `    url: ${yaml(url)}`,
    '    note: "从公开分享链接导入。"',
    "---",
    "",
  ].join("\n");
}

export function slugFromUrl(url) {
  const token = String(url || "").split("/").pop().replace(/[^\w-]/g, "");
  return `feishu-${token.slice(0, 12).toLowerCase()}`;
}

export function mimeExt(mimeType) {
  return MIME_EXT[mimeType] || ".png";
}
