---
name: website-audit
description: Audits the too-many-cooks website (src/website, Eleventy) for Google AI-search readiness, SEO, crawling, links, mobile, structured data, social cards and unsubstantiated claims, then fixes what it finds. Use when the user says "audit website", "SEO", "AI search", "structured data", "social cards", or from /update-docs (light mode).
---

# Website Audit 🔍

The site is Eleventy: sources in `src/website/src/`, output in `src/website/_site/`.
- Build: `cd src/website && npm run build`
- Dev server: `make website-dev`

🛑 Audit the **generated HTML** in `_site/`, but fix the **sources** (templates, data, markdown). ❌ editing `_site`.

**Modes:**
- **full:** every step below.
- **light** (from `/update-docs`): steps 1–3, 5, 8 and 9 on the pages that changed, plus the homepage.

## 1. 📖 Read the guidelines (every run)
- [Succeeding in AI search](https://developers.google.com/search/blog/2025/05/succeeding-in-ai-search)
- [SEO Starter Guide](https://developers.google.com/search/docs/fundamentals/seo-starter-guide)
- [Using gen-AI content](https://developers.google.com/search/docs/fundamentals/using-gen-ai-content)

## 2. 🤖 AI-search readiness
- **Original, specific content.** Flag thin or duplicated pages.
- **Structure:** descriptive headings, short direct answers to likely questions, lists.
- **Entities:** define the MCP server, agent, lock, plan, message and tag clearly enough for a model to extract.
- **Freshness:** dates and authorship on blog posts; the current version where it matters.

## 3. 🔑 SEO
- Every page gets a unique `<title>` (50–60 chars), a meta description (150–160 chars) and exactly one `<h1>`.
- Images get descriptive `alt` text. Put keywords in naturally; ❌ stuffing.
- Full mode only: check [Google Trends](https://trends.google.com/home) for "MCP server", "multi-agent", "Claude Code" and similar terms.

## 4. 🕷️ Crawling (full)
- `robots.txt` doesn't block docs.
- The sitemap lists every live page and no dead ones.
- ❌ stray `noindex`.

## 5. 🔗 Links and canonicals
- Every internal link resolves.
- `<link rel="canonical">` is on every page.
- No duplicate URLs: with/without trailing slash, `/zh/` mirrors carry `hreflang`.

## 6. 📱 Mobile (full)
- A viewport meta tag; no horizontal overflow at 375px.
- Touch targets ≥ 48px; body text ≥ 16px.

## 7. 🧱 Structured data (full)
- Valid JSON-LD that matches the content:
  - `SoftwareApplication` on the homepage
  - `BlogPosting` on posts (author, `datePublished`, `dateModified`)
  - `BreadcrumbList` on docs

## 8. 🃏 Social cards
- `og:title`, `og:description`, `og:image` (≥ 1200×630), `og:url` and `og:type`.
- `twitter:card`, `twitter:title`, `twitter:description` and `twitter:image`.

## 9. ⚖️ Claims
- Every claim is either backed by a reputable link or true by inspection of this repo, such as "listens on 4040".
- ❌ marketing superlatives with no evidence: rewrite or delete them.
- The footer carries a copyright link to nimblesite.co.

## 10. 🎭 Playwright (full)
- Desktop 1280×720 and mobile 375×667: the homepage and every docs page load with no console errors, and navigation works.
- Take screenshots.

## Report
Group findings as **Fixed** (file:line), **Needs a human** (judgement calls only) and **Passed**. Fix rather than report.
