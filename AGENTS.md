# AGENTS.md

Guidelines for coding agents working in this repository.

## Project

Worker Cabinet is an HR system: a React 18 + TypeScript + Vite frontend in the repo root and a Node.js 26.x + Express + PostgreSQL API in `backend/`, with MinIO (S3) for files. These are two npm projects with separate lockfiles and `node_modules` — install both (`npm ci && npm --prefix backend ci`).

CI is `.github/workflows/ci.yml` (push to `main`, pull requests): it runs the checks below plus E2E, visual tests and Docker builds against temporary PostgreSQL and MinIO service containers. There are no git hooks and no linter for `backend/`.

## Running locally

```bash
cp backend/.env.example backend/.env   # first: compose reads it via --env-file. JWT_SECRET is mandatory, the API exits without it
npm run dev:infra        # Postgres, MinIO, OnlyOffice from deploy/docker-compose.dev-no-kc.yml
npm run backend:migrate
npm run backend:seed     # demo data; dedicated local database only
npm run dev:frontend     # Vite on :3000, proxies /api and /ws to :5000
npm run dev:backend      # nodemon src/server.js on :5000; runs migrations on every start and exits if they fail
npm run dev:worker       # mail and push delivery worker
```

- Do not run `npm run dev` in a non-interactive shell: its `dev:setup` step calls `read -p` (a Bash prompt) and hangs.
- Swagger UI is at `http://localhost:5000/api-docs`, the spec at `/api-docs.json`; both are served only when `NODE_ENV` is not `production`.
- The optional Keycloak SSO test stack is the root `docker-compose.yml` plus `docker/keycloak-test/`.

## Checks

```bash
npm run lint                                   # ESLint with --max-warnings 0; backend/ is not covered
npm run typecheck                              # tsc --noEmit: strict, noUnusedLocals, noUnusedParameters
npm run test:components                        # Vitest for *.test.ts(x) under core/, modules/, shared/
npx vitest run shared/components/layout/Sidebar.test.tsx     # single Vitest file
cd backend && node --check src/routes/vacation.js           # the only backend syntax check
npm --prefix backend run test:all              # node --test --test-concurrency=1
npm --prefix backend run test:timesheet        # a named test:<name> script exists for some files only
cd backend && node --test src/tests/travel-periods.test.js  # any single file
cd backend && node --test --test-name-pattern="JWT Token" src/tests/auth.test.js
npx playwright test e2e/vacation/vacation-employee.spec.ts  # once before: npx playwright install chromium
npm run test:visual                            # timesheet screenshots; own Vite on :4175, API mocked
```

- Run `npm run lint && npm run typecheck` after every frontend change. `npm run test:syntax` is a misnamed unit test, not a syntax check.
- Most backend test files (those importing `./helpers.js`) are black-box HTTP tests against the running API at `http://localhost:5000/api` (`TEST_API_BASE_URL` overrides) and the seeded dev database. They create and change real rows and must restore what they touch. The remaining files may still need the database: check their imports.
- Test logins are cached in `$TMPDIR/worker-cabinet-test-tokens.json` for 5 minutes. With `NODE_ENV` set to anything but `development`, the auth limiter allows 10 logins per 15 minutes; if logins start failing with 429, restart the API or delete that file.
- nodemon restarts the API on any change under `backend/`, including saved test files. Wait for `GET /api/health` before running tests.
- Seeded users, password `password123`: `admin@example.com`, `superadmin@example.com`, `elena@example.com` (hr), `petrov@example.com` (manager), `ivanov@example.com` (employee).
- The visual job in `ci.yml` runs in `mcr.microsoft.com/playwright:v1.62.1-noble`; bump that tag together with `@playwright/test`, because the `*-linux.png` baselines are only reproducible in that image. Regenerate them by dispatching CI with `update_snapshots` and committing the `visual-snapshots` artifact.

## Deploy

`npm run deploy:<dev|prod|single>:*` drives `deploy/deploy.js`; the Compose files and nginx config live in `deploy/`. `deploy/README.md` is partly outdated — the Compose files are the source of truth.

## Architecture

- Frontend: `App.tsx` (routes and guards), `core/` (auth, employees, settings, admin panel), `modules/<code>/` (feature modules with `pages/`, `components/`, `services/`, `store/`, `types/`), `shared/` (UI primitives in `shared/components/ui`, stores, `shared/lib`). `@/` aliases the repo root.
- Most modules have a `MODULE.md` manifest: read it before changing a module (skill `read-manifest`).
- Backend: `backend/src/server.js` registers every router under `/api` behind one global chain — `csrfMiddleware`, then `apiLimiter`, then `attachOrgContext`. Domain logic lives in `backend/src/lib/`.
- A feature is switched by its module code: a `modules` table row (seeded from `defaultModules` in `migrate.js`) feeds `GET /api/modules`, which drives `ModuleGuard` and the sidebar's `module:` property on the frontend and `isModuleEnabledForOrg(code, orgId)` on the backend.

### Multi-organization data

Many tables carry `organization_id`. `attachOrgContext` resolves the organization from the `X-Organization-Id` header or the `active_org_id` cookie into `req.org` (`org_id`, `org_role`). A superadmin sending no header gets `req.org = null` and sees all organizations; the frontend drops the header on `/admin/global` for exactly that purpose.

- Reads: `orgScopedQuery(sql, values, req)` returns `{ text, values }` with `organization_id = $N` appended. It is also iterable, so `query(...orgScopedQuery(...))` works.
- Writes: store `currentOrgId(req)` in `organization_id`.

Skipping either leaks data between organizations.

### Access control

Authorization is by permission code, not by role name.

- Routes: `authenticateToken`, then `requirePermission('<code>')` from `backend/src/lib/permissions.js`; `authorizeRoles` is legacy. The catalog with per-role defaults is `backend/src/lib/permissionCatalog.js`. Migrations grant the defaults to new codes and delete codes removed from the catalog; bump `MATRIX_VERSION` in `migrate.js` only to reset system roles to their defaults. `admin` and `superadmin` always pass.
- Frontend: `permissions` arrive with `GET /api/auth/me`; gate UI with `useCan(code)` or `can(code)` from `@/shared/lib/permissions`. A user has a global role (`user.role`) and a role per organization (`org_role`): see `hasAnyRole`, `hasOrgRole`.
- Guards in `App.tsx`: `ProtectedRoute`, `BlockOnboardingRoute`, `ModuleGuard`, `HRRoute` (`hr:access`), `ManagerRoute` (`timesheet:view`), `OnboardingRoute` (`onboarding:pass`), `AdminRoute` (`admin:access`), `SuperAdminRoute`.
- A superadmin can impersonate a user or preview a role (cookies `imp_user`, `preview_role`). The real superadmin is then `req.realUser`: pass `req.realUser?.id` to the audit log. While impersonating a real user, every non-GET request except `/api/auth/impersonate/stop`, `/api/auth/logout` and `/api/auth/view-as` is rejected with 403.
- Rows flagged `is_test` (the test users `*@wc.test` and the department «TEST Отдел») are hidden from everyone but a superadmin that is not previewing a role: list queries add `excludeTest(req, 'alias')`.

### Sessions and API calls

The session is two HttpOnly cookies (`auth_token`, `auth_refresh_token`) set by the backend; browser code cannot read the token. Every request needs `credentials: 'include'` and the headers from `getAuthHeaders()` or `getAuthHeadersWithContentType()` (`@/shared/lib/authHeaders`): the CSRF token (`X-CSRF-Token`, double-submit with the `csrf_token` cookie) and `X-Organization-Id`. A raw mutating `fetch` without them fails with 403.

Prefer `apiGet`, `apiPost`, `apiPut`, `apiPatch`, `apiDelete` from `@/shared/lib/apiClient`: they add the headers, retry once on 401 via `/auth/refresh` and throw `ApiError` (`status`, `code`, `message`). `API_BASE_URL` from `@/shared/lib/api` defaults to the relative `/api`, served by the Vite proxy in development and by nginx in production.

## Conventions

- No code comments unless asked. Russian for all user-facing text and error messages.
- `localStorage` only through `readLocalPref` / `writeLocalPref` (`@/shared/lib/localPrefs`) and only for device-local UI preferences (theme, view toggles). User and organization settings belong in PostgreSQL.
- Module settings are stored in PostgreSQL: global defaults in `modules.settings`, per-organization values in `module_overrides.settings`, read and written through `GET`/`PATCH /api/admin/modules/:id/settings`. Never replace them with frontend-only defaults.
- Backend handlers are wrapped in `asyncHandler` and signal failures by throwing `ValidationError`, `UnauthorizedError`, `ForbiddenError`, `NotFoundError` or `ConflictError` from `middleware/errors.js`. They become `{ error, code }` with 400, 401, 403, 404 or 409.

  ```javascript
  router.post('/', authenticateToken, requirePermission('vacation:manage'), asyncHandler(async (req, res) => {
    if (!name?.trim()) throw new ValidationError('Название обязательно')
    const result = await query('INSERT INTO table (name) VALUES ($1) RETURNING *', [name.trim()])
    res.status(201).json(result.rows[0])
  }))
  ```

- Every 4xx/5xx JSON response is written to `error_log` (visible to admins), except 401 and 429. Set `res.locals.skipErrorLog = true` to opt out and `res.locals.errorCause = err` to attach the underlying cause.
- Transactions: `inTransaction(async (client) => { ... })` from `config/database.js`, or `getClient()` with BEGIN, COMMIT, ROLLBACK and `release()`.
- DATE columns are returned as `YYYY-MM-DD` strings (custom pg type parser). Format them with `formatDate()` from `@/shared/lib/utils`.
- Notifications: `notify()` and `notifyBatch()` (`config/notifications.js`) only insert into `notification_queue`; pass `db: client` to write inside the business transaction. The worker process does the delivery.
- Swagger: a JSDoc `@swagger` block on every route in `backend/src/routes/*.js`; new tags go into `backend/src/config/swagger.js`; quote YAML values that contain colons.
- Schema: one idempotent `backend/src/db/migrate.js`. To retire rows (an old module or setting) add a `DELETE` there, as was done for the `analytics` and `substitution` modules.
- Frontend: PascalCase files with named exports, pages lazy-loaded in `App.tsx`. `no-explicit-any` and unused locals or parameters are errors. Import order is a convention, not enforced: react, libraries, `@/shared` / `@/core` / `@/modules`, lucide icons, stores, lib, api, `import type`.
- Sidebar (`shared/components/layout/Sidebar.tsx`): never remove existing nav items on your own initiative. A new item goes into every per-role list where it applies, and `Sidebar.test.tsx` covers the structure. If the user asks to delete a module, confirm before removing its nav items.
- In `routes/onboarding.js` the literal paths (`/templates`, `/me`, ...) must be declared before `/:id`.

## Adding or removing a module

The `create-module` skill lists outdated paths. The real touchpoints are: `defaultModules` in `migrate.js` → `routes/<code>.js` plus `app.use` in `server.js` → tag in `config/swagger.js` → `modules/<code>/` with `MODULE.md` → lazy route wrapped in `ModuleGuard` in `App.tsx` → nav items in `shared/components/layout/Sidebar.tsx` → permission codes in `lib/permissionCatalog.js` → `organization_id` and `orgScopedQuery` for per-organization data. Removing a module reverses all of it and deletes its rows from `modules` and `module_overrides` in `migrate.js`.

## Commits and releases

- Conventional Commits: `feat(scope): ...`, `fix(scope): ...`, `chore: ...`.
- A release is its own commit, `chore: bump version to X.Y.Z, changelog`: bump `version` in the root `package.json` and in `backend/package.json`, and add `## X.Y.Z — YYYY-MM-DD` at the top of `CHANGELOG.md`. `docker-build-push.sh` tags images with that version and refuses one that is already published; `.github/workflows/docker.yml` (manual dispatch) does the same in Actions after running the `ci.yml` gate and needs the `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` secrets. `.github/workflows/release.yml` (manual dispatch on `main`) automates the release commit: it bumps both `package.json` files and lockfiles, prepends a `## X.Y.Z — date` section built from the `## Unreleased` bullets plus a commit-derived draft (`.github/scripts/release-changelog.mjs`), pushes `chore: bump version to X.Y.Z, changelog`, then runs the gate and publishes on that commit. A commit pushed with `GITHUB_TOKEN` triggers no workflows, which is why the gate lives in the same run; re-run only failed jobs, never the whole release, or the version is bumped twice.

## Further reading

- `CLAUDE.md` — domain rules per subsystem (vacations, timesheets, notification delivery, Keycloak-to-organization mapping, name declensions).
- `README.md` — setup and testing; `deploy/README.md` — deployment.
