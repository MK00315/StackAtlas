# Code0 development log

## 1. Plan the StackAtlas scaffold

**Development task**

Set up separate React/Vite and Express TypeScript packages with a working local health endpoint.

**Prompt sent in Code0 Planned mode with Codex selected**

> Give a brief plan for StackAtlas, an empty repo with a React/Vite/TypeScript client/ and an Express/TypeScript server/. The client should run locally and GET /api/health should return exactly {"status":"ok"}. List the minimum files, dev/build scripts and checks. Reply with the plan only. Do not run terminal commands or edit application files.

**How Code0 helped**

Code0 generated a milestone plan with the minimum package files, development and build scripts, and acceptance checks. It proposed a Vite proxy for /api so the same endpoint could be checked through the web client and directly on the Express server. It also suggested checking the compiled API after stopping the development API.

**Independent verification**

- Ran both packages with npm run dev, verified that React rendered the StackAtlas heading in Chrome, and built both packages successfully.
- Checked the development API directly on port 3000 and through the Vite proxy on port 5173. Both returned HTTP 200, a JSON content type, and the exact body `{"status":"ok"}`.
- Started the compiled Express server with npm start and repeated the direct health check with the same result.

**Outcome**

Code0 supplied the approved plan. Its task runner could not match the work item to the local repository, so the scaffold was implemented and verified separately using local commands. The client and server have independent lockfiles and documented setup commands.

### Run all verification

After creating the first local commits, I approved a file inspection plan on `main` and started it with **Run all**.
Code0 read `client/src/main.tsx` and `server/src/index.ts`, confirmed the StackAtlas heading and the health route response, and marked the task complete. The Tasks panel showed **1/1**.
I checked the Git working tree afterward and found no changes to tracked files.

## 2. Build the Compose discovery feature

Code0 planned and implemented the repository form, GitHub lookup, Compose parsing, and the initial test suite. The work used public GitHub metadata, the default-branch file tree and a selected blob. Code0 also proposed safeguards for URL validation, bounded requests and literal YAML parsing.

Independent verification found a TypeScript error in the Express handler, which was fixed by giving the handler its Express type. All 10 original tests and both builds passed. Chrome verification found all five services in Docker’s example repository and checked invalid, inaccessible and missing-Compose cases. The Vite health endpoint was also verified directly from Windows after the task runner timed out on its own request.

The Code0 task stayed open after the proxy timeout. The working application and the test results were verified separately and retained in the local Git history.

## 3. Review dependency and configuration rules

In Code0, a read-only design review asked for literal dependency rules, reproducible configuration findings, and cases for cycles, missing or optional dependencies and sensitive values. Code0 recommended short and long `depends_on` support, exact service-name matching, deterministic cycle witnesses and bounds on the evidence returned.

The implementation adopted those dependency semantics and limited evidence to safe literal facts. The mocked GitHub tests verify required and optional missing dependencies, directed cycles and self-loops, alias handling and a secret-value canary. The original service-list API remains covered by the original tests.

## 4. Review change impact and AI fallback

Code0 reviewed the proposed hybrid brief design and suggested four acceptance cases. They cover a graph with a cycle, a diamond and a disconnected service, invented evidence IDs mixed with valid IDs, stable local results during provider timeouts, and fake sensitive values.

The implementation uses numeric indexes plus standardized technology labels to give the model enough context to rank items. The task text is sent only when the user selects AI. The tests in `server/test/intelligence.test.ts` exercise these scenarios with a simulated provider and verify that private fixture values stay out of the candidate labels. Chrome separately verified the local path with a real GitHub repository and MongoDB, including accepting a suggested note, saving and reopening context, checking the revision and exporting both formats.

## 5. Check the AI data boundary and fallback

**Review request** — Compare the privacy and fallback claims in the README with the ranking route, task brief generator and React form. Identify the most important documentation gap and a way to verify it.

**Code0 finding** — The browser creates standardized candidate labels. The server checks string types, lengths and count. A direct API caller can supply different text. Code0 recommended capturing a harmless custom label with a stub and returning an out-of-range ranking alongside a valid ID.

**Independent verification** — A loopback Express instance used the compiled ranking router and an injected stub. The stub received the direct caller’s custom label. A separate request from the brief generator excluded synthetic private markers placed in the notes and file paths. The stub returned indexes `[0, 999]` for a short candidate list. The route returned HTTP 503 and the generator produced a local brief. The stub made no external request.

**Outcome** — The README now describes the browser and direct API paths explicitly. The automated tests also cover invalid provider selections, timeout handling and deterministic fallback. A separate Chrome run verified the visible fallback when the ranking request was blocked.
