import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { CreateBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import dotenv from "dotenv";
import { GenericContainer, Wait } from "testcontainers";
import type { TestProject } from "vitest/node";
import type { StorageOptions } from "../../src/infrastructure/external-services/storage/storage.types.js";

declare module "vitest" {
  interface ProvidedContext {
    databaseUrl: string;
    storageOptions: StorageOptions;
  }
}

// The same images as local development (docker-compose.yml in the root Ekam repository). Keep the versions in step.
const DATABASE_IMAGE = "postgres:17";
const STORAGE_IMAGE = "pgsty/silo:RELEASE.2026-11-12T00-00-00Z";

const DATABASE_NAME = "ekam_test";
const STORAGE_PORT = 9000;

const SERVER_ROOT = fileURLToPath(new URL("../../", import.meta.url));

/** The fixed values from .env.test. The addresses are added later, because Docker picks the ports. */
const settings = dotenv.parse(readFileSync(new URL("../../.env.test", import.meta.url)));

function requiredSetting(name: string): string {
  const value = settings[name];
  if (!value) throw new Error(`${name} is missing in .env.test`);
  return value;
}

async function startDatabase() {
  const container = await new PostgreSqlContainer(DATABASE_IMAGE).withDatabase(DATABASE_NAME).start();
  return { container, url: container.getConnectionUri() };
}

async function startStorage() {
  const accessKeyId = requiredSetting("S3_ACCESS_KEY_ID");
  const secretAccessKey = requiredSetting("S3_SECRET_ACCESS_KEY");
  const container = await new GenericContainer(STORAGE_IMAGE)
    .withCommand(["server", "/data"])
    .withEnvironment({ MINIO_ROOT_USER: accessKeyId, MINIO_ROOT_PASSWORD: secretAccessKey })
    .withExposedPorts(STORAGE_PORT)
    .withWaitStrategy(Wait.forHttp("/minio/health/ready", STORAGE_PORT))
    .start();
  const endpoint = `http://${container.getHost()}:${container.getMappedPort(STORAGE_PORT)}`;
  const options: StorageOptions = {
    bucket: requiredSetting("S3_BUCKET"),
    region: requiredSetting("S3_REGION"),
    accessKeyId,
    secretAccessKey,
    endpoint,
    publicEndpoint: endpoint,
    forcePathStyle: true,
  };
  return { container, options };
}

async function createBucket(options: StorageOptions): Promise<void> {
  const client = new S3Client({
    region: options.region,
    credentials: { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey },
    forcePathStyle: options.forcePathStyle,
    ...(options.endpoint === undefined ? {} : { endpoint: options.endpoint }),
  });
  try {
    await client.send(new CreateBucketCommand({ Bucket: options.bucket }));
  } finally {
    client.destroy();
  }
}

/** Runs the real migration script, so the tests use the same tables as the app and also check the migrations. */
async function runMigrations(databaseUrl: string, storage: StorageOptions): Promise<void> {
  await promisify(execFile)(process.execPath, ["--import", "tsx", "scripts/database/migrate.ts"], {
    cwd: SERVER_ROOT,
    // Only these values, nothing from the terminal. The two addresses come last, so they always win.
    env: {
      ...settings,
      DATABASE_URL: databaseUrl,
      MIGRATION_DATABASE_URL: databaseUrl,
      S3_ENDPOINT: storage.endpoint,
    },
  });
}

/**
 * Runs once before all tests. Docker picks free ports, so this never touches the containers of "make start".
 * The returned function runs once after all tests. If the run is killed, Testcontainers removes the containers itself.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const [database, storage] = await Promise.all([startDatabase(), startStorage()]);
  const stop = async (): Promise<void> => {
    await Promise.all([database.container.stop(), storage.container.stop()]);
  };

  try {
    await Promise.all([createBucket(storage.options), runMigrations(database.url, storage.options)]);
  } catch (error) {
    await stop();
    throw error;
  }

  project.provide("databaseUrl", database.url);
  project.provide("storageOptions", storage.options);
  return stop;
}
