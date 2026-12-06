# failure-masterdata.md

## FIXED — infinite pagination loop in `listProjects`

- **Test/step:** `masterdata.test.ts > listProjects follows nextCursor pages`
- **Expected:** two keyset pages fetched (`first`, `cur-2`), loop stops on `nextCursor: null`.
- **What happened:** worker hung; every request repeated the first page forever.
- **Request:** `GET /api/v1/projects?limit=50` (no `cursor` param ever sent).
- **Response:** `{ data: [...], meta: { nextCursor: 'cur-2' } }` every time.
- **requestId:** n/a (MSW).
- **Diagnosis — LAYER: frontend API client (`src/api/projects.ts`).** `fetchProjectPage(params, cursor?)` accepted `cursor` as a second parameter, but `listProjects` passed it inside the `params` object, so the URL never contained `cursor` and the loop never terminated.
- **Fix:** read `params.cursor` inside `fetchProjectPage`. Verified: 12/12 tests pass, full suite 61/61.
