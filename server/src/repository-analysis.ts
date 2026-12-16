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
