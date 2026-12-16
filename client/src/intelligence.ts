import type { Analysis } from './brief';

const concepts = [
  'database databases db sql mysql mariadb postgres postgresql mongodb mongo sqlite prisma mongoose schema migration migrations',
  'cache caching redis memcached',
  'queue broker rabbitmq kafka worker jobs messaging',
  'frontend ui web client react vue angular vite next css components',
  'backend api server express flask django fastapi routes controllers',
  'proxy ingress nginx traefik gateway routing tls https',
  'authentication auth login session oauth jwt permissions',
  'deploy deployment delivery docker compose dockerfile container containers kubernetes workflows ci cd',
  'test tests testing spec jest vitest pytest',
  'configuration config settings environment env',
  'storage volume volumes persistence disk',
  'performance latency speed scaling scalability optimization',
  'security privileges privileged permissions socket',
  'observability logging logs metrics monitoring prometheus grafana',
].map(group => group.split(' '));

const ignore = new Set('add and change feature for from into the this update using with improve fix review how should our new'.split(' '));

function tokens(input: string) {
  return new Set((input.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .filter(word => word.length > 1 && !ignore.has(word)));
}
