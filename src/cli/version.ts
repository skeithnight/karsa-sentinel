import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

let cachedVersion: string | undefined;

export function getPackageVersion(): string {
  if (cachedVersion) return cachedVersion;
  try {
    const pkg = require("../../package.json") as { version?: string };
    cachedVersion = pkg.version || "1.0.0";
  } catch {
    cachedVersion = "1.0.0";
  }
  return cachedVersion;
}
