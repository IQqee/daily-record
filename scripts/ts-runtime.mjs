import { readFileSync } from "node:fs";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import { fileURLToPath } from "node:url";

const hasExtension = (specifier) =>
  /\.(?:ts|[cm]?js|json|css)$/.test(new URL(specifier, "file:///").pathname);

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier.startsWith(".") &&
      !hasExtension(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (
      url.startsWith("file:") &&
      url.endsWith(".ts") &&
      !url.endsWith(".d.ts")
    ) {
      const source = readFileSync(fileURLToPath(url), "utf8");
      const transformed = stripTypeScriptTypes(source, {
        mode: "transform",
        sourceMap: false,
        sourceUrl: url,
      });
      return { format: "module", source: transformed, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
