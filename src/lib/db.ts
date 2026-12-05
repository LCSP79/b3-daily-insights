import { MongoClient } from "mongodb";
import { getServerEnv } from "./env";

/**
 * One MongoClient per server instance. In development the client is kept on
 * globalThis so hot reloads don't open a new connection each time.
 */
const globalForMongo = globalThis as unknown as { _mongoClient?: Promise<MongoClient> };

export function getMongoClient(): Promise<MongoClient> {
  if (!globalForMongo._mongoClient) {
    const { MONGODB_URI } = getServerEnv();
    globalForMongo._mongoClient = new MongoClient(MONGODB_URI, {
      appName: "b3-daily-insights",
      maxPoolSize: 5,
    }).connect();
  }
  return globalForMongo._mongoClient;
}

export async function getDb() {
  const client = await getMongoClient();
  return client.db(getServerEnv().MONGODB_DB);
}
