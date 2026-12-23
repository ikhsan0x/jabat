/** Writes the files of the logo. Run it after changing `brand.ts`. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { files } from "./brand.ts";

for (const [path, content] of Object.entries(files)) {
  writeFileSync(join(import.meta.dirname, "..", path), content);
}
console.log(`Wrote ${Object.keys(files).length} files`);
