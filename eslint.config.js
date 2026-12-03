import js from "@eslint/js";
import eslintPluginPrettier from "eslint-plugin-prettier/recommended";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

export default tseslint.config(
  // Build output. Kept in step with .gitignore: these are generated, and
  // linting them is meaningless as well as slow: `.vercel` alone holds 12MB
  // of bundled code, which took `bun run lint` from about ninety seconds to
  // longer than anyone waits.
  {
    ignores: [
      "dist",
      "dist-ssr",
      ".output",
      ".vercel",
      ".netlify",
      ".vinxi",
      ".tanstack",
      // Build output of scripts/build-cli.ts. Linting a bundler's own
      // helpers produces thousands of formatting complaints about code
      // nobody wrote.
      "dist-cli",
      "packages/cli/devstation.js",
      // The Coding Agent's server, bundled by scripts/build-agent-server.ts
      // before the vite build.
      "src/lib/orchestrator/agent-server.gen.mjs",
      // Marketplace listings' own files: the software buyers get, written for
      // its own stack. The paid ones are hashed on chain, so they must not be
      // rewritten either.
      "src/lib/data/marketplace/official/*/files",
      "marketplace-content",
    ],
  },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "server-only",
              message:
                "TanStack Start does not use the Next.js `server-only` package. Rename the module to `*.server.ts` or mark it with `@tanstack/react-start/server-only`.",
            },
          ],
        },
      ],
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
    },
  },
  eslintPluginPrettier,
);
