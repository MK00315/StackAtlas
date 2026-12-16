import { isMap, isScalar, isSeq, type YAMLMap } from 'yaml';

const maxFiles = 120;
const maxEdges = 1024;
const maxFindings = 100;

export interface RepositoryDetails {
  name: string;
  url: string;
  branch: string;
  description: string;
  language: string | null;
  files: string[];
  technologies: string[];
}

export interface InfrastructureService {
  name: string;
  image?: string;
}

export interface ServiceDependency {
  from: string;
  to: string;
}

export interface DeploymentFinding {
  id: string;
  severity: 'high' | 'medium' | 'low';
  title: string;
  service?: string;
  evidence: string;
  path: string;
  recommendation: string;
}

export interface InfrastructureDetails {
  services: InfrastructureService[];
  dependencies: ServiceDependency[];
  findings: DeploymentFinding[];
}

const manifestTechnologies = new Map([
  ['package.json', 'Node.js'], ['deno.json', 'Deno'], ['deno.jsonc', 'Deno'],
  ['pyproject.toml', 'Python'], ['requirements.txt', 'Python'], ['go.mod', 'Go'],
  ['pom.xml', 'Maven'], ['build.gradle', 'Gradle'], ['build.gradle.kts', 'Gradle'],
  ['cargo.toml', 'Rust'], ['gemfile', 'Ruby'], ['composer.json', 'PHP'],
]);

function fileName(file: string) {
  return file.slice(file.lastIndexOf('/') + 1).toLowerCase();
}

function compareText(left: string, right: string) {
  return left < right ? -1 : Number(left > right);
}

function isDockerfile(name: string) {
  return name === 'dockerfile' || name.startsWith('dockerfile.') || name.endsWith('.dockerfile');
}

function isWorkflow(file: string) {
  return file.startsWith('.github/workflows/') && /\.ya?ml$/i.test(file);
}

function filePriority(file: string) {
  const name = fileName(file);
  if (manifestTechnologies.has(name) || isDockerfile(name) || isWorkflow(file)) return 0;
  if (/^readme(?:\.|$)/.test(name) || /^(?:docker-)?compose\.ya?ml$/.test(name)) return 1;
  return 2;
}
