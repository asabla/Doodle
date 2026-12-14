import { globSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import ts from "typescript";

function entryPoint(from, specifier) {
  if (/\.test\.[jt]s$/.test(from) && specifier.startsWith("node:")) {
    return true;
  }
  if (/[\\%?#]/.test(specifier)) {
    return false;
  }
  if (!specifier.startsWith("./") && !specifier.startsWith("../")) {
    return false;
  }

  const target = posix.join(posix.dirname(from), specifier);
  if (!target.startsWith("web/")) {
    return /^contracts\/v[1-9]\d*\/client(\.ts|\.js)?$/.test(target);
  }

  const feature = /^web\/features\/([^/]+)\/(.*)$/.exec(target);
  if (!feature) {
    return !target.startsWith("web/features/");
  }

  return (
    from.startsWith("web/features/" + feature[1] + "/") ||
    /^index\.(ts|js)$/.test(feature[2])
  );
}

function dependency(node) {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
    return node.moduleSpecifier;
  }

  if (
    ts.isCallExpression(node) &&
    (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === "require"))
  ) {
    return node.arguments[0] ?? node;
  }

  if (ts.isImportTypeNode(node)) {
    return node.argument.literal;
  }

  if (ts.isExternalModuleReference(node)) {
    return node.expression;
  }
}

export function inspect(file, text) {
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
  function visit(node) {
    const source = dependency(node);
    if (
      source &&
      (!ts.isStringLiteralLike(source) || !entryPoint(file, source.text))
    ) {
      const { line } = tree.getLineAndCharacterOfPosition(
        source.getStart(tree),
      );
      throw new Error(
        file + ":" + (line + 1) + " forbidden import " + source.getText(tree),
      );
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
}

export function migrations(files) {
  const seen = new Map();
  for (const file of files) {
    const match = /^(\d{6})_[a-z][a-z0-9_]*\.sql$/.exec(posix.basename(file));
    if (!match || match[1] === "000000") {
      throw new Error(
        "Expected a migration like 000001_project.sql, got " + file,
      );
    }

    const id = match[1];
    if (seen.has(id)) {
      throw new Error(
        "Duplicate migration " + id + " in " + seen.get(id) + " and " + file,
      );
    }
    seen.set(id, file);
  }
}

if (import.meta.main) {
  for (const file of globSync("web/**/*.{js,mjs,ts,tsx,jsx}")) {
    inspect(file.replaceAll("\\", "/"), readFileSync(file, "utf8"));
  }

  migrations(globSync("internal/**/migrations/**/*.sql"));
}
