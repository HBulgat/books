# 技术笔记

一个轻量的个人技术博客。文章使用 Markdown/MDX 编写；互动示例在读者的浏览器中运行，不需要后端。

## 本地预览

```sh
npm install
npm run dev
```

发布前可运行 `npm run build` 检查站点。

## 写一篇文章

复制 `src/content/articles/new-article-template.md`，在 `src/content/articles/` 中另存为 `.md` 或 `.mdx` 文件。文章需要以下 frontmatter：

```md
---
title: "文章标题"
description: "一句话介绍这篇笔记"
pubDate: 2026-12-04
tags: ["学习记录"]
draft: false
references: []
---

从一个问题或踩过的坑开始写……
```

`pubDate` 会显示在文章页和列表页。`draft: true` 的文章不会出现在已发布站点中。引用了公开资料时，请在 `references` 中列出来源，站点会在文末显示“参考资料”。更多写作和互动组件用法见 [`docs/creating-articles.md`](./docs/creating-articles.md)。

也可以把公开飞书文档作为文章源：在站点导航「导入」页粘贴链接解析成 Markdown（需要一个免费的 Cloudflare Worker 代理，见 `workers/feishu-proxy.js`），或在 `src/data/feishu-sources.json` 里登记链接由构建自动导入。详见 [`docs/creating-articles.md`](./docs/creating-articles.md) 的“从公开飞书文档导入文章”。

## GitHub Pages 自动发布

1. 将仓库默认分支设为 `master`，并推送代码。
2. 在仓库 **Settings → Pages → Build and deployment → Source** 中选择 **GitHub Actions**。
3. 后续推送到 `master` 会自动构建并发布；也可以在 **Actions** 中手动运行部署工作流。

工作流会按仓库名称自动设置项目站点路径，并在推送到 `master` 时部署。
