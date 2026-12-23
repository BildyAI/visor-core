import importX, { createNodeResolver } from "eslint-plugin-import-x";

const zones = [
  { target: "src", from: ["test", "example", "eslint", "eslint.config.js", "dist", "adapters"] },
  {
    target: "src",
    from: ["src/**/{__tests__,__mocks__,fixtures,mocks,test,tests}/**", "src/**/*{Mock,Mocks,Fixtures}.ts"],
  },
  { target: "src/contract.ts", from: "src" },
  { target: "src/core", from: "src", except: ["./contract.ts", "./core"] },
  { target: ["src/core/context.ts"], from: "src", except: ["./contract.ts"] },
  {
    target: ["src/analysis.ts", "src/core/execution.ts", "src/core/records.ts"],
    from: "src",
    except: ["./contract.ts", "./core/ports.ts"],
  },
  { target: "src/core/ports.ts", from: "src", except: ["./contract.ts", "./core/vault.ts"] },
  { target: "src/core/vault.ts", from: "src", except: ["./contract.ts"] },
  { target: "src/memory.ts", from: "src", except: ["./core/ports.ts", "./core/vault.ts"] },
  ...["disk", "vault"].map((name) => ({
    target: name === "disk" ? ["src/disk", "src/storage.ts"] : "src/vault",
    from: "src",
    except: ["./contract.ts", "./core/ports.ts", "./core/vault.ts", `./${name}`],
  })),
  { target: ["example", "test/!(ports.test.ts)", "test/*/**", "adapters"], from: "src", except: ["./index.ts"] },
  {
    target: "test/ports.test.ts",
    from: "src",
    except: ["./index.ts", "./core/scenarios.ts", "./core/ports.ts"],
  },
];

export default {
  plugins: { "import-x": importX },
  settings: {
    // Проверяем доступность зависимостей, не разбирая их собранный код.
    "import-x/ignore": ["[/\\\\]node_modules[/\\\\]"],
    "import-x/resolver-next": [createNodeResolver({ extensions: [".ts", ".js", ".json"] })],
    "import-x/extensions": [".ts", ".js"],
    "import-x/parsers": { "@typescript-eslint/parser": [".ts"] },
  },
  rules: {
    "import-x/order": ["error", {
      groups: ["builtin", "external", "internal", "parent", "sibling", "index"],
      alphabetize: { order: "asc" },
      "newlines-between": "always",
      warnOnUnassignedImports: true,
    }],
    "import-x/no-restricted-paths": ["error", { zones }],
    "import-x/extensions": ["error", "always", { ignorePackages: true, checkTypeImports: true }],
    "import-x/no-extraneous-dependencies": ["error", {
      devDependencies: ["test/**", "eslint/**", "eslint.config.js"],
    }],
    "import-x/first": "error",
    "import-x/default": "error",
    "import-x/export": "error",
    "import-x/newline-after-import": "error",
    "import-x/no-absolute-path": "error",
    "import-x/no-amd": "error",
    "import-x/no-duplicates": "error",
    "import-x/no-dynamic-require": "error",
    "import-x/no-empty-named-blocks": "error",
    "import-x/no-import-module-exports": "error",
    "import-x/no-mutable-exports": "error",
    "import-x/no-named-default": "error",
    "import-x/no-rename-default": "error",
    "import-x/no-self-import": "error",
    "import-x/no-unresolved": "error",
    "import-x/no-useless-path-segments": "error",
  },
};
