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

## Run locally

The toolkit is a static site. With Python 3 installed, run this command from the repository root and open [the local site](http://127.0.0.1:8000/).

```sh
python -m http.server 8000 --bind 127.0.0.1
```

There is no build step. Third-party libraries and their licence notices are included in `vendor/`.
