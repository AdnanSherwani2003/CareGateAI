import { spawnSync } from "node:child_process";

const expectedMajor = 24;
let failed = false;
if (Number(process.versions.node.split(".")[0]) !== expectedMajor) {
  failed = true;
  console.error("Node 24 is required; see .node-version.");
} else console.log(`Node ${process.version}: compatible`);
for (const [command, args, required] of [
  ["uv", ["--version"], true],
  ["docker", ["compose", "version"], false],
  ["docker", ["info", "--format", "{{.ServerVersion}}"], false],
]) {
  const result = spawnSync(command, args, { encoding: "utf8", timeout: 10000 });
  const ok = result.status === 0;
  console.log(
    `${command} ${args.join(" ")}: ${ok ? result.stdout.trim() : "unavailable"}${required ? " (required)" : " (optional for native mock run)"}`,
  );
  if (required && !ok) failed = true;
}
process.exitCode = failed ? 1 : 0;
