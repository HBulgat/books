import { defineCollection, z } from "astro:content";
import { glob } from "astro/loaders";

const reference = z.object({
  title: z.string(),
  author: z.string().default(""),
  url: z.string(),
  note: z.string().default(""),
});

const articles = defineCollection({
  loader: glob({ pattern: "**/*.{md,mdx}", base: "./src/content/articles" }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    pubDate: z.coerce.date(),
    tags: z.array(z.string()).default([]),
    category: z.string().default("未分类"),
    subcategory: z.string().default(""),
    series: z.string().default(""),
    order: z.number().int().default(0),
    draft: z.boolean().default(false),
    references: z.array(reference).default([]),
  }),
});

export const collections = { articles };
