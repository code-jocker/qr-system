import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, '../../../..');

dotenv.config({ path: path.resolve(REPO_ROOT, '.env') });
dotenv.config({ path: path.resolve(REPO_ROOT, 'apps/api/.env') });

const trimmed = (value, fallback = '') => (value === undefined || value === null || value === '' ? fallback : String(value).trim());
const origins = (value) => trimmed(value).split(',').map((origin) => origin.trim().replace(/\/$/, '')).filter(Boolean);

export const env = {
  nodeEnv: trimmed(process.env.NODE_ENV, 'development'),
  get isProduction() {
    return this.nodeEnv === 'production';
  },
  get isTest() {
    return this.nodeEnv === 'test';
  },
  port: Number(trimmed(process.env.PORT, '4000')),
  mongoUri: trimmed(process.env.MONGODB_URI),
  testMongoUri: trimmed(process.env.TEST_MONGODB_URI),
  jwtSecret: trimmed(process.env.JWT_SECRET),
  jwtExpiresIn: trimmed(process.env.JWT_EXPIRES_IN, '12h'),
  webOrigins: origins(process.env.WEB_ORIGIN || 'http://localhost:5173'),
  publicWebOrigin: trimmed(process.env.PUBLIC_WEB_ORIGIN, trimmed(process.env.WEB_ORIGIN, 'http://localhost:5173')).replace(/\/$/, ''),
  uploadDir: path.resolve(REPO_ROOT, 'apps/api/uploads'),
  demo: {
    email: trimmed(process.env.DEMO_EMAIL, 'manager@restroflow.local'),
    password: trimmed(process.env.DEMO_PASSWORD, 'ChangeMe123!'),
    platformEmail: trimmed(process.env.PLATFORM_ADMIN_EMAIL, 'admin@restroflow.local'),
    platformPassword: trimmed(process.env.PLATFORM_ADMIN_PASSWORD, 'ChangeMe123!'),
    tenantName: trimmed(process.env.SEED_TENANT_NAME, 'Demo Bistro'),
    tenantSlug: trimmed(process.env.SEED_TENANT_SLUG, 'demo-bistro'),
    branchName: trimmed(process.env.SEED_BRANCH_NAME, 'Main Branch'),
    branchSlug: trimmed(process.env.SEED_BRANCH_SLUG, 'main-branch'),
    currency: trimmed(process.env.SEED_CURRENCY, 'USD'),
    timezone: trimmed(process.env.SEED_TIMEZONE, 'UTC'),
  },
};

export function assertRuntimeConfig() {
  const missing = [];
  if (!env.mongoUri) missing.push('MONGODB_URI');
  if (!env.jwtSecret || env.jwtSecret.length < 16) missing.push('JWT_SECRET (min 16 characters)');
  if (missing.length) {
    throw new Error(`Missing or invalid configuration: ${missing.join(', ')}. Copy .env.example to .env and fill it in.`);
  }
}

export function deriveTestMongoUri(baseUri) {
  if (env.testMongoUri) return env.testMongoUri;
  const uri = baseUri || env.mongoUri;
  if (!uri) return '';
  const match = uri.match(/^(mongodb(?:\+srv)?:\/\/[^/?]+)(?:\/([^?]*))?(\?.*)?$/);
  if (!match) return uri;
  const [, hostPart, dbName, query = ''] = match;
  const testDb = dbName && dbName !== '' ? `${dbName}_test` : 'restroflow_test';
  return `${hostPart}/${testDb}${query}`;
}
