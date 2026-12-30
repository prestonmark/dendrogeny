# Branding

The source drawings for Dendrogeny's logo, acorn and loaders (#178). The owner chose them from design sheets made with Claude. ADR 0010, "Logo and loaders", says how the app uses them.

| File                          | What it is                                                        |
| ----------------------------- | ----------------------------------------------------------------- |
| `dendrogeny-logo.svg`         | The oak in full detail, for 60 pixels and up                      |
| `dendrogeny-logo-small.svg`   | The oak cut simpler, for smaller sizes such as the header         |
| `dendrogeny-favicon.svg`      | The small oak, green in light mode and lighter green in dark mode |
| `dendrogeny-acorn.svg`        | The acorn in full detail, for adding someone or starting a tree   |
| `dendrogeny-acorn-small.svg`  | The acorn cut simpler, for beside a link                          |
| `dendrogeny-loader-short.svg` | A rocking acorn, for ordinary waits                               |
| `dendrogeny-loader-long.svg`  | An acorn that grows into an oak, every six seconds, for long jobs |

The app doesn't load these files. It draws the same shapes from `apps/web/src/brand/shapes.ts`, and `shapes.test.ts` fails if the two drift apart. After redrawing one here, copy its path data there, then run `node scripts/make-icons.ts` in `apps/web` to remake the PNG icons, and update `apps/web/public/favicon.svg`.

Each file carries a signed provenance record (C2PA) in its `<metadata>`, saying Claude made it. It holds no personal data. Copies the app serves leave it out, as it's most of each file's size.
