# 写作与互动组件

文章放在 `src/content/articles/`，支持 Markdown 和 MDX。每篇文章需要 `title`、`description` 和 `pubDate`；`pubDate` 是文章日期，会显示在页面上。`tags` 可选，`draft: true` 可用于暂存草稿。

引用了公开资料时，请在 frontmatter 中填写 `references`，站点会在文末自动渲染“参考资料”：

```yaml
references:
  - title: "资料标题"
    author: "作者"
    url: "https://example.com"
    note: "本文借鉴了其中的哪部分。"
```

## 在 MDX 中加入互动示例

先从文章文件导入组件，再像 HTML 标签一样使用：

```mdx
import NumberExplorer from "../../components/NumberExplorer.astro";

试着调整数值，看看输入如何变化：

<NumberExplorer label="示例数值" min={0} max={20} value={8} step={1} />
```

`NumberExplorer` 是一个无需后端的轻量滑块示例。后续可以按文章需要新增专用的 Astro 组件，再在 MDX 中导入；组件的交互脚本会随静态页面一起发布。

## 在网页里导入飞书文档

站点自带导入页（导航「导入」，路径 `/import/`）：粘贴公开飞书文档链接，点「解析文档」，页面会解析成带 frontmatter 的 Markdown，可以复制或下载 `.md` 文件，另存到 `src/content/articles/` 提交即可。

浏览器不能直连飞书（CORS），所以需要先部署一个轻量代理：

1. 打开 Cloudflare Dashboard → Workers & Pages → Create → Worker，命名如 `feishu-proxy` 并 Deploy。
2. 点 Edit code，把仓库里 `workers/feishu-proxy.js` 的全部内容粘贴进去覆盖默认代码，再 Deploy。
3. 在 `/import/` 页把 Worker 地址（形如 `https://feishu-proxy.xxx.workers.dev`）填进“代理地址”，会保存在本机。
4. 本地调试也可以直接 `node workers/feishu-proxy.js`，然后填 `http://localhost:8787`。

导入页生成的图片走代理的 `/image` 路由（代理会用文档会话下载图片），因此预览和线上显示依赖代理在线；正式发布更推荐下面的清单方式，图片会下载到本地。

## 用清单构建导入（正式发布推荐）

站点会在构建时自动把 `src/data/feishu-sources.json` 中登记的公开飞书文档解析成 Markdown 文章，写进 `src/content/articles/`，并把图片下载到 `public/downloads/feishu/<slug>/`。文档需要先在飞书里把链接分享范围设为「互联网获得链接的人可阅读」。

编辑 `src/data/feishu-sources.json`，加入文档链接：

```json
[
  {
    "url": "https://example.feishu.cn/docx/<token>",
    "slug": "my-feishu-note",
    "title": "我的文章标题",
    "description": "一句话摘要",
    "category": "技术笔记",
    "tags": ["飞书导入", "AI"],
    "series": "系列名",
    "order": 1,
    "date": "2026-12-13",
    "draft": false
  }
]
```

最少只需写 `"https://example.feishu.cn/docx/<token>"` 这样的字符串，其他字段都可以省略。`slug` 决定输出文件名和图片目录，省略时取文档 token。运行 `npm run dev` 或 `npm run build` 时会自动抓取并生成文章；生成的文章带有本站 frontmatter，并把原始飞书链接写进“参考资料”，之后可以像普通文章一样继续编辑。

从清单里删除某个文档后，下次构建会自动清掉对应生成的文章。想刷新正文，重新运行构建即可。图片目录不会自动删除，需要时可手动移除 `public/downloads/feishu/<slug>/`。

支持新版文档 `docx`、旧版 `doc` 和知识库 `wiki` 链接（会自动跟随到实际文档）。正文解析以文档块为准，可以还原标题、列表、待办、引用、代码块、加粗 / 斜体 / 删除线 / 链接和图片。图片会下载到本地并使用相对路径，因此 GitHub Pages 的子路径部署也能正常显示。

限制：匿名页面不返回表格单元格正文，遇到表格会跳过并给出警告；附件只保留文件名提示，不下载附件本体。文档若未对匿名开放、被删除或需要登录，会直接报错，不会尝试绕过权限。手动调试某个链接时也可以运行 `npm run import:feishu -- "<链接>"`，但站点发布以清单为准。
