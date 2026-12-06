---
name: Deployment topology
description: User-selected hosting arrangement for the IETT web planner and API
---
- The web frontend is hosted on Vercel. The API server is hosted independently on Railway.

**Why:** the user explicitly requested that the project run without depending on Replit runtime hosting.

**How to apply:** keep browser API requests pointed at the Railway origin through `VITE_API_URL`; keep CORS restricted to the user's exact Vercel origin(s), configured on Railway.
