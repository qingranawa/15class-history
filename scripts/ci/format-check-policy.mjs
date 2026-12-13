const supportedFormatFile =
  /\.(?:cjs|css|html|js|json|md|mjs|ts|tsx|yml|yaml)$/i;

export function isFormatCheckSupported(file) {
  return supportedFormatFile.test(file);
}
