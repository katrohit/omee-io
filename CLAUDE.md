# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Omee is a marketing landing page for "The Imagination Studio for Young Creators" — an AI-powered creative studio for kids. It's a single-page scrollable site generated via v0.app and auto-synced to Vercel for deployment.

## Commands

```bash
pnpm dev          # Start dev server (localhost:3000)
pnpm build        # Production build
pnpm lint         # ESLint
pnpm start        # Start production server
```

Package manager is **pnpm** (lock file: pnpm-lock.yaml).

## Tech Stack

- **Next.js 16** with App Router, **React 19**, **TypeScript 5**
- **Tailwind CSS 4** (v4 uses `@tailwindcss/postcss` plugin and `@import "tailwindcss"` syntax)
- **shadcn/ui** (New York style, RSC-enabled) with **Radix UI** primitives
- **Lucide React** for icons
- **next-themes** for dark mode
- **react-hook-form + Zod** for form handling/validation
- **Vercel Analytics** for tracking

## Architecture

### Directory Layout

- `app/` — Next.js App Router: `layout.tsx` (root layout, fonts, metadata), `page.tsx` (assembles all sections), `globals.css` (theme variables, custom animations)
- `components/` — Section components that compose the landing page, plus `theme-provider.tsx`
- `lib/utils.ts` — `cn()` helper (clsx + tailwind-merge)

### Page Structure

`page.tsx` renders 8 section components in order: Header → Hero → About → HowItWorks → Features → Vision → CTA → Footer.

### Component Conventions

- Server Components by default; `page.tsx`, `header.tsx`, `hero.tsx`, `cta.tsx`, and `waitlist-dialog.tsx` use `"use client"`
- Data (features, steps, highlights) is defined as inline arrays within each component
- All styling is Tailwind utility classes — no CSS modules
- Path alias: `@/*` maps to project root

### Styling & Theming

- Colors use **OKLCh color space** CSS custom properties defined in `globals.css`
- Light/dark themes via `.dark` class (next-themes)
- Kid-friendly palette: soft purples, pinks, oranges, aquas
- Custom animations: `float`, `pulse-soft`, `glow` (defined in globals.css)
- Fonts: **Poppins** (body), **Geist** (sans fallback), **Geist Mono** (mono)

### Build Config Notes

- `next.config.mjs`: TypeScript errors are ignored during builds (`ignoreBuildErrors: true`), images are unoptimized (static export)
- `app/api/waitlist/route.ts`: POST/GET API for waitlist signups, stores to `waitlist.json` (dev) or `/tmp/waitlist.json` (Vercel)
- `components/waitlist-dialog.tsx`: Radix Dialog modal for email signup, used from Header/Hero via page-level state
- `waitlist.json` is gitignored
