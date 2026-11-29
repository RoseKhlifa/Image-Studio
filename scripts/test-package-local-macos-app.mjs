import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const packageScript = readFileSync(new URL("./package-local-macos-app.sh", import.meta.url), "utf8");
const downstreamExitCode = 83;

function runPackaging(t, exitCodes) {
  // Run the real packaging script in an isolated project. Stop at the first Go
  // command so these tests never build, sign, or register an application.
  const root = mkdtempSync(path.join(tmpdir(), "image studio retry "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = path.join(root, "fake-bin");
  const project = path.join(root, "image-studio");
  const log = path.join(root, "commands.jsonl");
  const models = path.join(project, "frontend/wailsjs/go/models.ts");
  const originalModels = "// Generated models fixture  \n\n";
  for (const dir of [bin, path.join(root, "scripts"), path.dirname(models), path.join(project, "frontend/node_modules"), path.join(project, "build/bin")]) {
    mkdirSync(dir, { recursive: true });
  }
  writeFileSync(path.join(root, "scripts/package-local-macos-app.sh"), packageScript);
  writeFileSync(path.join(project, "wails.json"), JSON.stringify({ name: "retry-fixture", outputfilename: "retry-fixture" }));
  writeFileSync(path.join(project, "build/appicon.png"), "icon fixture");
  writeFileSync(models, originalModels);
  writeFileSync(log, "");
  symlinkSync(process.execPath, path.join(bin, "node"));
  const stub = `#!/usr/bin/env node
import { appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
const command = path.basename(process.argv[1]);
const log = process.env.RETRY_TEST_LOG;
const previous = readFileSync(log, "utf8").trim().split("\\n").filter(Boolean).map(line => JSON.parse(line));
appendFileSync(log, JSON.stringify({ command, args: process.argv.slice(2) }) + "\\n");
if (command === "npm") {
  const codes = JSON.parse(process.env.RETRY_TEST_EXIT_CODES);
  const attempt = previous.filter(entry => entry.command === "npm").length;
  process.exit(codes[Math.min(attempt, codes.length - 1)]);
}
process.exit(command === "go" ? ${downstreamExitCode} : 0);
`;
  // Explicit module type keeps stub behavior independent of the host's Node defaults.
  writeFileSync(path.join(bin, "package.json"), '{"type":"module"}\n');
  for (const command of ["npm", "go", "sleep"]) {
    writeFileSync(path.join(bin, command), stub, { mode: 0o755 });
  }
  const result = spawnSync("/bin/bash", [path.join(root, "scripts/package-local-macos-app.sh")], {
    cwd: root,
    encoding: "utf8",
    timeout: 15_000,
    env: {
      ...process.env,
      PATH: `${bin}${path.delimiter}${process.env.PATH ?? ""}`,
      GO_COMPILER: path.join(bin, "go"),
      RETRY_TEST_LOG: log,
      RETRY_TEST_EXIT_CODES: JSON.stringify(exitCodes),
    },
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null, result.stderr);
  const commands = readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
  for (const command of commands.filter(entry => entry.command === "npm")) {
    assert.deepEqual(command.args, ["run", "build:macos"]);
  }
  return { ...result, commands, models: readFileSync(models, "utf8"), originalModels };
}

test("frontend failure exhausts three attempts and stops packaging with the command's exit code", t => {
  const result = runPackaging(t, [37]);
  assert.equal(result.status, 37, result.stderr);
  assert.deepEqual(result.commands.map(entry => entry.command), ["npm", "sleep", "npm", "sleep", "npm"]);
  assert.equal(result.models, result.originalModels, "failed frontend must not enter later packaging steps");
  assert.match(result.stderr, /command failed \(exit 37\), retrying 1\/3/);
  assert.match(result.stderr, /command failed \(exit 37\), retrying 2\/3/);
});

test("retry exhaustion returns the last failure code when attempts fail differently", t => {
  const result = runPackaging(t, [7, 23, 41]);
  assert.equal(result.status, 41, result.stderr);
  assert.equal(result.commands.filter(entry => entry.command === "npm").length, 3);
  assert.equal(result.commands.some(entry => entry.command === "go"), false);
});

test("immediate frontend success proceeds to the build without retrying", t => {
  const result = runPackaging(t, [0]);
  assert.equal(result.status, downstreamExitCode, result.stderr);
  assert.deepEqual(result.commands.map(entry => entry.command), ["npm", "go"]);
  assert.doesNotMatch(result.stderr, /retrying/);
});

test("frontend success on the final attempt proceeds to the build", t => {
  const result = runPackaging(t, [7, 23, 0]);
  assert.equal(result.status, downstreamExitCode, result.stderr);
  assert.deepEqual(result.commands.map(entry => entry.command), ["npm", "sleep", "npm", "sleep", "npm", "go"]);
  assert.match(result.stderr, /command failed \(exit 7\), retrying 1\/3/);
  assert.match(result.stderr, /command failed \(exit 23\), retrying 2\/3/);
});

test("retry helper preserves empty, spaced, and shell-special command arguments", () => {
  const retryFunction = packageScript.match(/^run_with_retry\(\) \{\n[\s\S]*?^\}/m)?.[0];
  assert.ok(retryFunction, "packaging script must define run_with_retry");
  const args = ["", "two words", "*.png", "$HOME", "a'b\"c;d"];
  const result = spawnSync("/bin/bash", [
    "-c", `set -euo pipefail\n${retryFunction}\nrun_with_retry 1 0 "$@"`, "retry-argument-test",
    process.execPath, "--input-type=module", "-e", "process.stdout.write(JSON.stringify(process.argv.slice(1)))", "--", ...args,
  ], { encoding: "utf8", timeout: 15_000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), args);
});
