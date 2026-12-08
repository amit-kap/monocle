/// <reference types="vite/client" />

declare module "markdown-it-footnote" {
  import type MarkdownIt from "markdown-it";
  const footnote: MarkdownIt.PluginSimple;
  export default footnote;
}

/** `version` from package.json and the git commit count, both set by vite.config.ts. */
declare const __APP_VERSION__: string;
declare const __APP_BUILD__: string;
