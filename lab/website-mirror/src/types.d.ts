declare module 'css-tree' {
  export interface CssNode {
    type: string;
    name?: string;
    value?: string;
    prelude?: CssNode | null;
  }
  export function parse(
    css: string,
    options?: { parseValue?: boolean; parseAtrulePrelude?: boolean },
  ): CssNode;
  export function walk(ast: CssNode, fn: (node: CssNode) => void): void;
  export function generate(ast: CssNode): string;
}
