import { Pool } from 'pg';
import dotenv from 'dotenv';
import { log } from 'console';

dotenv.config();

const useSSL = String(process.env.POSTGRES_SSL || '').toLowerCase() === 'true';

// Prefer DATABASE_URL when provided (Render/Heroku style)
const databaseUrl = process.env.DATABASE_URL;

// PostgreSQL connection pool for trial management microservice
export const pgPool = databaseUrl
  ? new Pool({
      connectionString: databaseUrl,
      ssl: useSSL ? { rejectUnauthorized: false } : undefined,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
    })
  : new Pool({
      host: process.env.POSTGRES_HOST,
      user: process.env.POSTGRES_USER,
      password: process.env.POSTGRES_PASSWORD,
      database: process.env.POSTGRES_DB,
      port: parseInt(process.env.POSTGRES_PORT || '5432', 10),
      ssl: useSSL ? { rejectUnauthorized: false } : undefined,
      max: 10,
      min: 0,
      acquire: 30000,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
    });

// Test connection
pgPool.on('connect', () => {
  console.log('New PostgreSQL connection established for trial service');
});

pgPool.on('error', (err) => {
  console.error('PostgreSQL connection error in trial service:', err);
});

// Test database connection
export async function testConnection(): Promise<boolean> {
  try {
    const client = await pgPool.connect();
    await client.query('SELECT 1');
    client.release();
    console.log('Trial service database connection successful');
    return true;
  } catch (error) {
    console.error('Trial service database connection failed:', error);
    return false;
  }
}

