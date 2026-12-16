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

Run `npm.cmd run dev --prefix client` in a second terminal from the repository root, then open [StackAtlas](http://127.0.0.1:5173/). Try `https://github.com/docker/getting-started-todo-app`. Its Compose file contains five services. Open the dependency and findings views, add a brief architecture note, save it, and generate a task brief such as “Review database startup dependencies.” Saved analyses open from the history list.

With `MONGODB_URI` unset, the current analysis, notes and exports work for the open page session. `MONGODB_DATABASE` optionally sets the database name. The default is `stackatlas`.

## Screenshots

![Repository overview for Docker's getting-started example](docs/images/overview.png)

![Compose dependencies and configuration findings](docs/images/infrastructure.png)

![Engineering context and task brief preview](docs/images/task-brief.png)
