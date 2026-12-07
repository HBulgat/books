import mdx from "@astrojs/mdx";
import { defineConfig } from "astro/config";

const isGitHubPages = process.env.GITHUB_PAGES === "true";
const repositoryName = process.env.GITHUB_REPOSITORY?.split("/")[1];
const owner = process.env.GITHUB_REPOSITORY_OWNER;
const isUserSite = repositoryName?.endsWith(".github.io") ?? false;

export default defineConfig({
  integrations: [mdx()],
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
