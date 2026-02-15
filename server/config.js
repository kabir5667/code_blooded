/**
 * API server config. Does not modify any rosca-deployment files.
 * Reads deployment_info from path (relative to project root or cwd).
 */
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const PORT = process.env.API_PORT || 3001;
export const ALGOD_URL = process.env.ALGOD_URL || 'https://testnet-api.algonode.cloud';
/** Path to deployment_info.txt - sibling rosca-deployment folder */
export const DEPLOYMENT_INFO_PATH = process.env.DEPLOYMENT_INFO_PATH ||
  path.resolve(__dirname, '..', 'rosca-deployment', 'deployment_info.txt');
