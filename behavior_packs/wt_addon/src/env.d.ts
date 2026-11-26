/**
 * Minecraft Bedrock Script Engine (QuickJS) が提供する最小限のグローバル定義。
 * DOM/Node.js の未サポートAPI（window, setTimeout 等）を誤用しないよう、
 * tsconfig.json に "dom" を含めず必要最小限のみ宣言する。
 */
declare const console: {
  log(...args: unknown[]): void;
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
};
