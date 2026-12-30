# MARGYN 10.2.10 — Windows TypeScript release-gate repair

## Exact diagnostics from the 10.2.9 release attempt

The supplied Windows output showed:

- `tests/ai-ui.test.tsx(170,3) TS2322`: the partial `AiCtxValue` fixture could overwrite required members with `undefined`, first `acquireDoc`, then `scopeFor`.
- `tests/ai-ui.test.tsx(182,5) TS1117`: `acquireDoc` was defined twice in one object literal.
- The same diagnostics appeared under both `tests/` and `MARGYN_v10_2_9/tests/`, because the prior ZIP was wrapped in a version-named directory and had been extracted inside the active project.

## Repairs

### AI UI fixture

`ctxStub` now starts from one `const base: AiCtxValue` object that implements every required member, including:

- `acquireDoc`
- `scopeFor`
- `canSave`

The fixture copies this baseline and applies only defined properties from `Partial<AiCtxValue>`. Each required member is declared exactly once. This preserves legitimate test overrides while preventing an explicit `undefined` from erasing a required method.

### Duplicate archived source trees

`tsconfig.json` excludes versioned extraction folders in both uppercase and lowercase forms:

- `MARGYN_v*/**`
- `**/MARGYN_v*/**`
- `margyn_v*/**`
- `**/margyn_v*/**`

The active root `src/` and `tests/` remain included. The new ZIP also places files directly at the archive root, so extracting it into the existing MARGYN folder does not create another nested project directory.

### Release metadata

- `package.json`: `10.2.10`
- `package-lock.json`: `10.2.10` (root and lock metadata agree)
- Release workflow's version regression test: `10.2.10`

## Verification results

| Check | Result |
|---|---|
| Direct Node test suite | 335 / 335 passed |
| Lockfile registry validation | Passed; 855 canonical tarball URLs |
| TS/TSX syntax transpilation | Passed |
| Electron JS syntax checks | Passed |
| ZIP archive integrity | Passed |
| ZIP root layout | Project files are at archive root; no enclosing version directory |
| Full dependency-backed `npm run typecheck` | Not run to completion in this environment |
| `npm run desktop:win` | Not run; depends on successful typecheck and Windows packaging toolchain |

### Environment limitation

A DNS lookup of `registry.npmjs.org` returns `EAI_AGAIN` in this environment. The project dependencies cannot be installed here. Global TypeScript is present, but project ambient packages `@types/node`, `@types/react`, and `@types/react-dom` are unavailable; a global `tsc` invocation therefore stops at those missing type-definition packages before it can perform the full project semantic check. The specific `AiCtxValue` fixture pattern was separately type-checked under `--strict`, and the active `tests/ai-ui.test.tsx` is still included by `tsconfig`. The exact reported fixture and duplicate-source issues are repaired in source and covered by regression tests, but a full dependency-backed project typecheck and Windows release build are not claimed here.

## Verification commands

```powershell
npm run typecheck
npm run desktop:win
```

Run the first command before the second. The release script will stop before build/commit if any TypeScript diagnostic remains.
