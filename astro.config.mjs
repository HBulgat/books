import fs from "node:fs";
import path from "node:path";
import mdx from "@astrojs/mdx";
import { defineConfig } from "astro/config";

const isGitHubPages = process.env.GITHUB_PAGES === "true";
const repositoryName = process.env.GITHUB_REPOSITORY?.split("/")[1];
const owner = process.env.GITHUB_REPOSITORY_OWNER;
const isUserSite = repositoryName?.endsWith(".github.io") ?? false;

function localArticlesApiPlugin() {
  const articlesDir = path.resolve(process.cwd(), "src/content/articles");
  const isValidFilename = (name) =>
    /^[a-zA-Z0-9][a-zA-Z0-9._-]*\.(md|mdx)$/.test(name) && !name.includes("..");

  const readJsonBody = (req) =>
    new Promise((resolve, reject) => {
      let data = "";
      req.on("data", (chunk) => {
        data += chunk;
        if (data.length > 5 * 1024 * 1024) {
          reject(new Error("Payload too large"));
        }
      });
      req.on("end", () => {
        try {
          resolve(data ? JSON.parse(data) : {});
        } catch (err) {
          reject(err);
        }
      });
      req.on("error", reject);
    });

  return {
    name: "local-articles-api",
    configureServer(server) {
      server.middlewares.use("/api/articles", async (req, res, next) => {
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        try {
          const reqUrl = new URL(req.url || "/", "http://localhost");
          if (req.method === "GET") {
            const entries = fs.existsSync(articlesDir) ? fs.readdirSync(articlesDir) : [];
            const articles = entries
              .filter((f) => /\.(md|mdx)$/.test(f) && f !== "new-article-template.md")
              .sort()
              .map((filename) => {
                const raw = fs.readFileSync(path.join(articlesDir, filename), "utf-8");
                return {
                  filename,
                  slug: filename.replace(/\.(md|mdx)$/, ""),
                  raw,
                };
              });
            res.statusCode = 200;
            res.end(JSON.stringify({ ok: true, mode: "local", articles }));
            return;
          }

          if (req.method === "POST") {
            const body = await readJsonBody(req);
            const filename = String(body.filename || "").trim();
            const raw = String(body.raw ?? "");
            if (!isValidFilename(filename)) {
              res.statusCode = 400;
              res.end(JSON.stringify({ ok: false, error: "文件名不合法，仅支持字母、数字、._- 且以 .md 或 .mdx 结尾" }));
              return;
            }
            const target = path.join(articlesDir, filename);
            if (fs.existsSync(target)) {
              res.statusCode = 409;
              res.end(JSON.stringify({ ok: false, error: `文件 ${filename} 已存在` }));
              return;
            }
            fs.mkdirSync(articlesDir, { recursive: true });
            fs.writeFileSync(target, raw, "utf-8");
            res.statusCode = 201;
            res.end(JSON.stringify({ ok: true, filename, slug: filename.replace(/\.(md|mdx)$/, "") }));
            return;
          }

          if (req.method === "PUT") {
            const body = await readJsonBody(req);
            const filename = String(body.filename || "").trim();
            const originalFilename = String(body.originalFilename || filename).trim();
            const raw = String(body.raw ?? "");
            if (!isValidFilename(filename) || !isValidFilename(originalFilename)) {
              res.statusCode = 400;
              res.end(JSON.stringify({ ok: false, error: "文件名不合法，仅支持字母、数字、._- 且以 .md 或 .mdx 结尾" }));
              return;
            }
            const target = path.join(articlesDir, filename);
            const origTarget = path.join(articlesDir, originalFilename);
            if (filename !== originalFilename && fs.existsSync(target)) {
              res.statusCode = 409;
              res.end(JSON.stringify({ ok: false, error: `目标文件名 ${filename} 已存在` }));
              return;
            }
            fs.mkdirSync(articlesDir, { recursive: true });
            fs.writeFileSync(target, raw, "utf-8");
            if (filename !== originalFilename && fs.existsSync(origTarget)) {
              fs.unlinkSync(origTarget);
            }
            res.statusCode = 200;
            res.end(JSON.stringify({ ok: true, filename, slug: filename.replace(/\.(md|mdx)$/, "") }));
            return;
          }

          if (req.method === "DELETE") {
            const filename = String(reqUrl.searchParams.get("filename") || "").trim();
            if (!isValidFilename(filename)) {
              res.statusCode = 400;
              res.end(JSON.stringify({ ok: false, error: "文件名不合法" }));
              return;
            }
            const target = path.join(articlesDir, filename);
            if (!fs.existsSync(target)) {
              res.statusCode = 404;
              res.end(JSON.stringify({ ok: false, error: `文件 ${filename} 不存在` }));
              return;
            }
            fs.unlinkSync(target);
            res.statusCode = 200;
            res.end(JSON.stringify({ ok: true, filename }));
            return;
          }

          next();
        } catch (err) {
          res.statusCode = 500;
          res.end(JSON.stringify({ ok: false, error: err?.message || String(err) }));
        }
      });
    },
  };
}

export default defineConfig({
  integrations: [mdx()],
  vite: {
    plugins: [localArticlesApiPlugin()],
  },
  markdown: {
    shikiConfig: {
      themes: {
        light: "github-light",
        dark: "github-dark",
      },
    },
  },
  devToolbar: { enabled: false },
  site: isGitHubPages && owner ? `https://${owner}.github.io` : undefined,
  base: isGitHubPages && repositoryName && !isUserSite ? `/${repositoryName}` : "/",
});
