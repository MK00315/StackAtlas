import express from 'express';

const app = express();
const host = '127.0.0.1';
const port = 3000;

app.get('/api/health', (_request, response) => {
  response.json({ status: 'ok' });
});

app.listen(port, host, () => {
  console.log(`StackAtlas API listening at http://${host}:${port}`);
});
