// Writes studio/plugin.ts: the whole connector in one file, for the Plugin Studio editor.
// The types are checked here (npm run typecheck) and removed by the bundler, so the
// studio is told not to check them again. It compiles to ES5: no spread of a Set.
import { build } from "esbuild";

await build({
  entryPoints: ["index.ts"],
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2020",
  external: ["@superhuman/plugins-sdk"],
  charset: "utf8",
  outfile: "studio/plugin.ts",
  banner: {
    js: "// @ts-nocheck\n// One file for the Plugin Studio editor, made from index.ts and lib/ (npm run studio).",
  },
});
