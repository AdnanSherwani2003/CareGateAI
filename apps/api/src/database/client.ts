import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "../generated/prisma/client.js";

export function createClient(connection: string): PrismaClient {
  const url = new URL(connection);
  if (
    url.protocol !== "mysql:" ||
    url.search ||
    !["127.0.0.1", "localhost", "mysql", "[::1]"].includes(url.hostname)
  )
    throw new Error("A local mysql:// URL without query parameters is required");
  return new PrismaClient({
    adapter: new PrismaMariaDb({
      host: url.hostname,
      port: Number(url.port || "3306"),
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: url.pathname.slice(1),
      connectionLimit: 5,
      connectTimeout: 5000,
      acquireTimeout: 5000,
      // MySQL 8 caching_sha2_password handshake on this synthetic, local-only profile.
      allowPublicKeyRetrieval: true,
    }),
  });
}
