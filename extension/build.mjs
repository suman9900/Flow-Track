import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";

const distDir = resolve("dist");
rmSync(distDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });

await build({
  entryPoints: {
    "background/service_worker": "src/background/service_worker.ts",
    "content/content_script": "src/content/content_script.ts",
    "popup/popup": "src/popup/popup.ts",
    "options/options": "src/options/options.ts",
  },
  outdir: distDir,
  bundle: true,
  format: "esm",
  target: ["chrome120"],
  sourcemap: true,
});

cpSync("manifest.json", resolve(distDir, "manifest.json"));
cpSync("src/popup/popup.html", resolve(distDir, "popup/popup.html"));
cpSync("src/popup/popup.css", resolve(distDir, "popup/popup.css"));
cpSync("src/options/options.html", resolve(distDir, "options/options.html"));
cpSync("src/options/options.css", resolve(distDir, "options/options.css"));

console.log("Built Chrome extension into extension/dist/");
