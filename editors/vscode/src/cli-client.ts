import { spawn } from "node:child_process";
import { access, realpath, stat } from "node:fs/promises";
import { constants } from "node:fs";
import { delimiter, isAbsolute, join, relative, sep } from "node:path";

export interface CliOptions {
  executable: string;
  timeoutMs: number;
  maxOutputBytes: number;
  workspacePaths: string[];
  trusted: boolean;
}

export function withinPath(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}

export async function findExecutable(configured: string, workspacePaths: string[], pathEnv = process.env.PATH ?? ""): Promise<string> {
  const roots = await Promise.all(workspacePaths.map(async (path) => {
    try { return await realpath(path); } catch { return path; }
  }));
  if (configured && !isAbsolute(configured)) throw new Error("The TLPS CLI path must be absolute.");
  const name = process.platform === "win32" ? "tlps.exe" : "tlps";
  const candidates = configured ? [configured] : pathEnv.split(delimiter)
    .filter((dir) => isAbsolute(dir)).map((dir) => join(dir, name));
  for (const candidate of candidates) {
    try {
      const resolved = await realpath(candidate);
      // Never auto-discover executables from the workspace, including through symlinks.
      if (!configured && roots.some((root) => withinPath(root, resolved))) continue;
      if (!(await stat(resolved)).isFile()) continue;
      await access(resolved, process.platform === "win32" ? constants.F_OK : constants.X_OK);
      return resolved;
    } catch { /* Try the next PATH entry. */ }
  }
  throw new Error("TLPS CLI was not found. Install tlps or set tlps.cli.path to its absolute path.");
}

export function runProcess(executable: string, args: string[], input: string, timeoutMs: number,
  maxOutputBytes: number, signal?: AbortSignal): Promise<string> {
  if (signal?.aborted) return Promise.reject(new Error("TLPS operation cancelled."));
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let size = 0;
    let finished = false;
    const finish = (error?: Error, value = ""): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      if (error) { child.kill(); reject(error); } else resolve(value);
    };
    const abort = (): void => finish(new Error("TLPS operation cancelled."));
    const timer = setTimeout(() => finish(new Error("TLPS CLI timed out.")), timeoutMs);
    signal?.addEventListener("abort", abort, { once: true });
    const collect = (target: Buffer[], chunk: Buffer): void => {
      if (finished) return;
      size += chunk.length;
      if (size > maxOutputBytes) finish(new Error("TLPS CLI output exceeded the configured limit."));
      else target.push(chunk);
    };
    child.stdout.on("data", (chunk: Buffer) => collect(stdout, chunk));
    child.stderr.on("data", (chunk: Buffer) => collect(stderr, chunk));
    child.on("error", (error) => finish(error));
    child.stdin.on("error", () => { /* The exit status reports early process termination. */ });
    child.on("close", (code) => {
      if (code !== 0) finish(new Error(Buffer.concat(stderr).toString("utf8").trim() || `TLPS CLI exited with status ${code}.`));
      else finish(undefined, Buffer.concat(stdout).toString("utf8"));
    });
    child.stdin.end(input, "utf8");
  });
}

export class TlpsCli {
  private checked?: { executable: string; version: string };
  constructor(private readonly options: () => CliOptions) {}

  async info(signal?: AbortSignal): Promise<{ executable: string; version: string }> {
    const options = this.options();
    if (!options.trusted) throw new Error("CLI operations require a trusted workspace.");
    const executable = await findExecutable(options.executable, options.workspacePaths);
    if (this.checked?.executable === executable) return this.checked;
    const version = await runProcess(executable, ["--version"], "", options.timeoutMs, 65536, signal);
    if (!/^TLPS specification v?0\.3\.\d+\s*$/m.test(version)) {
      throw new Error("The TLPS CLI must support specification 0.3.x. Check the CLI version.");
    }
    this.checked = { executable, version: version.trim() };
    return this.checked;
  }

  async help(signal?: AbortSignal): Promise<string> {
    const { executable } = await this.info(signal);
    const options = this.options();
    return runProcess(executable, ["--help"], "", options.timeoutMs, options.maxOutputBytes, signal);
  }

  async query(source: string, query: string, selection: { name?: string; default?: boolean; schema?: boolean } = {},
    output: "json" | "tlps" = "json", signal?: AbortSignal): Promise<string> {
    const { executable } = await this.info(signal);
    const options = this.options();
    const args = ["--output", output, "--limit", `output-bytes=${options.maxOutputBytes}`];
    if (selection.name !== undefined) args.push("--name", selection.name);
    if (selection.default) args.push("--default");
    if (selection.schema) args.push("--schema");
    args.push("--", query || ".", "-");
    return runProcess(executable, args, source, options.timeoutMs, options.maxOutputBytes, signal);
  }
}
