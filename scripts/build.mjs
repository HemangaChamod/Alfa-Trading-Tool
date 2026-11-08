import { cp, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";

const projectRoot = process.cwd();
const outputDirectory = join(projectRoot, "dist");
const staticFiles = ["index.html", "styles.css", "favicon.svg"];

await rm(outputDirectory, { recursive: true, force: true });
await mkdir(outputDirectory, { recursive: true });

for (const file of staticFiles) {
  await cp(join(projectRoot, file), join(outputDirectory, file));
}

await cp(join(projectRoot, "src"), join(outputDirectory, "src"), {
  recursive: true,
});

console.log("Static production build created in dist/");
