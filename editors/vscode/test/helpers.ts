import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export interface FixtureDiagnostic {
  code?: number;
  codeName?: string;
  severity?: number;
  offset: bigint | number;
  endOffset: bigint | number;
  message: string;
  related: Array<{
    offset: bigint | number;
    endOffset: bigint | number;
    label: string;
  }>;
}

const repositoryRoot = resolve(__dirname, "../../../..");

export async function fixtureSources(): Promise<Array<{ path: string; text: string }>> {
  const root = resolve(repositoryRoot, "tests/fixtures");
  const files = await collectTlps(root);
  return Promise.all(files.map(async (path) => ({ path, text: await readFile(path, "utf8") })));
}

export async function loadEngine(): Promise<{
  parse(text: string): { close(): void };
}> {
  const modulePath = resolve(repositoryRoot, "bindings/javascript/src/index.mjs");
  return await import(pathToFileURL(modulePath).href) as {
    parse(text: string): { close(): void };
  };
}

async function collectTlps(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const paths = await Promise.all(entries.map(async (entry) => {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) return collectTlps(path);
    return entry.isFile() && entry.name.endsWith(".tlps") ? [path] : [];
  }));
  return paths.flat().sort();
}
