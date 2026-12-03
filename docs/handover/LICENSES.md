# Open-source licences

Generated from `package.json` and the installed packages (`node_modules/<name>/package.json`). Direct dependencies only; run `npx license-checker --summary` for the full tree.

DevStation itself is MIT-licensed (`LICENSE`).

## Summary

| Licence    | Packages |
| ---------- | -------- |
| MIT        | 47       |
| MPL-2.0    | 2        |
| ISC        | 1        |
| Apache-2.0 | 1        |

## Notes

- **MPL-2.0** (`@ethereumjs/evm`, `@ethereumjs/util`): file-level copyleft. Using them unmodified, as DevStation does, needs no change to DevStation's licence; changes to those files themselves would have to be published under MPL-2.0.
- **Smart contracts** in `contracts/` are MIT (SPDX headers).
- **Hosted Remix IDE** (ide.devstation.online) serves Remix, which is MIT-licensed by the Remix project.
- Fonts (Inter, Albert Sans, JetBrains Mono, DM Mono) load from Google Fonts under the SIL Open Font License 1.1.

## Packages

| Package                           | Version         | Licence                                                                                                         | Used at |
| --------------------------------- | --------------- | --------------------------------------------------------------------------------------------------------------- | ------- |
| @anthropic-ai/sdk                 | 0.124.0         | MIT                                                                                                             | runtime |
| @ethereumjs/common                | 4.4.0           | MIT                                                                                                             | runtime |
| @ethereumjs/evm                   | 3.1.1           | MPL-2.0                                                                                                         | runtime |
| @ethereumjs/util                  | 9.1.0           | MPL-2.0                                                                                                         | runtime |
| @monaco-editor/react              | 4.7.0           | MIT                                                                                                             | runtime |
| @netlify/blobs                    | 11.1.12         | MIT                                                                                                             | runtime |
| @remixproject/plugin              | 0.3.38          | MIT                                                                                                             | runtime |
| @remixproject/plugin-webview      | 0.3.38          | MIT (no licence field; part of the MIT-licensed remix-project/remix-plugin monorepo, like @remixproject/plugin) | runtime |
| @scure/bip39                      | 1.6.0           | MIT                                                                                                             | runtime |
| @tailwindcss/vite                 | 4.3.0           | MIT                                                                                                             | runtime |
| @tanstack/react-query             | 5.101.0         | MIT                                                                                                             | runtime |
| @tanstack/react-router            | 1.170.42        | MIT                                                                                                             | runtime |
| @tanstack/react-start             | 1.168.61        | MIT                                                                                                             | runtime |
| clsx                              | 2.1.1           | MIT                                                                                                             | runtime |
| date-fns                          | 4.4.0           | MIT                                                                                                             | runtime |
| lottie-react                      | 2.4.1           | MIT                                                                                                             | runtime |
| lucide-react                      | 0.575.0         | ISC                                                                                                             | runtime |
| monaco-editor                     | 0.55.1          | MIT                                                                                                             | runtime |
| react                             | 19.2.7          | MIT                                                                                                             | runtime |
| react-dom                         | 19.2.7          | MIT                                                                                                             | runtime |
| react-markdown                    | 10.1.0          | MIT                                                                                                             | runtime |
| recharts                          | 2.15.4          | MIT                                                                                                             | runtime |
| remark-gfm                        | 4.0.1           | MIT                                                                                                             | runtime |
| sonner                            | 2.0.7           | MIT                                                                                                             | runtime |
| tailwind-merge                    | 3.6.0           | MIT                                                                                                             | runtime |
| tailwindcss                       | 4.3.0           | MIT                                                                                                             | runtime |
| tw-animate-css                    | 1.4.0           | MIT                                                                                                             | runtime |
| viem                              | 2.52.0          | MIT                                                                                                             | runtime |
| vite-tsconfig-paths               | 6.1.1           | MIT                                                                                                             | runtime |
| wagmi                             | 2.19.5          | MIT                                                                                                             | runtime |
| zod                               | 4.6.7           | MIT                                                                                                             | runtime |
| zustand                           | 5.0.14          | MIT                                                                                                             | runtime |
| @eslint/js                        | 9.39.4          | MIT                                                                                                             | dev     |
| @lovable.dev/vite-tanstack-config | 2.3.2           | MIT                                                                                                             | dev     |
| @types/bun                        | 1.3.14          | MIT                                                                                                             | dev     |
| @types/node                       | 22.19.19        | MIT                                                                                                             | dev     |
| @types/react                      | 19.2.16         | MIT                                                                                                             | dev     |
| @types/react-dom                  | 19.2.3          | MIT                                                                                                             | dev     |
| @vitejs/plugin-react              | 5.2.0           | MIT                                                                                                             | dev     |
| eslint                            | 9.39.4          | MIT                                                                                                             | dev     |
| eslint-config-prettier            | 10.1.8          | MIT                                                                                                             | dev     |
| eslint-plugin-prettier            | 5.5.6           | MIT                                                                                                             | dev     |
| eslint-plugin-react-hooks         | 5.2.0           | MIT                                                                                                             | dev     |
| eslint-plugin-react-refresh       | 0.4.26          | MIT                                                                                                             | dev     |
| globals                           | 15.15.0         | MIT                                                                                                             | dev     |
| nitro                             | 3.0.260429-beta | MIT                                                                                                             | dev     |
| prettier                          | 3.8.3           | MIT                                                                                                             | dev     |
| solc                              | 0.8.26          | MIT                                                                                                             | dev     |
| typescript                        | 5.9.3           | Apache-2.0                                                                                                      | dev     |
| typescript-eslint                 | 8.60.1          | MIT                                                                                                             | dev     |
| vite                              | 7.3.7           | MIT                                                                                                             | dev     |
