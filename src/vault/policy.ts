export const vaultExtension = /\.(?:md|[cm]?[jt]s|[jt]sx)$/iu;
export const sensitiveVaultName
  = /(?:^|[._-])(?:secrets?|credentials?|passwords?|tokens?|id_rsa|id_ed25519|env)(?:[._-]|$)/iu;
const excluded = /^(?:node_modules|vendor|dist|build|coverage|out|target|secrets?|credentials?|private[-_]?keys?)$/iu;

export function excludedVaultSegment(name: string) {
  return name.startsWith(".") || excluded.test(name);
}
