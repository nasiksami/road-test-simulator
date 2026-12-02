# Road Test Simulator: starter kit

Drop these files into a new git repository, open it with Claude Code, and paste prompt 0 from `docs/PROMPTS.md`.

- `CLAUDE.md` - standing instructions Claude Code reads every session
- `docs/SPEC.md` - quality bar and milestones
- `docs/PROMPTS.md` - prompts for each milestone and for iteration
- `reference/` - the Phase 0 prototype (rule logic and scripted test drives worth porting; rendering is throwaway)

## Run it
Needs Node.js LTS.

```
npm install
npm run dev      # dev server
npm run check    # typecheck + lint + tests
npm run e2e      # Playwright: scripted drive, screenshots in artifacts/
npm run build    # static build in dist/
```

Current state and what to test: `docs/STATUS.md`.

Independent project, not affiliated with SGI. Point values are placeholders.
