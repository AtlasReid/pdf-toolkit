# Atlas Reid PDF toolkit

[Open the PDF toolkit](https://pdf.atlasreid.com/) on your phone or computer. Choose a tool, select your PDFs and download the result. The files are processed in your browser. The site serves the application and its libraries, and the original documents stay on your device.

| Tool | What you can do |
| --- | --- |
| Merge | Arrange multiple PDFs in the order you want and combine them. |
| Split | Extract a page selection or download every page as a separate PDF. |
| Compress | Keep selectable text and links, or use image-based compression for scans. |
| Flatten | Export an image-only PDF or a PNG for each page. |
| Watermark | Add text to every page with adjustable placement and opacity. |
| Remove metadata | Clear document properties, XMP metadata and document identifiers. Page content, comments and attachments remain in the file. |

Multiple outputs download in a ZIP. Choose an unlocked copy when working with a password-protected document. Merge and split preserve saved form values as fixed page content and omit document bookmarks.

## Printable A4 templates

- **Agenda planner** prints one month, four months in a 2 × 2 grid, or one Monday–Sunday week on each A4 landscape sheet. Choose a date range and add dated entries before downloading, or leave space to write by hand.
- **Sketch paper** offers ruled lines, a square grid or a dot grid. Set the spacing in millimetres, choose portrait or landscape, and select the number of pages. Monochrome is the default. Turn it off to choose a colour.

Every planner and sketch-paper page includes the © Kai Atlas Reid credit, with the year range running from 2025 to the current year. Print the PDF at actual size (100%) to keep the selected physical spacing.

## Run locally

The toolkit is a static site. With Python 3 installed, run this command from the repository root and open [the local site](http://127.0.0.1:8000/).

```sh
python -m http.server 8000 --bind 127.0.0.1
```

There is no build step. Third-party libraries and their licence notices are included in `vendor/`.

The page links to its stylesheets and scripts with versioned URLs so returning browsers can pick up a release immediately after loading its HTML. When editing a versioned file, update its `?v=` value in the referring files to the first eight characters of `git hash-object <file>`. Work from dependencies back to `index.html`.
