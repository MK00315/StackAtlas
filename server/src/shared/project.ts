// Keep the repository explorer global, but use project boundaries for recommendations.
export function projectFilter(compose: string, services: { buildDirectory?: string }[], paths: string[]) {
  const folder = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);
  const root = folder(compose);
  const builds = new Set(services.flatMap(service => service.buildDirectory ? [service.buildDirectory + '/'] : []));
  const nested = new Set(paths.filter(path => path.startsWith(root) &&
    /^(?:docker-)?compose\.ya?ml$/.test(path.slice(folder(path).length))).map(folder));
  nested.delete(root);
  return (path: string) => {
    if (path === compose) return true;
    for (let dir = folder(path); dir; dir = folder(dir.slice(0, -1))) {
      if (builds.has(dir)) return true;
      if (nested.has(dir)) return false;
      if (dir === root) return true;
    }
    return !root;
  };
}
