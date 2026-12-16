const frameworks = new Map(Object.entries({
  react: 'React', express: 'Express', vue: 'Vue', next: 'Next.js', '@angular/core': 'Angular',
  mongoose: 'Mongoose', mongodb: 'MongoDB', pg: 'PostgreSQL', mysql2: 'MySQL', redis: 'Redis',
  django: 'Django', flask: 'Flask', fastapi: 'FastAPI', pytest: 'pytest', vite: 'Vite',
  typescript: 'TypeScript', jest: 'Jest', vitest: 'Vitest', prisma: 'Prisma',
}));

export function signals(path: string, source: string) {
  const facts = new Set<string>();
  function add(name: string) {
    const value = frameworks.get(name.toLowerCase());
    if (value) facts.add(value);
  }
  if (/package\.json$/i.test(path)) {
    const pkg = JSON.parse(source);
    for (const key of ['dependencies', 'devDependencies']) {
      Object.keys(pkg[key] ?? {}).forEach(add);
    }
    for (const key of ['test', 'build', 'lint']) {
      if (typeof pkg.scripts?.[key] === 'string') facts.add('npm run ' + key);
    }
    const version = pkg.engines?.node;
    if (typeof version === 'string' && /^[\d.xv <>=|~^-]{1,24}$/.test(version)) facts.add('Node ' + version);
  } else if (/requirements\.txt$/i.test(path)) {
    for (const line of source.split('\n')) add(line.trim().match(/^[\w-]+/)?.[0] ?? '');
  } else if (/dockerfile$/i.test(path)) {
    for (const match of source.matchAll(/^FROM\s+(node|python|nginx|golang|alpine)(:\d+(?:\.\d+){0,2})?(?=[-\s]|$)/gim)) {
      facts.add('Base image ' + match[1] + (match[2] ?? ''));
    }
  } else {
    for (const match of source.matchAll(/\b(npm (?:ci|test|run build)|docker compose up|pytest|pnpm install|yarn install)\b/g)) {
      facts.add(match[1]);
    }
  }
  return [...facts].slice(0, 14);
}
