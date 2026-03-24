# Agent Guidelines

A Reverse Proxy with built in request/response logging, parallel request and high throughput support.
Support for hooks to pass custom typescript logic to transform incoming/outgoing requests / responses.
built in dashboard to analyze / follow / filter / search through logs.

<important when="writing javascript or typescript">default to Bun instead of Node.js.</important>
<important when="installing dependencies">use `bun install` instead of npm, yarn, or pnpm.</important>
<important when="running scripts">use `bun run <script>` or `bun <file>` instead of npm run, node, or ts-node.</important>
<important when="running one-off package commands">use `bunx <package> <command>` instead of npx.</important>
<important when="writing typescript">use bun as package manager, runtime and for file/process/database/redis/CRON APIs via Bun.</important>
<important when="loading environment variables">Bun automatically loads `.env`, so do not add dotenv.</important>
<important when="writing server endpoints / proxying code">use `Bun.serve()` and do not use Nitro or Express.</important>
<important when="building HTTP servers">use `Bun.serve()`.</important>
<important when="building frontend / ui">use Bun full stack server `Bun.serve` with plain ts, css, and html. Prefer Bun HTML imports and do not use Vite.</important>
<important when="handling websockets">use Bun's built-in WebSocket support, do not use `ws`.</important>
<important when="handling logs">use evlog (https://evlog.dev).</important>
<important when="working with sqlite">use `bun:sqlite` instead of `better-sqlite3`.</important>
<important when="working with redis">use `Bun.redis` instead of `ioredis`.</important>
<important when="working with postgres">use `Bun.sql` instead of `pg` or `postgres.js`.</important>
<important when="reading or writing files in Bun code">prefer `Bun.file` over Node's `fs` helpers.</important>
<important when="running shell commands in Bun code">prefer `Bun.$` over execa.</important>
<important when="writing tests">use `bun test` and `bun:test`.</important>
<important when="building bundles">use `bun build` instead of webpack or esbuild unless explicitly required.</important>
<important when="deploying the project">use a `Dockerfile` for deployment.</important>
<important when="testing locally">use `bun run` to test and run the project locally.</important>
<important when="creating git commits">use Conventional Commits messages (for example `feat: ...`, `fix: ...`, `init: ...`).</important>
