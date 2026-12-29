// Bundles the tests with the esbuild that the SDK brings, then runs them with node.
// `npm test` uses a fake API. `npm run test:live` makes a few real calls and one small task (a few credits) with
// the key in the file that AUTOMATIO_KEY_FILE names; the key is never printed.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const sdkRequire = createRequire(require.resolve("@superhuman/plugins-sdk"));
const esbuild = sdkRequire("esbuild");
const name = process.argv.includes("--live") ? "live" : "connector";

await esbuild.build({
  entryPoints: [`test/${name}.test.ts`],
  bundle: true,
  platform: "node",
  packages: "external",
  outdir: ".test-build",
  outExtension: { ".js": ".cjs" },
  logLevel: "error",
});
const run = spawnSync(process.execPath, ["--test", `.test-build/${name}.test.cjs`], {
  stdio: "inherit",
});
process.exit(run.status ?? 1);
