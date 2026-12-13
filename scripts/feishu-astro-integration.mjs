import { readFile, readdir, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { importFeishuSource } from "./import-feishu.mjs";

const CONFIG_PATH = resolve("src/data/feishu-sources.json");
const ARTICLE_DIR = resolve("src/content/articles");

async function removeStaleArticles(expectedSlugs, logger) {
  let files;
  try {
    files = await readdir(ARTICLE_DIR);
  } catch {
    return;
  }

  for (const file of files) {
    if (!/\.mdx?$/.test(file)) continue;
    const path = join(ARTICLE_DIR, file);
    const content = await readFile(path, "utf8");
    const match = content.match(/<!--\s*import:feishu slug=([^\s>]+)\s*-->/);
    if (match && !expectedSlugs.has(match[1])) {
      await unlink(path);
      logger?.info?.(`移除已下线的飞书文章：${file}`);
    }
  }
}

export function feishuImport() {
  return {
    name: "feishu-static-import",
    hooks: {
      "astro:config:setup": async ({ logger }) => {
        let raw;
        try {
          raw = await readFile(CONFIG_PATH, "utf8");
        } catch (error) {
          if (error?.code === "ENOENT") return;
          throw error;
        }

        const sources = JSON.parse(raw);
        if (!Array.isArray(sources)) {
          throw new Error("src/data/feishu-sources.json 必须是一个数组");
        }

        const slugs = new Set();
        for (const source of sources) {
          const options = typeof source === "string" ? { url: source } : source;
          const result = await importFeishuSource({ ...options, overwrite: true, logger });
          slugs.add(result.slug);
        }

        await removeStaleArticles(slugs, logger);
      },
    },
  };
}
