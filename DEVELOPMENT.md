# Development Setup - Quick Reference

## Prerequisites

- Node.js 20.x or higher
- Modern web browser

## Initial Setup

```bash
# Clone repository
git clone https://github.com/ianlintner/Astrolog.git
cd Astrolog

# Install dependencies
npm install

# Verify setup
npm test
```

## Daily Development Workflow

### 1. Start Development

```bash
# Create feature branch
git checkout -b feature/your-feature

# Run local server
npx http-server -p 8080
# Open http://localhost:8080 in browser
```

### 2. Make Changes

- Edit code in your favorite editor
- Test changes in browser
- Check browser console for errors

### 3. Before Committing

```bash
# Format code
npm run format

# Run linting
npm run lint

# Run all checks
npm test
```

### 4. Commit and Push

```bash
git add .
git commit -m "Your descriptive message"
git push origin feature/your-feature
```

## Available NPM Scripts

| Command                | Description                                     |
| ---------------------- | ----------------------------------------------- |
| `npm run lint`         | Check code with ESLint                          |
| `npm run lint:fix`     | Auto-fix ESLint issues                          |
| `npm run format`       | Format code with Prettier                       |
| `npm run format:check` | Check if code is formatted                      |
| `npm test`             | Lint, format, unit tests, balance sim           |
| `npm run test:unit`    | Run `node:test` unit tests                      |
| `npm run sim:check`    | Headless balance sim; fails if out of band      |
| `npm run sim`          | Print the balance table (`-- --seeds N --json`) |
| `npm run test:smoke`   | Run Playwright core-loop smoke                  |
| `npm run validate`     | Alias for npm test                              |

## Deterministic worlds and tests

Add `?seed=<int>` to the URL for a reproducible world (same seed, same systems, prices and AI
rolls). Without it a seed is generated on each fresh game. The seed and generator position are
stored in the save, so reloading restores the world and future rolls continue from where they
left off. Save files from before v2 are ignored and start a fresh game.

`?test=1` exposes the running `Game` instance as `window.__astrolog` for tests only. It has no
effect without the flag.

### Unit tests

```bash
npm run test:unit    # or npm test for lint + format + unit
```

### Playwright smoke

The smoke drives the real UI at 1280x720 against a dependency-free server that serves the repo
under `/astrolog/` (matching the hub deployment). Install Chromium once, then run:

```bash
npx playwright install chromium
npm run test:smoke
```

The spec loads `/astrolog/?seed=42&test=1`, starts from the welcome modal, buys a depot and a
second route through the UI, advances 60 s of game time, verifies save/reload and New Game, and
fails on any console error, page error or failed request. `test-results/` and
`playwright-report/` are generated and ignored by git and Prettier.

### Playwright projects

The `chromium` project runs the desktop specs at 1280x720. The `phone` project runs only
`*.phone.spec.mjs` at 390x844 with touch and mobile emulation, so the two viewports stay independent.

### Screenshots

Specs capture through `shot(page, name)` from `tests/e2e/shots.mjs`. A plain smoke run writes to the
gitignored `test-results/shots/` directory and never dirties tracked captures. To refresh the
committed `docs/screenshots/*.png` files, opt in explicitly:

```bash
UPDATE_SCREENSHOTS=1 npm run test:smoke
```

## CI/CD Pipeline

The GitHub Actions workflow runs automatically on:

- Push to `main` or `copilot/**` branches
- Pull requests to `main`

### CI Checks

1. **Lint and Format Check**
    - Runs ESLint
    - Checks Prettier formatting
    - Validates game files exist

2. **HTML Validation**
    - Checks HTML structure
    - Verifies canvas element
    - Confirms game.js is linked

3. **Load Testing**
    - Starts local server
    - Tests if game files load
    - Verifies no 404 errors

4. **Smoke**
    - Lint, format and `node:test` unit tests
    - Playwright core-loop at `/astrolog/` (Chromium)

## Hosting

The live game is served from the shared Cat Herding Games hub at
https://games.cat-herding.net/astrolog/. The hub builds this repository's `main` branch under
`/astrolog/`, so every asset reference must stay relative to that page. This repository runs CI
only; it no longer deploys to its own Azure Static Web App.

## Code Standards

### JavaScript

- **Style**: 4 spaces, single quotes, 100 char lines
- **Version**: ES2021
- **Environment**: Browser
- **Linter**: ESLint with recommended rules

### HTML

- Valid HTML5
- Semantic elements
- Proper DOCTYPE

### CSS

- Retro terminal theme
- Green (#0f0) on black (#000)
- Responsive design

## Troubleshooting

### npm install fails

```bash
# Clear cache
npm cache clean --force
# Try again
npm install
```

### Linting errors

```bash
# Auto-fix what can be fixed
npm run lint:fix
# Check remaining issues
npm run lint
```

### Formatting issues

```bash
# Auto-format all files
npm run format
# Verify
npm run format:check
```

### Game doesn't load

1. Check browser console for errors
2. Verify all files are present
3. Try clearing browser cache
4. Use incognito/private mode

## GitHub Copilot Agents

### Game Developer Agent

For game mechanics and features:

```
@copilot as Game Developer Agent, can you add [feature]?
```

### UI/UX Agent

For interface improvements:

```
@copilot as UI/UX Agent, can you improve [UI element]?
```

See `.github/agents/README.md` for more details.

## File Structure

```
Astrolog/
├── index.html           # Game entry point
├── game.js              # Game engine
├── README.md            # User documentation
├── GAME_MANUAL.md       # Gameplay guide
├── CONTRIBUTING.md      # Developer guide
├── package.json         # Dependencies
├── .eslintrc.json       # Linting config
├── .prettierrc.json     # Formatting config
├── .gitignore           # Git ignore
└── .github/
    ├── workflows/
    │   └── ci.yml       # CI pipeline
    └── agents/
        └── README.md    # Agent docs
```

## Common Issues

**Q: Tests fail but code looks correct**
A: Run `npm run format` to fix formatting

**Q: ESLint shows warnings**
A: Warnings are okay, only errors block CI

**Q: Can I use a different formatter?**
A: No, Prettier is required for consistency

**Q: Do I need to install globally?**
A: No, all tools run via npm scripts

## Getting Help

- **Issues**: Report bugs and request features
- **Discussions**: Ask questions
- **Copilot**: Use @copilot for assistance

## Resources

- [ESLint Rules](https://eslint.org/docs/rules/)
- [Prettier Options](https://prettier.io/docs/en/options.html)
- [GitHub Actions](https://docs.github.com/actions)
- [Copilot Workspace](https://githubnext.com/projects/copilot-workspace)

---

Happy coding! 🚀
