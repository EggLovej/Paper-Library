import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const outputPath = fileURLToPath(
  new URL("../lib/supabase/database.types.ts", import.meta.url),
);
const checkOnly = process.argv.includes("--check");
const executable = process.platform === "win32" ? "npx.cmd" : "npx";
const result = spawnSync(
  executable,
  ["supabase", "gen", "types", "--local", "--schema", "public"],
  {
    cwd: projectRoot,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  },
);

if (result.status !== 0) {
  process.stderr.write(result.stderr || result.stdout);
  process.exit(result.status ?? 1);
}

const generated = `${result.stdout.trimEnd()}\n`;

if (checkOnly) {
  const committed = await readFile(outputPath, "utf8");

  if (committed !== generated) {
    console.error(
      "Generated Supabase types are stale. Run `npm run db:types` after changing migrations.",
    );
    process.exit(1);
  }

  console.log("Generated Supabase types match the local schema.");
} else {
  await writeFile(outputPath, generated);
  console.log("Updated lib/supabase/database.types.ts.");
}
