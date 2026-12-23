import js from "@eslint/js";
import stylistic from "@stylistic/eslint-plugin";
import { defineConfig, globalIgnores } from "eslint/config";
import jsonc from "eslint-plugin-jsonc";
import tseslint from "typescript-eslint";

import airbnb from "./eslint/airbnb.js";
import imports from "./eslint/imports.js";
import local from "./eslint/local.js";
import typescript from "./eslint/typescript.js";

const format = stylistic.configs.customize({ jsx: false, indent: 2, quotes: "double", semi: true });
const lineLimit = (max) => ({ "local/max-lines-except-imports": ["error", max] });

// Относительные пути проверяет import-x/no-restricted-paths.
function restrictPackages(files, allowed) {
  return {
    files,
    rules: {
      "@typescript-eslint/no-restricted-imports": ["error", {
        patterns: [{
          regex: `^(?![.]{1,2}/|(?:${allowed})$)`,
          caseSensitive: true,
          message: `Разрешены только локальные импорты и ${allowed}.`,
        }],
      }],
    },
  };
}

export default defineConfig(
  globalIgnores(["dist/", ".npm-cache/", ".test-visor-*/", "coverage/"]),
  {
    files: ["**/*.{js,mjs,cjs,ts}"],
    extends: [js.configs.recommended, imports, format],
    rules: {
      ...airbnb,
      "@stylistic/arrow-parens": ["error", "always"],
      "@stylistic/brace-style": ["error", "1tbs"],
      "@stylistic/linebreak-style": ["error", "unix"],
      "@stylistic/max-len": ["error", { code: 120 }],
      "@stylistic/quote-props": ["error", "as-needed"],
      "@stylistic/padding-line-between-statements": ["error", { blankLine: "always", prev: "*", next: "return" }],
    },
  },
  {
    files: ["**/*.ts"],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    plugins: { local },
    rules: {
      ...typescript,
      "local/no-unhandled-error": "error",
      ...lineLimit(120),
    },
  },
  { files: ["src/contract.ts"], rules: lineLimit(126) },
  {
    files: ["src/**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        ...airbnb["no-restricted-syntax"],
        { selector: "ImportExpression, TSImportType", message: "Используйте статические импорты библиотеки." },
      ],
    },
  },
  restrictPackages(["src/**/*.ts"], "zod"),
  restrictPackages(["src/analysis.ts"], "typescript|node:path"),
  restrictPackages(["src/storage.ts", "src/disk/*.ts"], "zod|node:fs|node:path|node:crypto"),
  restrictPackages(["src/vault/files.ts"], "node:fs|node:path"),
  restrictPackages(["src/vault/discovery.ts"], "node:fs|node:path"),
  restrictPackages(["src/vault/watch-directories.ts"], "node:fs"),
  restrictPackages(["src/vault/ignore.ts"], "ignore|node:fs|node:path"),
  restrictPackages(["src/vault/tree.ts"], "node:crypto"),
  restrictPackages(["src/vault/knowledge.ts"], "node:path"),
  restrictPackages(["src/vault/markdown.ts"], "node:path|yaml(?:/package[.]json)?"),
  restrictPackages(["src/index.ts"], "node:crypto"),
  { files: ["example/**/*.ts"], rules: { "no-console": "off" } },
  {
    // До сборки пакета нет. check:package проверяет импорт из установленного архива.
    files: ["example/consumer.mjs"],
    rules: { "import-x/no-unresolved": ["error", { ignore: ["^visor-core$"] }] },
  },
  {
    files: ["package.json", "tsconfig*.json"],
    extends: [jsonc.configs["recommended-with-json"]],
    plugins: { "@stylistic": stylistic },
    rules: {
      "jsonc/indent": ["error", 2],
      "jsonc/key-spacing": "error",
      "jsonc/array-bracket-spacing": "error",
      "jsonc/object-curly-spacing": ["error", "always"],
      "@stylistic/linebreak-style": ["error", "unix"],
      "@stylistic/eol-last": "error",
      "@stylistic/no-trailing-spaces": "error",
    },
  },
);
