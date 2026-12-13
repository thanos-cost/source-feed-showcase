// Bundles the React page (web/main.tsx) into dist/web/app.js.
import { build } from "esbuild";

await build({
  entryPoints: ["web/main.tsx"],
  bundle: true,
  format: "esm",
  target: "es2022",
  jsx: "automatic",
  minify: true,
  sourcemap: true,
  outfile: "dist/web/app.js",
  define: { "process.env.NODE_ENV": '"production"' },
});
console.log("Built dist/web/app.js");
