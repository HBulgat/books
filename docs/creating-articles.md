# 写作与互动组件

文章放在 `src/content/articles/`，支持 Markdown 和 MDX。每篇文章需要 `title`、`description` 和 `pubDate`；`tags` 可选，`draft: true` 可用于暂存草稿。`pubDate` 表示整理/发布日期，不代表逐篇写作用时。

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
