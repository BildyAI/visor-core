export function* references(line: string) {
  // Отметим начала, у которых есть подходящий закрывающий разделитель.
  const starts = new Uint8Array(line.length);
  let wikiEnd = false;
  let linkEnd = false;
  for (let index = line.length - 1; index >= 0; index -= 1) {
    const char = line[index];
    if (char === ")") {
      linkEnd = true;
    } else if (char === "]") {
      starts[index] = Number(linkEnd && line[index + 1] === "(");
      wikiEnd = line[index + 1] === "]";
    } else if (char === "\n") {
      wikiEnd = false;
    } else if (char === "[") {
      starts[index] = Number(wikiEnd && line[index + 1] === "[");
    }
  }

  const reference = /\[\[([^\x5b\]\n|#]+)(?:[#|][^\]\n]*)?\]\]|\]\(([^)#]+)(?:#[^)]*)?\)|`([^`]+)`/uy;
  let index = 0;
  while (index < line.length) {
    reference.lastIndex = index;
    const match = starts[index] || line[index] === "`" ? reference.exec(line) : null;
    if (match) {
      yield match;
      index = reference.lastIndex;
    } else {
      index += 1;
    }
  }
}
