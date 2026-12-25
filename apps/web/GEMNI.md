# Semay Frontend Design & Architecture Rules

## Visual Aesthetic (Strictly Enforced)
- **Theme:** Deep Obsidian Dark Mode (`#05060A` canvas, `#0B0D14` elevated surfaces, `1px solid rgba(255,255,255,0.08)` hairline borders, `#F8FAFC` text, `#94A3B8` muted copy) with a working Dark/Light mode toggle in the navbar and workspace header.
- **Accents:** Electric Indigo (`#6366F1`) for primary CTAs; Emerald (`#10B981`) strictly for live/healthy states; Amber (`#F59E0B`) for building states.
- **Typography:** `Inter` for clean geometric UI and tight-tracked display headings (`tracking-tight`), and `JetBrains Mono` for URLs, commit hashes, logs, ports, and secrets.
- **Zero AI Slop:** NEVER use generic 3-column icon cards, rounded purple-pink gradients, stock photos, or "John Doe" placeholders (use realistic Ethiopian developer names like *Abebe Kebede* or *Sara Tadesse* and domains like `api.shegerpay.et`).

## Tech & Visual Verification
- **Stack:** Next.js 15 App Router, TypeScript, Tailwind CSS, shadcn/ui, Lucide Icons, Framer Motion, and Three.js / HTML5 3D Canvas for the landing page hero.
- **Backend Integration:** Connect all pages to the NestJS REST API (`/api/v1/...`) and WebSocket gateway (`/deployments` namespace for live build logs) using our existing auth/token refresh flow.
- **Visual Self-Check:** After building UI screens, start the dev server and use the browser tool to visually inspect screenshots of both Dark and Light modes to verify spacing, 3D animation smoothness, and zero text overlap.