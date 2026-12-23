import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const profiles = { small: 12, large: 400 };

export function group(index: number) {
  const name = `group-${String(index).padStart(4, "0")}`;

  return {
    name,
    module: `${name}/calculate.ts`,
    helper: `${name}/offset.js`,
    test: `${name}/calculate.test.ts`,
    note: `${name}/design.md`,
    guide: `${name}/guide.md`,
    token: `vault-benchmark-${name}`,
    architecture: "Расчёт описан в [модуле](calculate.ts#calculate).",
  };
}

export function generate(root: string, groups: number) {
  mkdirSync(root);
  const paths: string[] = [];
  let totalBytes = 0;
  for (let index = 0; index < groups; index += 1) {
    const item = group(index);
    const next = group((index + 1) % groups);
    const files = {
      [item.module]: [
        "import { offset } from \"./offset.js\";",
        `export function calculate(value: number) { return value + offset + ${index}; }`,
        ...Array.from({ length: 24 }, (_, n) => `export const rule${n} = (value: number) => calculate(value + ${n});`),
        "",
      ].join("\n"),
      [item.helper]: `export const offset = ${index % 17};\n`,
      [item.test]: [
        "import assert from \"node:assert/strict\";",
        "import { test } from \"node:test\";",
        "import { calculate } from \"./calculate.ts\";",
        `test("calculate", () => assert.equal(calculate(1), ${1 + index + index % 17}));\n`,
      ].join("\n"),
      [item.note]: [
        "---",
        `id: ${item.token}`,
        "tags: [benchmark, calculation]",
        "---",
        "# Расчёт",
        item.architecture,
        `См. [[${next.guide.slice(0, -3)}#Правила|правила соседней группы]].`,
        "Устаревшая ссылка [[архив-правил]].",
        "",
        ...Array.from({ length: 8 }, (_, n) =>
          `Правило ${n + 1} в ${item.name}. Пример исходных данных и ожидаемого результата расчёта.`),
        "",
      ].join("\n"),
      [item.guide]: "# Правила\n\n[Описание расчёта](design.md#расчёт).\n",
    };
    mkdirSync(join(root, item.name));
    for (const [path, content] of Object.entries(files)) {
      writeFileSync(join(root, path), content, { flag: "wx" });
      paths.push(path);
      totalBytes += Buffer.byteLength(content);
    }
  }

  return { paths: paths.sort(), totalBytes, visitedEntries: paths.length + groups };
}
