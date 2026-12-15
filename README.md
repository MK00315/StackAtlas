# StackAtlas

StackAtlas is a code-to-cloud intelligence project. The current scaffold includes a React page and an Express health endpoint.

## Run locally

Use Node.js 24 and npm. Install both packages from the repository root.

```powershell
npm ci --prefix client
npm ci --prefix server
```

From the repository root, use a separate terminal for each development server.

```powershell
npm run dev --prefix server
npm run dev --prefix client
```

Open [StackAtlas](http://127.0.0.1:5173/). The [direct API](http://127.0.0.1:3000/api/health) and the [API through Vite](http://127.0.0.1:5173/api/health) both return `{"status":"ok"}`.
