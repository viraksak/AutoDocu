
# AutoDocu — Doc Quick Downloader (Studocu & Scribd Bookmarklet)

![How to install the Doc Downloader bookmarklet](bookmarklet-install.svg)

A lightweight, plain-JavaScript Chrome bookmarklet for downloading **Studocu** and **Scribd** documents that you are already authorized to access.

- **Zero dependencies** — pure vanilla JavaScript, no Chrome extension, no backend, no build step.
- **HD Full-Format PDF** — auto-scrolls through accessible pages, composites background graphics/diagrams and positioned text at HD resolution (up to `4096px`, matching native image resolution and preserving original page dimensions), and saves a valid PDF directly to your Downloads folder.
- **Authorized access only** — never bypasses authentication, paywalls, DRM, blur restrictions, or platform download limits.

---

## 1-Click to use

1. Open the live page: **[https://autostudocu.vercel.app/](https://autostudocu.vercel.app/)**
2. Show your Chrome Bookmarks Bar (`Ctrl+Shift+B` on Windows/Linux, `Cmd+Shift+B` on macOS).
3. **Drag the blue "Doc Downloader" button** onto your Bookmarks Bar (as shown in the animation above).

---

## Project Structure

```text
AutoDocu/
├── index.html               # 1-click drag-and-drop installer page
├── bookmarklet.js           # Full readable source (IIFE, zero dependencies)
├── bookmarklet-install.svg  # Visual install guide shown in README
├── README.md                # Documentation, manual bookmarklet URL, and troubleshooting
└── LICENSE                  # MIT License
```

## How to Use

1. Open any **Studocu** or **Scribd** document you are authorized to view.
2. Click the **Doc Downloader** bookmark on your Bookmarks Bar.
3. Click **Download Full PDF** (auto-scans all accessible pages and downloads `<Document Title>.pdf`) — or click **Use Studocu/Scribd Native Download (Original)** if your account has direct download permission.

---

## Important Limitations

- **Direct original PDF URLs:** Studocu and Scribd render documents in HTML/image/text layers rather than exposing a raw `.pdf` link in the DOM. The bookmarklet never invents undocumented endpoints; use the **Native Download (Original)** button in the popup when your account has download access.
- **Restricted/blurred pages:** Paywalled or blurred pages are automatically skipped.
- **Cross-origin (CORS) images:** If a CDN serves images without CORS headers, the browser's security model prevents JavaScript from reading those image pixels; only CORS-permitted images and the text layer can be captured.
