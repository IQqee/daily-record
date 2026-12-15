import { readdirSync, readFileSync, statSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sourceRoot = resolve(root, "src");
const errors = [];

const walk = (directory) =>
  readdirSync(directory).flatMap((name) => {
    const file = join(directory, name);
    return statSync(file).isDirectory() ? walk(file) : [file];
  });

const files = walk(sourceRoot).filter(
  (file) => file.endsWith(".ts") && !file.endsWith(".d.ts"),
);

for (const file of files) {
  try {
    const source = readFileSync(file, "utf8");
    stripTypeScriptTypes(source, {
      mode: "transform",
      sourceMap: false,
      sourceUrl: file,
    });
  } catch (error) {
    errors.push(`${relative(root, file)}: ${error.message}`);
  }
}

if (errors.length) {
  console.error(`TypeScript syntax/transform check failed:\n${errors.join("\n")}`);
  process.exit(1);
}

console.log(
  `TypeScript syntax and type-annotation transform check passed (${files.length} files).`,
);
