# StackAtlas

StackAtlas is a code-to-cloud workspace for developers exploring repositories that use Docker Compose. Paste a public GitHub URL to find the Compose file, inspect its services and dependencies, and see configuration findings with evidence. Add engineering context and turn it into a task brief that can be downloaded as Markdown or JSON.

## Try it locally

Use Node.js 24 and npm. For saved analyses and engineering notes, start MongoDB locally or supply a connection URI. The included Compose file starts MongoDB with a named volume and binds it to localhost.

```powershell
npm.cmd ci --prefix server
npm.cmd ci --prefix client
docker compose up -d mongo
$env:MONGODB_URI = 'mongodb://127.0.0.1:27017'
npm.cmd run dev --prefix server
```

Run `npm.cmd run dev --prefix client` in a second terminal from the repository root, then open [StackAtlas](http://127.0.0.1:5173/). Try `https://github.com/docker/getting-started-todo-app`. Its Compose file contains five services. Open the dependency and findings views, add a brief architecture note, save it, and generate a task brief such as “Review mysql and backend startup dependencies.” Saved analyses open from the history list.

With `MONGODB_URI` unset, the current analysis, notes and exports work for the open page session. `MONGODB_DATABASE` optionally sets the database name. The default is `stackatlas`.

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

Set `STACKATLAS_TEST_MONGODB_URI` to a local instance to include the database integration test. It uses a separate test database. After building both packages, stop the dev API and run `npm.cmd start --prefix server` to serve the production UI and API together at [port 3000](http://127.0.0.1:3000/).

The local release passed all 17 tests with MongoDB running. A Chrome check used the public Docker sample to verify repository analysis, the dependency and findings views, saving and reopening notes, and Markdown and JSON downloads.

## How it works

- **React, Vite and TypeScript** render the repository, dependency, findings, context and history views. The task brief ranks relevant services and files against task terms and produces repeatable exports.
- **Express and Node.js** validate the GitHub URL, read the default-branch tree and selected Compose blob through the GitHub API, and parse literal YAML nodes. The analysis uses explicit `depends_on` declarations and deterministic configuration rules.
- **MongoDB** stores each inspection as a snapshot with editable engineering context. Reopening a saved snapshot uses its stored analysis.

| Endpoint | Purpose |
| --- | --- |
| `POST /api/analyses` | Inspect a public GitHub repository and save the result when MongoDB is configured |
| `GET /api/analyses` | List the latest saved snapshots |
| `GET /api/analyses/:id` | Open a saved snapshot |
| `PATCH /api/analyses/:id/context` | Save architecture, conventions and constraints |
| `GET /api/health` | Check that Express responds |

## Scope

StackAtlas inspects one supported Compose file from a public repository’s default branch. The file explorer shows up to 120 prioritized paths. File links open the current branch on GitHub, which may have changed since the snapshot. Results describe source declarations. Compose overrides, includes, aliases, variable expansion, live infrastructure state and private repositories are outside the current scope. GitHub’s public API rate limits apply. The development service binds to localhost for single-user use.

[Code0 development log](docs/CODE0_USAGE.md)
