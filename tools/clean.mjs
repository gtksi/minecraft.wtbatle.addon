import fs from "node:fs";
import path from "node:path";
import { DIST_DIR, ROOT_DIR, SCRIPTS_OUT_DIR } from "./paths.mjs";

for (const target of [SCRIPTS_OUT_DIR, DIST_DIR]) {
  if (fs.existsSync(target)) {
    fs.rmSync(target, { recursive: true, force: true });
    console.log(`[clean] 削除: ${path.relative(ROOT_DIR, target)}`);
  }
}
console.log("[clean] 完了");
