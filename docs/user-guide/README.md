# User manuals

Start with **How Atest works** for the system overview, shared terminology and the
complete certificate journey. Use the mobile and web manuals for screen-by-screen
instructions. Shared explanations are maintained in the overview.

| Manual | Source (edit this) | Pictures | PDF |
| --- | --- | --- | --- |
| How Atest works | [overview/README.md](overview/README.md) | - | [atest-system-overview.pdf](atest-system-overview.pdf) |
| Mobile wallet | [mobile/README.md](mobile/README.md) | `mobile/images/` | [atest-mobile-user-manual.pdf](atest-mobile-user-manual.pdf) |
| Web console | [web/README.md](web/README.md) | `web/images/` | [atest-web-user-manual.pdf](atest-web-user-manual.pdf) |

## Building the PDFs

Run from the repository root, after editing the Markdown:

```bash
node docs/user-guide/build-pdf.mjs
```

This builds all three PDFs. Add `overview`, `mobile` or `web` to build only one.
The script needs Node 20 or newer and the
Playwright Chromium used by the back office (`cd back-office && npm ci && npx playwright install chromium`).

## Editing

Each figure is written like this:

```markdown
<img src="images/06-register.png" alt="License holder registration" width="270">

*Figure 6. License holder registration*

Explanation shown under the caption.
```

- Figure texts follow [STYLE.md](STYLE.md) (internal: caption, explanation, actions,
  optional *How to get there:* line, `> **Note:**` warnings).
- A `width` above 400 is laid out as a full-width (web) picture; smaller ones are
  phone pictures, placed two to a row in the PDF.
- A very tall web picture is printed full width in several parts, so it stays readable.
- Figure numbers are plain text. Renumber the following ones if you add or remove a figure.
- `## Heading` starts a new page in the PDF. A `<!-- pagebreak -->` line forces a break elsewhere.
- The converter understands headings, paragraphs, bold, italics, inline code, links,
  lists, tables and block quotes. It does not support nested lists or code blocks.

## Not part of the manuals

`STYLE.md`, `mobile/SCREENS.md` and `web/SCREENS.md` are internal: a style sheet and checklists (coverage, test data,
open problems), and some pictures in the `images/` folders are not used by the manuals.
Leave them out when handing the manuals over.
