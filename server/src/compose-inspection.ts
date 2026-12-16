import { isMap, isScalar, parseDocument } from 'yaml';

const githubOrigin = 'https://api.github.com';
const composeNames = ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml'];
const composeBytes = 1024 * 1024;
const metadataBytes = 256 * 1024;
const treeBytes = 8 * 1024 * 1024;
const blobResponseBytes = 2 * 1024 * 1024;
const maxServices = 256;
