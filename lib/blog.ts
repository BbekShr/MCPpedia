import fs from 'fs'
import path from 'path'
import matter from 'gray-matter'
import blogIndex from '@/data/blog-index.json'

const blogDir = path.join(process.cwd(), 'content', 'blog')

export type BlogCategory =
  | 'weekly-roundup'
  | 'server-spotlight'
  | 'security-alert'
  | 'trending'
  | 'category-deep-dive'

export interface BlogMeta {
  slug: string
  title: string
  description: string
  hook: string // punchy one-liner for social sharing
  date: string
  updated?: string // optional ISO date for last meaningful edit
  tags: string[]
  category: BlogCategory
  featuredServers: string[]
  readingTime: number // minutes
}

/** A chart a post can place with <Chart id="..." />. Lives in the post's frontmatter. */
export interface BlogChart {
  title: string
  caption: string
  /** A mayaCharts spec. */
  spec: Record<string, unknown>
}

function readCharts(value: unknown): Record<string, BlogChart> {
  const charts: Record<string, BlogChart> = {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) return charts
  for (const [id, raw] of Object.entries(value as Record<string, unknown>)) {
    const c = raw as Partial<BlogChart> | null
    if (c && typeof c.spec === 'object' && c.spec !== null) {
      charts[id] = { title: String(c.title || ''), caption: String(c.caption || ''), spec: c.spec }
    }
  }
  return charts
}

function estimateReadingTime(content: string): number {
  const words = content.trim().split(/\s+/).length
  return Math.max(1, Math.round(words / 238))
}

// Reads the build-time index, NOT content/*.mdx: this runs at request time on
// /sitemap.xml, /llms.txt, /llms-full.txt and /blog, and Cloudflare Workers have
// no filesystem. `npm run content:index` (wired into prebuild) keeps it in sync;
// it is written date-descending, matching the order this used to sort into.
export function getAllBlogPosts(): BlogMeta[] {
  return blogIndex as BlogMeta[]
}

// Reads the post BODY off disk, so it is build-time only. Every segment that
// calls it (/blog/[slug] and its opengraph-image) sets `dynamicParams = false`
// and no `revalidate`, which pins them to prerender — see the note there.
export function getBlogPost(slug: string): { meta: BlogMeta; content: string; charts: Record<string, BlogChart> } | null {
  // Prevent path traversal — only allow alphanumeric, hyphens, underscores
  if (!/^[a-zA-Z0-9_-]+$/.test(slug)) return null

  const filePath = path.join(blogDir, `${slug}.mdx`)

  // Verify the resolved path is still within the blog directory
  if (!filePath.startsWith(blogDir)) return null

  if (!fs.existsSync(filePath)) return null

  const raw = fs.readFileSync(filePath, 'utf-8')
  const { data, content } = matter(raw)

  return {
    meta: {
      slug,
      title: data.title || slug,
      description: data.description || '',
      hook: data.hook || data.description || '',
      date: data.date || '',
      updated: data.updated || undefined,
      tags: data.tags || [],
      category: data.category || 'weekly-roundup',
      featuredServers: data.featuredServers || [],
      readingTime: estimateReadingTime(content),
    },
    content,
    charts: readCharts(data.charts),
  }
}

export function getBlogPostsByCategory(category: BlogCategory): BlogMeta[] {
  return getAllBlogPosts().filter(p => p.category === category)
}
