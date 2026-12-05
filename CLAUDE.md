# Working in this repo

Read [PLAN.md](PLAN.md) first. It is the source of truth for scope, phases and rules.

- Next.js 16 differs from older versions: read `AGENTS.md` and the guides in `node_modules/next/dist/docs/` before changing routing, caching or proxy code.
- One branch and one pull request per phase. Never push to main. Stop for the owner's review after each phase.
- Ask the owner before spending money, registering anything, sending messages to real people, deleting data or changing live DNS.
- No secrets in the repo or chat. They go in Vercel, GitHub and Cloudflare settings. `.env.example` lists them.
- Customer-facing text in Brazilian Portuguese; code, comments, commits and docs in English.
- Times stored in UTC; market dates in `America/Sao_Paulo`; owner's zone `Australia/Sydney`.
- Before committing: `npm run lint && npm run typecheck && npm run format:check && npm test && npm run build`.
- End each phase with a plain-language note in `docs/progress.md`.
- The "good buys" screening rules are not decided yet. Don't invent final rules; keep placeholders labelled "regras provisórias".
