# StackAtlas

[Open the live demo](https://stackatlas-six.vercel.app/) · Try `docker/getting-started-todo-app` from the examples.

StackAtlas is a code-to-cloud workspace for developers exploring repositories that use Docker Compose. Paste a public GitHub URL to find the Compose file, inspect its services and dependencies, and see configuration findings with evidence. Add engineering context and turn it into a task brief that can be downloaded as Markdown or JSON.

## Problem and core features

When joining a project, a developer needs to know which services a change could affect and where to look first. StackAtlas brings the Compose definitions, selected project files and team notes into one reviewable brief.

- **Overview** shows the inspected revision, detected technologies and searchable file paths.
- **Infrastructure** traces startup dependencies and explains configuration findings with evidence and remediation.
- **Engineering context** combines editable notes with a task and exports a Markdown or JSON brief.
- **Saved analyses** reopens saved snapshots and checks for changes on the default branch.

[Architecture](#architecture-and-technologies) · [Verification](#verify-and-build) · [Code0 development experience](#code0-development-experience) · [Screenshots](#screenshots)

## Try it locally

Use Node.js 24 and npm. Run the commands below in PowerShell from the repository root. The included database setup requires Docker with Compose. An existing MongoDB instance also works if you skip the Docker command and set its URI instead. For database-backed history, start MongoDB locally or supply a connection URI. The included Compose file starts MongoDB with a named volume and binds it to localhost.

```powershell
npm.cmd ci --prefix server
npm.cmd ci --prefix client
docker compose up -d mongo
$env:MONGODB_URI = 'mongodb://127.0.0.1:27017'
npm.cmd run dev --prefix server
```

Run `npm.cmd run dev --prefix client` in a second terminal from the repository root, then open [StackAtlas](http://127.0.0.1:5173/). The public Docker example at `https://github.com/docker/getting-started-todo-app` had five services at the tested revision. A network connection is required for a new GitHub inspection. Open the dependency and findings views, add a brief architecture note, save it, and generate a task brief such as “Review mysql and backend startup dependencies.” Saved analyses open from the history list.

With `MONGODB_URI` unset, the browser keeps up to 30 recent analyses with their saved notes on this device. Clearing site data removes them. If storage is blocked or full, export your brief before leaving. `MONGODB_DATABASE` optionally sets the database name. The default is `stackatlas`.

## Deployment

The public demo uses Vercel Hobby. The React build is served from `client/dist` and /api requests go to the Express function in `api/handler.mjs`. Import the repository root using the settings in `vercel.json`. No keys are required for GitHub inspection, browser history or local briefs.

The public demo supports opt-in Gemini ranking and falls back to local generation when the free quota is exhausted. A production API check selected MySQL for a configuration task and excluded the unrelated frontend. The live demo stores new analyses and saved notes in MongoDB Atlas M0. Existing browser-only entries stay local, including on refresh. For a separate deployment with cloud storage, set `MONGODB_URI` in the production environment and redeploy. The function scopes records to a random, secure HTTP-only browser cookie lasting 90 days. Losing the cookie removes access, without deleting the stored records. People sharing a browser profile share history. Avoid sensitive notes. The standalone localhost server uses a single shared workspace.

## Review an analysis

1. Expand **Project evidence** to inspect the recognized packages, build commands and runtime constraints. StackAtlas samples up to six regular files of at most 64 KiB each from package manifests, Dockerfiles, README files and workflow definitions. It extracts allowlisted signals without executing repository code. It caches up to 16 complete inspections for 60 seconds.
2. Open **Infrastructure** and select a service. Direct and indirect dependents follow Compose startup declarations. Links suggest possible runtime connections. Each finding includes evidence, potential impact and a recommended change.
3. Open **Engineering context** and choose **Review suggested notes**. Add individual suggestions, edit the text and save. Try “Improve database performance” to see MySQL selected through local concept matching.
4. Generate and export a brief. The preview explains service selection, shows direct and indirect impact, and groups files, dependencies and findings into expandable sections. Switching workspace tabs keeps the brief until you change the task, notes, ranking option or active analysis. Local relevance uses a finite vocabulary. Confirm actual runtime interactions before changing the application.
5. Use **Check for updates** to bypass the cache. The app compares revisions, carries saved notes to the refreshed snapshot and keeps unsaved edits in the current page. The history shows the latest 30 snapshots.

## Optional AI assistance

Create `server/.env` with a single line, `GEMINI_API_KEY=your_key_here`. Replace the placeholder with a key from [Google AI Studio](https://aistudio.google.com/apikey). Restart the server after changes. The file is ignored by Git. Server environment variables take precedence over the file.

StackAtlas uses Gemini 3.1 Flash-Lite through Google's OpenAI-compatible endpoint. Set `GEMINI_MODEL` on the server to override the model. A Gemini key takes precedence over the legacy OpenAI setting (`STACKATLAS_AI_KEY`). The server selects the configured provider. Reload the page after changing providers. Under **Engineering context**, select **Use Gemini for ranking** and generate a brief. Check the generation line in the preview for **AI-assisted** or **Local**.

With the checkbox selected, the browser sends the trimmed task and standardized labels for up to 80 candidates to the server for ranking. Keep private details out of task text. The client excludes notes, file paths, raw source and repository identifiers from the generated labels. Label generation happens in the browser. Direct callers of `POST /api/ranking` can supply arbitrary strings within the type, size and count limits. The configured provider receives those strings and the task. The public endpoint consumes a shared free quota. Store the key as a sensitive server variable and keep billing disabled for a public demo. For provider responses, the server accepts only bounded numeric indexes and a predefined task focus. StackAtlas uses these choices to prioritize evidence and select verification guidance locally. Provider failures, invalid selections and timeouts fall back to local generation. The server limits requests to ten per minute and two at a time per process.

Tests simulate the provider, including mixed valid and invalid IDs and timeout responses. A separate live Chrome check used Gemini to rank the Docker sample for “Review mysql and backend startup dependencies.” The preview and both downloads identified AI assistance and the selected services were MySQL and backend. Blocking the ranking request triggered a visible fallback message and a local brief.

## Screenshots

![StackAtlas repository lookup](docs/images/home.png)

![Repository overview for Docker's getting-started example](docs/images/overview.png)

![Compose dependencies and configuration findings](docs/images/infrastructure.png)

![Engineering context and task brief preview](docs/images/task-brief.png)

## Verify and build

```powershell
npm.cmd test --prefix server
npm.cmd run build --prefix server
npm.cmd run build --prefix client
```

For all 33 tests, run `$env:STACKATLAS_TEST_MONGODB_URI = $env:MONGODB_URI` in the shell where the local MongoDB URI is set, then run the test command above. The two database integration tests use isolated test databases. With the test URI unset, 31 tests run and two skip. After building both packages, stop the dev API and run `npm.cmd start --prefix server` to serve the production UI and API together at [port 3000](http://127.0.0.1:3000/).

The local release passed all 33 tests with MongoDB running. A Chrome check used the public Docker sample to verify repository analysis, the dependency and findings views, saving and reopening notes, and Markdown and JSON downloads.

## Architecture and technologies

```mermaid
flowchart LR
    UI[React and Vite] -->|Local HTTP| API[Express on Node.js]
    API -->|Revision, tree, blobs| GH[GitHub REST API]
    API -->|Parse YAML and inspect declarations| Rules[Compose analysis]
    API <-->|Snapshots and notes| DB[(MongoDB)]
    API -->|Optional task and labels| AI[Gemini]
    UI -->|Rank evidence and trace impact| Brief[Local TypeScript brief generator]
    Brief --> Exports[Markdown and JSON]
```

The development server proxies `/api` to Express. In a production build, Express serves the compiled React assets and API on the same port. The API keeps the provider key on the server. The browser assembles the final brief from the inspected evidence and the current notes.

- **React, Vite and TypeScript** render the repository, dependency, findings, context and history views. The local brief ranks exact terms and related concepts. Specific products narrow the candidates. A matched file points to services through the closest literal Compose build directory or a matching service folder. These associations are estimates. Declared dependencies determine potential change impact.
- **Express and Node.js** validate the GitHub URL, read the default-branch tree and selected Compose blob through the GitHub API, and parse literal YAML nodes. The analysis uses explicit `depends_on` declarations and deterministic configuration rules.
- **MongoDB** reuses a saved snapshot for the same repository and commit, including its edited notes. A different commit gets a separate snapshot. Reopening a saved snapshot uses its stored analysis.

| Endpoint | Purpose |
| --- | --- |
| `POST /api/compose/services` | Return the selected Compose path and service names |
| `POST /api/analyses` | Inspect a public GitHub repository and save the result when MongoDB is configured |
| `GET /api/analyses` | List the latest saved snapshots |
| `GET /api/analyses/:id` | Open a saved snapshot |
| `PATCH /api/analyses/:id/context` | Save architecture, conventions and constraints |
| `GET /api/ranking` | Check whether AI is configured |
| `POST /api/ranking` | Rank standardized evidence labels with opt-in AI |
| `GET /api/health` | Check that Express responds |

## Code0 development experience

The Code0 VS Code extension helped with planning, implementation and review. Its suggestions were checked against the source, independent commands and observed application behavior. Separate Codex work covered additional implementation and verification. Gemini is the optional runtime ranking provider.

| Development activity | Code0 contribution | Independent check and outcome |
| --- | --- | --- |
| Scaffold planning | Proposed separate React and Express packages and a Vite proxy. | Checked the health response directly and through Vite. Both returned HTTP 200. |
| Compose discovery | Implemented the first repository form, lookup API and tests. | A build caught a handler typing issue. After correction, all ten original tests passed and Chrome showed five services in the Docker example. |
| Dependency rules | Reviewed literal references, optional dependencies and cycles. | Fixtures cover missing targets, cycles, self-loops and secret markers. Only declared startup edges drive the impact graph. |
| Change impact and AI fallback | Suggested graph and invalid ranking edge cases. | Tests verify deduplicated traversal, exclusion of disconnected services and local fallback for invalid IDs and timeouts. |
| Final provider review | Identified where the browser standardizes labels and the API accepts caller-supplied strings. | A local stub confirmed the difference. The privacy and setup guidance above now explains the boundary. |

The [detailed development log](docs/CODE0_USAGE.md) records the prompts or review questions, verification and outcomes, including a Code0 runner timeout.

## Known limitations

StackAtlas inspects one supported Compose file from a public repository’s default branch. Suggested notes and brief recommendations use the selected Compose directory and declared build folders. The repository explorer remains searchable across projects. Tasks about retries and outages include recovery checks even when the ranking provider suggests performance tuning. The file explorer shows up to 600 prioritized paths per new analysis and reports the total when paths are omitted. GitHub trees marked incomplete or larger than 8 MiB are rejected. New snapshots link to the inspected commit. Older snapshots use the branch until refreshed. Results describe source declarations. Compose overrides, includes, aliases, variable expansion, live infrastructure state and private repositories are outside the current scope. GitHub’s public API rate limits apply. The development service binds to localhost for single-user use.
