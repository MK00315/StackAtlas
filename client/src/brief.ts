export type EngineeringContext = { architecture: string; conventions: string; constraints: string };
type Finding = {
  id: string;
  severity: 'high' | 'medium' | 'low';
  title: string;
  service?: string;
  evidence: string;
  path: string;
  recommendation: string;
};
export type Analysis = {
  id: string | null;
  createdAt: string;
  path: string;
  services: string[];
  repository: {
    name: string; url: string; branch: string; description: string; language: string | null; files: string[]; technologies: string[];
  };
  infrastructure: {
    services: { name: string; image?: string }[];
    dependencies: { from: string; to: string }[];
    findings: Finding[];
  };
  context: EngineeringContext;
};
