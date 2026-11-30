import { readFile } from "node:fs/promises";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    {
      name: "html-as-text",
      async load(id) {
        if (id.endsWith(".html")) {
          return `export default ${JSON.stringify(await readFile(id, "utf8"))};`;
        }
      },
    },
  ],
  test: { include: ["test/**/*.test.{ts,mjs}"] },
});
