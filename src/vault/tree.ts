import { createHash } from "node:crypto";

interface Tree {
  entries: Map<string, Tree | Buffer>;
}

function object(kind: "blob" | "tree", bytes: Buffer) {
  return createHash("sha1").update(`${kind} ${bytes.length}\0`).update(bytes).digest();
}

function treeHash(tree: Tree): Buffer {
  const items = Array.from(tree.entries, ([name, child]) => {
    const file = Buffer.isBuffer(child);
    const order = Buffer.from(file ? name : `${name}/`);
    const header = Buffer.from(`${file ? "100644" : "40000"} ${name}\0`);
    const hash = file ? child : treeHash(child);

    return { order, header, hash };
  });
  items.sort((left, right) => left.order.compare(right.order));

  return object("tree", Buffer.concat(items.flatMap(({ header, hash }) => [header, hash])));
}

// Виртуальное дерево выбранных текстов. Права исполнения нормализованы, фильтры Git не запускаются.
export function treeId(files: { path: string; content: string }[]) {
  const root: Tree = { entries: new Map() };
  for (const file of files) {
    const parts = file.path.split("/");
    const name = parts.pop();
    let tree = root;
    for (const part of parts) {
      const child: Tree | Buffer = tree.entries.get(part) ?? { entries: new Map() };
      if (Buffer.isBuffer(child)) {
        throw new Error("Неоднозначный путь.");
      }
      tree.entries.set(part, child);
      tree = child;
    }
    if (!name || tree.entries.has(name)) {
      throw new Error("Неоднозначный путь.");
    }
    tree.entries.set(name, object("blob", Buffer.from(file.content)));
  }

  return treeHash(root).toString("hex");
}
