import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sourceRoot = resolve(root, "src");
const outputRoot = resolve(root, "dist");
const assetsRoot = resolve(outputRoot, "assets");

rmSync(outputRoot, { recursive: true, force: true });
mkdirSync(assetsRoot, { recursive: true });

const walk = (directory) =>
  readdirSync(directory).flatMap((name) => {
    const file = join(directory, name);
    return statSync(file).isDirectory() ? walk(file) : [file];
  });

const rewriteSpecifiers = (code) =>
  code.replace(
    /(\bfrom\s*|\bimport\s*)(["'])(\.[^"']+)\2/g,
    (match, prefix, quote, specifier) => {
      if (/\.(?:[cm]?js|json|css)$/.test(specifier)) return match;
      return `${prefix}${quote}${specifier}.js${quote}`;
    },
  );

const sourceFiles = walk(sourceRoot).filter(
  (file) =>
    file.endsWith(".ts") &&
    !file.endsWith(".d.ts") &&
    !file.endsWith(".test.ts"),
);

for (const file of sourceFiles) {
  const relativePath = relative(sourceRoot, file).split(sep).join("/");
  const source = readFileSync(file, "utf8");
  let code = stripTypeScriptTypes(source, {
    mode: "transform",
    sourceMap: false,
    sourceUrl: file,
  });
  code = rewriteSpecifiers(code);
  if (relativePath === "main.ts") {
    code = code.replace(/^\s*import\s+["']\.\/styles\.css["'];?\s*$/m, "");
  }
  const destination = resolve(assetsRoot, relativePath.replace(/\.ts$/, ".js"));
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, code);
}

cpSync(resolve(sourceRoot, "styles.css"), resolve(assetsRoot, "styles.css"));
const publicRoot = resolve(root, "public");
if (existsSync(publicRoot)) cpSync(publicRoot, outputRoot, { recursive: true });

let html = readFileSync(resolve(root, "index.html"), "utf8");
html = html
  .replace(
    /<script type="module" src="\/src\/main\.ts"><\/script>/,
    '<script type="module" src="./assets/main.js"></script>',
  )
  .replace(
    "</head>",
    '    <link rel="stylesheet" href="./assets/styles.css" />\n  </head>',
  );
writeFileSync(resolve(outputRoot, "index.html"), html);

console.log(`Built ${sourceFiles.length} TypeScript modules and static assets.`);
