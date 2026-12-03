// Enforces frontend architecture section 6 import rules without extra tooling.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const FORBIDDEN = {
  "packages/staff-app": [/from\s+["'](electron|next(\/[^"']*)?|node:[^"']+|fs|path|better-sqlite3)["']/],
  "packages/domain": [/from\s+["'](react|react-dom|electron|next|node:[^"']+)["']/],
  "packages/api-client": [/from\s+["'](electron|next|node:[^"']+|react)["']/],
  "packages/i18n": [/from\s+["'](react|react-dom|electron|next|node:[^"']+)["']/],
};
const APP_IMPORT = /from\s+["'](\.\.\/)+apps\/|from\s+["']@wp\/(staff-web|customer-web|desktop)["']/;

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (/\.(ts|tsx)$/.test(name)) yield p;
  }
}

let failures = 0;
for (const pkg of readdirSync(join(root, "packages"))) {
  const dir = join(root, "packages", pkg);
  if (!statSync(dir).isDirectory()) continue;
  const rules = FORBIDDEN[`packages/${pkg}`] ?? [];
  for (const file of walk(dir)) {
    const text = readFileSync(file, "utf8");
    const rel = relative(root, file);
    for (const rule of rules) {
      if (rule.test(text)) {
        console.error(`BOUNDARY: ${rel} imports a forbidden module`);
        failures++;
      }
    }
    if (APP_IMPORT.test(text)) {
      console.error(`BOUNDARY: ${rel} (package) imports an app`);
      failures++;
    }
  }
}
if (failures) process.exit(1);
console.log("Boundary check passed.");
