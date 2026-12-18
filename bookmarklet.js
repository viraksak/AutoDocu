/*!
 * Studocu Quick Downloader (Bookmarklet)
 * Lightweight plain-JavaScript bookmarklet for downloading Studocu documents
 * that the user is already authorized to access.
 *
 * Priority:
 *   Method A: Use an existing authorized original PDF link/resource (or Studocu's native download button).
 *   Method B: Auto-scroll through all accessible pages, composite each page's background images/diagrams
 *             AND HTML text layer at exact on-screen positions, and directly download a valid PDF file.
 *
 * Strictly read-only with respect to platform access controls:
 *   - Never bypasses authentication, paywalls, DRM, or blur/preview limits.
 *   - Never invents undocumented endpoints or scrapes restricted pages.
 */
(function () {
  'use strict';

  var ROOT_ID = '__sd_dl_root';
  var STYLE_ID = '__sd_dl_style';
  var HEADER_NAME = 'viraksakkoy';

  // Prevent duplicate popup instances
  var existing = document.getElementById(ROOT_ID);
  if (existing) {
    existing.style.transition = 'transform 120ms ease';
    existing.style.transform = 'scale(1.03)';
    setTimeout(function () {
      if (existing) existing.style.transform = 'scale(1)';
    }, 150);
    return;
  }

  var activeBlobUrls = [];
  var isBusy = false;
  var cancelRequested = false;

  function trackBlobUrl(url) {
    activeBlobUrls.push(url);
    return url;
  }

  function revokeAllBlobUrls() {
    while (activeBlobUrls.length) {
      try {
        URL.revokeObjectURL(activeBlobUrls.pop());
      } catch (_) {}
    }
  }

  function sanitizeFilename(name) {
    var clean = String(name || '')
      .replace(/\s*[-|–—]\s*(Studocu|Scribd).*$/i, '')
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean) clean = 'document';
    if (clean.length > 120) clean = clean.slice(0, 120).trim();
    return clean;
  }

  function getDocumentTitle() {
    var h1 = document.querySelector('main h1, [data-test-selector*="document-title"], [data-e2e="doc_page_title"], h1');
    if (h1 && h1.textContent && h1.textContent.trim().length > 2) {
      return sanitizeFilename(h1.textContent);
    }
    var og = document.querySelector('meta[property="og:title"]');
    if (og && og.content && og.content.trim().length > 2) {
      return sanitizeFilename(og.content);
    }
    return sanitizeFilename(document.title);
  }

  function getSiteName() {
    if (/(^|\.)studocu\.[a-z.]{2,}$/i.test(location.hostname)) return 'Studocu';
    if (/(^|\.)scribd\.com$/i.test(location.hostname)) return 'Scribd';
    return null;
  }

  function isSupportedDocumentUrl(site) {
    if (site === 'Studocu') return /\/document\//i.test(location.pathname);
    if (site === 'Scribd') return /\/(document|doc|presentation|embeds)\//i.test(location.pathname);
    return false;
  }

  function isVisible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    var style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) {
      return false;
    }
    var rect = el.getBoundingClientRect();
    return rect.width > 10 && rect.height > 10;
  }

  function hasBlurRestriction(el) {
    if (!el) return false;
    try {
      if (el.classList && el.classList.contains('blurred_page')) return true;
      var s = getComputedStyle(el);
      var blurRe = /blur\s*\(\s*(?!0(?:px|rem|em|%)?\s*\))/i;
      if (s.filter && blurRe.test(s.filter)) return true;
      var inner = el.querySelector('.pc, .image_layer, .text_layer, img, canvas, .bi, .t');
      if (inner) {
        var is = getComputedStyle(inner);
        if (is.filter && blurRe.test(is.filter)) return true;
      }
      if (el.querySelector('[data-test-selector*="paywall"], [data-test-selector*="premium-banner"], .blurred_page, [class*="blur_promo"], [class*="paywall"]')) {
        return true;
      }
    } catch (_) {}
    return false;
  }

  function getPageOrder(el, fallbackIndex) {
    var idx = el.getAttribute('data-page-index');
    if (idx !== null && idx !== '') {
      var n = parseInt(idx, 10);
      if (!isNaN(n)) return n;
    }
    var no = el.getAttribute('data-page-no');
    if (no !== null && no !== '') {
      var h = parseInt(no, 16);
      if (!isNaN(h)) return h;
    }
    var id = el.id || '';
    var m = id.match(/^(?:outer_page_|page)(\d+)$/i);
    if (m) return parseInt(m[1], 10);
    return fallbackIndex;
  }

  function getPageElements() {
    // Scribd viewer pages (.outer_page)
    var scribdPages = Array.prototype.slice.call(document.querySelectorAll('.outer_page'));
    if (scribdPages.length) return scribdPages;

    // Studocu viewer pages
    var container =
      document.getElementById('page-container') ||
      document.querySelector('[id^="page-container"], .document-wrapper, #document-wrapper, main');
    if (!container) return [];
    var raw = Array.prototype.slice.call(
      container.querySelectorAll('[data-page-index], .pf[data-page-no], .pf')
    );
    return raw.filter(function (el) {
      return !raw.some(function (other) {
        return other !== el && other.contains(el);
      });
    });
  }

  function isPageRendered(pageEl) {
    if (!pageEl) return false;
    var hasImg = !!pageEl.querySelector('img[src]');
    var hasCanvas = !!pageEl.querySelector('canvas');
    var hasTextNode = !!pageEl.querySelector('.t, .text_layer span');
    if (hasImg || hasCanvas || hasTextNode) return true;
    var txt = (pageEl.innerText || pageEl.textContent || '').trim();
    return txt.length > 5;
  }

  // Locate direct, legitimate PDF URLs already exposed in the DOM (Method A)
  function findDirectPdfResource() {
    var embeds = document.querySelectorAll('embed[type="application/pdf"], object[type="application/pdf"], iframe[src*=".pdf"]');
    for (var i = 0; i < embeds.length; i++) {
      var src = embeds[i].src || embeds[i].data || '';
      if (src && /^(https?:|blob:)/i.test(src)) {
        return { url: src, source: 'embedded PDF' };
      }
    }
    var links = document.querySelectorAll('a[href]');
    for (var j = 0; j < links.length; j++) {
      var a = links[j];
      var href = a.href || '';
      if (!/^(https?:|blob:)/i.test(href)) continue;
      var looksPdf = /\.pdf(\?|#|$)/i.test(href) ||
        (a.hasAttribute('download') && /\.pdf$/i.test(a.getAttribute('download') || ''));
      if (looksPdf && isVisible(a)) {
        return { url: href, source: 'direct PDF link' };
      }
    }
    return null;
  }

  // Locate native authorized download button (Studocu or Scribd)
  function findNativeDownloadButton() {
    var selectors = [
      '[data-test-selector="document-viewer-download-button-topbar"]',
      '[data-test-selector="document-viewer-download-button"]',
      'button[data-test-selector*="download"]',
      'a[data-test-selector*="download"]',
      '[data-e2e="download-button"]',
      '.download_btn',
      'button[aria-label*="Download" i]',
      'button[aria-label*="Tải" i]'
    ];
    for (var i = 0; i < selectors.length; i++) {
      var el = document.querySelector(selectors[i]);
      if (el && isVisible(el)) return el;
    }
    return null;
  }

  function isPdfBytes(buffer) {
    if (!buffer || buffer.byteLength < 8) return false;
    var u8 = new Uint8Array(buffer, 0, 5);
    return u8[0] === 0x25 && u8[1] === 0x50 && u8[2] === 0x44 && u8[3] === 0x46 && u8[4] === 0x2d;
  }

  function triggerBlobDownload(blob, filename) {
    var url = trackBlobUrl(URL.createObjectURL(blob));
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      if (a.parentNode) a.parentNode.removeChild(a);
      try {
        URL.revokeObjectURL(url);
      } catch (_) {}
      var idx = activeBlobUrls.indexOf(url);
      if (idx !== -1) activeBlobUrls.splice(idx, 1);
    }, 10000);
  }

  // Method A: Fetch and verify an authorized original PDF resource
  function downloadOriginalPdf(resource, filename, onProgress) {
    onProgress(20, 'Checking original PDF…');
    return fetch(resource.url, { credentials: 'include' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status + ' while fetching PDF.');
        var ct = (res.headers.get('content-type') || '').toLowerCase();
        if (ct.indexOf('text/html') !== -1) {
          throw new Error('Server returned an HTML page instead of a PDF.');
        }
        onProgress(60, 'Verifying PDF data…');
        return res.arrayBuffer();
      })
      .then(function (buf) {
        if (!isPdfBytes(buf)) {
          throw new Error('Resource is not a valid PDF file (missing %PDF- header).');
        }
        onProgress(95, 'Saving original PDF…');
        var blob = new Blob([buf], { type: 'application/pdf' });
        triggerBlobDownload(blob, filename + '.pdf');
        onProgress(100, 'Original PDF downloaded ✓');
      });
  }

  function sleep(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  function dataUrlToUint8Array(dataUrl) {
    var parts = dataUrl.split(',');
    if (parts.length < 2) return null;
    var bin = atob(parts[1]);
    var u8 = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) {
      u8[i] = bin.charCodeAt(i);
    }
    return u8;
  }

  // Load an <img> safely for canvas drawing without tainting the output canvas
  function loadDrawableImage(img) {
    return new Promise(function (resolve) {
      if (!img || !img.complete || !img.naturalWidth) {
        resolve({ source: null, corsBlocked: false });
        return;
      }
      try {
        var test = document.createElement('canvas');
        test.width = 1;
        test.height = 1;
        var tctx = test.getContext('2d');
        tctx.drawImage(img, 0, 0, 1, 1);
        test.toDataURL('image/png');
        resolve({ source: img, corsBlocked: false });
        return;
      } catch (_) {}

      if (/^https?:/i.test(img.src)) {
        fetch(img.src, { mode: 'cors', credentials: 'omit' })
          .then(function (r) {
            if (!r.ok) throw new Error('CORS fetch failed');
            return r.blob();
          })
          .then(function (blob) {
            return createImageBitmap(blob);
          })
          .then(function (bitmap) {
            resolve({ source: bitmap, corsBlocked: false, closable: true });
          })
          .catch(function () {
            resolve({ source: null, corsBlocked: true });
          });
      } else {
        resolve({ source: null, corsBlocked: true });
      }
    });
  }

  // Compute combined CSS transform Y-scale from an element up to the page container
  function getEffectiveScaleY(el, stopEl) {
    var sy = 1;
    var cur = el;
    while (cur && cur !== stopEl && cur !== document.body) {
      var tr = getComputedStyle(cur).transform;
      if (tr && tr !== 'none') {
        var m = tr.match(/matrix\(([^)]+)\)/);
        if (m) {
          var v = m[1].split(',');
          var c = parseFloat(v[2]) || 0;
          var d = parseFloat(v[3]) || 1;
          var mag = Math.sqrt(c * c + d * d);
          if (mag > 0.01) sy *= mag;
        }
      }
      cur = cur.parentElement;
    }
    return sy;
  }

  // Composite a live, visible Studocu page (background images/diagrams + HTML text layer) onto a crisp JPEG
  function captureVisiblePage(pageEl, footerName) {
    return new Promise(function (resolve) {
      var pageRect = pageEl.getBoundingClientRect();
      var pw = pageRect.width || pageEl.offsetWidth || 0;
      var ph = pageRect.height || pageEl.offsetHeight || 0;
      if (pw < 20 || ph < 20) {
        resolve({ bytes: null, corsBlocked: false });
        return;
      }

      var origW = parseFloat(pageEl.getAttribute('data-orig-width')) || pageEl.offsetWidth || pw;
      var origH = parseFloat(pageEl.getAttribute('data-orig-height')) || pageEl.offsetHeight || ph;
      if (origW < 20 || origH < 20) {
        origW = pw;
        origH = ph;
      }

      var imgs = Array.prototype.slice.call(pageEl.querySelectorAll('img[src]'));
      var canvases = Array.prototype.slice.call(pageEl.querySelectorAll('canvas'));

      var nativeScale = 1;
      for (var n = 0; n < imgs.length; n++) {
        var im = imgs[n];
        if (im.complete && im.naturalWidth > 0 && im.naturalHeight > 0) {
          var imRect = im.getBoundingClientRect();
          if (imRect.width > pw * 0.5 || imRect.height > ph * 0.5) {
            nativeScale = Math.max(nativeScale, im.naturalWidth / imRect.width, im.naturalHeight / imRect.height);
          }
        }
      }

      var maxDim = 4096;
      var minOrigScale = Math.max(origW / pw, origH / ph);
      var scale = Math.min(Math.max(3.5, nativeScale, minOrigScale * 2), maxDim / Math.max(pw, ph));
      var cw = Math.max(1, Math.round(pw * scale));
      var ch = Math.max(1, Math.round(ph * scale));

      var ptWidth = Math.max(72, Math.min(14400, origW * 0.75));
      var ptHeight = Math.max(72, Math.min(14400, (ch / cw) * ptWidth));

      var outCanvas = document.createElement('canvas');
      outCanvas.width = cw;
      outCanvas.height = ch;
      var ctx = outCanvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, cw, ch);

      var corsBlocked = false;
      var drewAnything = false;

      Promise.all(imgs.map(function (img) {
        return loadDrawableImage(img).then(function (res) {
          return { img: img, res: res };
        });
      })).then(function (loadedImgs) {
        // 1. Draw all accessible images (e.g. Studocu img.bi, Scribd img.absimg with CSS clip support)
        for (var i = 0; i < loadedImgs.length; i++) {
          var item = loadedImgs[i];
          if (item.res.corsBlocked) {
            corsBlocked = true;
            continue;
          }
          if (!item.res.source) continue;
          var ir = item.img.getBoundingClientRect();
          if (ir.width > 0 && ir.height > 0) {
            var dx = (ir.left - pageRect.left) * scale;
            var dy = (ir.top - pageRect.top) * scale;
            var dw = ir.width * scale;
            var dh = ir.height * scale;
            try {
              var imgStyle = getComputedStyle(item.img);
              var clipStr = imgStyle.clip || '';
              var clipMatch = clipStr.match(/rect\(\s*([^,]+),\s*([^,]+),\s*([^,]+),\s*([^)]+)\)/i);
              ctx.save();
              if (clipMatch) {
                var imgScaleX = item.img.offsetWidth ? (ir.width / item.img.offsetWidth) : 1;
                var imgScaleY = item.img.offsetHeight ? (ir.height / item.img.offsetHeight) : 1;
                var ct = (parseFloat(clipMatch[1]) || 0) * imgScaleY * scale;
                var cr2 = (parseFloat(clipMatch[2]) || item.img.offsetWidth) * imgScaleX * scale;
                var cb = (parseFloat(clipMatch[3]) || item.img.offsetHeight) * imgScaleY * scale;
                var cl = (parseFloat(clipMatch[4]) || 0) * imgScaleX * scale;
                ctx.beginPath();
                ctx.rect(dx + cl, dy + ct, Math.max(0, cr2 - cl), Math.max(0, cb - ct));
                ctx.clip();
              }
              ctx.drawImage(item.res.source, dx, dy, dw, dh);
              ctx.restore();
              drewAnything = true;
            } catch (_) {
              try { ctx.restore(); } catch (_2) {}
              corsBlocked = true;
            }
          }
          if (item.res.closable && item.res.source.close) {
            item.res.source.close();
          }
        }

        // 2. Draw any accessible <canvas> layers
        for (var c = 0; c < canvases.length; c++) {
          var cv = canvases[c];
          if (cv.width <= 0 || cv.height <= 0) continue;
          var cr = cv.getBoundingClientRect();
          if (cr.width <= 0 || cr.height <= 0) continue;
          try {
            ctx.drawImage(
              cv,
              (cr.left - pageRect.left) * scale,
              (cr.top - pageRect.top) * scale,
              cr.width * scale,
              cr.height * scale
            );
            drewAnything = true;
          } catch (_) {
            corsBlocked = true;
          }
        }

        // 3. Draw every visible text node (.t layer) at its exact on-screen coordinates
        var walker = document.createTreeWalker(pageEl, NodeFilter.SHOW_TEXT, null, false);
        var node;
        var range = document.createRange();
        ctx.textBaseline = 'middle';

        while ((node = walker.nextNode())) {
          var rawVal = node.nodeValue;
          if (!rawVal || !rawVal.trim()) continue;
          var parent = node.parentElement;
          if (!parent) continue;
          var cs = getComputedStyle(parent);
          if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) continue;
          if (cs.color === 'transparent' || cs.color === 'rgba(0, 0, 0, 0)') continue;

          try {
            range.selectNodeContents(node);
            var tr = range.getBoundingClientRect();
            if (tr.width <= 0 || tr.height <= 0) continue;

            var tx = (tr.left - pageRect.left) * scale;
            var ty = (tr.top - pageRect.top) * scale;
            var tw = tr.width * scale;
            var th = tr.height * scale;

            if (tx + tw < -5 || ty + th < -5 || tx > cw + 5 || ty > ch + 5) continue;

            var rawFontPx = parseFloat(cs.fontSize);
            var effFontPx = (!isNaN(rawFontPx) && rawFontPx > 0)
              ? rawFontPx * getEffectiveScaleY(parent, pageEl)
              : (tr.height * 0.86);
            var fontSize = Math.max(6, effFontPx * scale);
            var fStyle = cs.fontStyle && cs.fontStyle !== 'normal' ? cs.fontStyle + ' ' : '';
            var fWeight = cs.fontWeight && cs.fontWeight !== '400' && cs.fontWeight !== 'normal' ? cs.fontWeight + ' ' : '';
            var fFamily = cs.fontFamily || 'sans-serif';
            var textStr = rawVal.replace(/[\r\n\t]+/g, ' ');

            ctx.font = fStyle + fWeight + fontSize.toFixed(1) + 'px ' + fFamily;
            ctx.fillStyle = cs.color || '#111111';
            var measured = ctx.measureText(textStr).width;
            var scaleX = 1;
            if (measured > 0 && tw > 0) {
              var ratio = tw / measured;
              if (textStr.trim().length >= 2) {
                scaleX = Math.max(0.75, Math.min(1.25, ratio));
              } else if (ratio < 1) {
                scaleX = Math.max(0.75, ratio);
              }
            }
            ctx.save();
            ctx.translate(tx, ty + th * 0.52);
            if (scaleX !== 1) ctx.scale(scaleX, 1);
            ctx.fillText(textStr, 0, 0);
            ctx.restore();
            drewAnything = true;
          } catch (_) {}
        }

        if (!drewAnything) {
          resolve({ bytes: null, corsBlocked: corsBlocked });
          return;
        }

        // 4. Optional subtle top-left name header on the first page only
        if (footerName) {
          var fSize = Math.max(16, Math.round(cw * 0.013));
          var padX = Math.round(cw * 0.045);
          var padY = Math.round(ch * 0.018);
          ctx.font = '500 ' + fSize + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
          ctx.fillStyle = '#64748b';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.fillText(footerName, padX, padY, Math.round(cw * 0.7));
        }

        try {
          var url = outCanvas.toDataURL('image/jpeg', 0.95);
          outCanvas.width = 0;
          outCanvas.height = 0;
          var bytes = dataUrlToUint8Array(url);
          if (bytes && bytes.length > 100) {
            resolve({ bytes: bytes, width: cw, height: ch, ptWidth: ptWidth, ptHeight: ptHeight, corsBlocked: corsBlocked });
            return;
          }
        } catch (_) {
          outCanvas.width = 0;
          outCanvas.height = 0;
          corsBlocked = true;
        }

        resolve({ bytes: null, corsBlocked: corsBlocked });
      });
    });
  }

  // Pure-JS PDF 1.4 binary builder (embeds full-page composited JPEGs with exact xref offsets)
  function buildPdfFromImages(pages, title) {
    var chunks = [];
    var byteOffset = 0;
    var objects = [];

    function latin1Bytes(str) {
      var out = new Uint8Array(str.length);
      for (var i = 0; i < str.length; i++) {
        out[i] = str.charCodeAt(i) & 0xff;
      }
      return out;
    }

    function pushBytes(u8) {
      chunks.push(u8);
      byteOffset += u8.length;
    }

    function pushStr(str) {
      pushBytes(latin1Bytes(str));
    }

    function pdfEscape(str) {
      return String(str || '')
        .replace(/[^\x20-\x7E]/g, ' ')
        .replace(/\\/g, '\\\\')
        .replace(/\(/g, '\\(')
        .replace(/\)/g, '\\)');
    }

    // Object IDs: 1=Catalog, 2=Pages, 3=Info
    var nextId = 4;
    var pageEntries = [];
    var extraObjects = [];

    for (var i = 0; i < pages.length; i++) {
      var pg = pages[i];
      if (!pg || !pg.bytes || !pg.width || !pg.height) continue;

      var pw = (pg.ptWidth && pg.ptWidth >= 72) ? pg.ptWidth : Math.max(72, Math.min(14400, pg.width * 0.75));
      var ph = (pg.ptHeight && pg.ptHeight >= 72) ? pg.ptHeight : Math.max(72, Math.min(14400, (pg.height / pg.width) * pw));
      var imgId = nextId++;
      var contentId = nextId++;
      var pageId = nextId++;

      extraObjects.push({
        id: imgId,
        header: '<< /Type /XObject /Subtype /Image /Width ' + pg.width +
          ' /Height ' + pg.height +
          ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' +
          pg.bytes.length + ' >>\nstream\n',
        binary: pg.bytes,
        footer: '\nendstream'
      });

      var drawStream = 'q ' + pw.toFixed(2) + ' 0 0 ' + ph.toFixed(2) + ' 0 0 cm /Im1 Do Q\n';
      var drawBytes = latin1Bytes(drawStream);
      extraObjects.push({
        id: contentId,
        header: '<< /Length ' + drawBytes.length + ' >>\nstream\n',
        binary: drawBytes,
        footer: '\nendstream'
      });

      extraObjects.push({
        id: pageId,
        body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + pw.toFixed(2) + ' ' + ph.toFixed(2) +
          '] /Resources << /XObject << /Im1 ' + imgId + ' 0 R >> >> /Contents ' + contentId + ' 0 R >>'
      });
      pageEntries.push(pageId);
    }

    if (!pageEntries.length) return null;

    pushStr('%PDF-1.4\n');
    pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

    function writeObj(id, writer) {
      objects[id] = byteOffset;
      pushStr(id + ' 0 obj\n');
      writer();
      pushStr('\nendobj\n');
    }

    writeObj(1, function () {
      pushStr('<< /Type /Catalog /Pages 2 0 R >>');
    });

    writeObj(2, function () {
      var kids = pageEntries.map(function (id) { return id + ' 0 R'; }).join(' ');
      pushStr('<< /Type /Pages /Kids [' + kids + '] /Count ' + pageEntries.length + ' >>');
    });

    writeObj(3, function () {
      pushStr('<< /Title (' + pdfEscape(title) + ') /Creator (Studocu Quick Downloader) /Producer (Generated PDF - Accessible Content) >>');
    });

    for (var k = 0; k < extraObjects.length; k++) {
      (function (obj) {
        writeObj(obj.id, function () {
          if (obj.binary) {
            pushStr(obj.header);
            pushBytes(obj.binary);
            pushStr(obj.footer);
          } else {
            pushStr(obj.body);
          }
        });
      })(extraObjects[k]);
    }

    var xrefOffset = byteOffset;
    var totalObjs = nextId;
    pushStr('xref\n0 ' + totalObjs + '\n');
    pushStr('0000000000 65535 f \n');
    for (var oid = 1; oid < totalObjs; oid++) {
      var off = String(objects[oid] || 0);
      while (off.length < 10) off = '0' + off;
      pushStr(off + ' 00000 n \n');
    }

    pushStr('trailer\n<< /Size ' + totalObjs + ' /Root 1 0 R /Info 3 0 R >>\n');
    pushStr('startxref\n' + xrefOffset + '\n%%EOF\n');

    return new Blob(chunks, { type: 'application/pdf' });
  }

  // Method B: Auto-scroll every accessible page into view, composite image + text, and directly download PDF
  function scanAndDownloadFullPdf(filename, footerName, onProgress) {
    var initialPages = getPageElements();
    if (!initialPages.length) {
      return Promise.reject(new Error('No document pages found on this page.'));
    }

    var savedScrollX = window.scrollX;
    var savedScrollY = window.scrollY;
    var capturedMap = {};
    var restrictedMap = {};
    var corsBlockedCount = 0;
    var total = initialPages.length;
    var idx = 0;

    function processNext() {
      if (cancelRequested) {
        window.scrollTo(savedScrollX, savedScrollY);
        return Promise.reject(new Error('Cancelled.'));
      }

      var pagesNow = getPageElements();
      total = Math.max(total, pagesNow.length);

      if (idx >= pagesNow.length) {
        window.scrollTo(savedScrollX, savedScrollY);
        var keys = Object.keys(capturedMap)
          .map(function (k) { return parseInt(k, 10); })
          .sort(function (a, b) { return a - b; });
        var orderedPages = keys.map(function (k) { return capturedMap[k]; });

        if (!orderedPages.length) {
          return Promise.reject(new Error('No accessible pages could be captured.'));
        }

        onProgress(94, 'Building PDF (' + orderedPages.length + ' pages)…');
        var blob = buildPdfFromImages(orderedPages, filename);
        if (!blob || blob.size < 200) {
          return Promise.reject(new Error('Generated PDF was empty.'));
        }

        triggerBlobDownload(blob, filename + '.pdf');
        onProgress(100, 'Downloaded ' + orderedPages.length + ' pages ✓');
        return Promise.resolve({
          exportedPages: orderedPages.length,
          totalFound: total,
          restrictedCount: Object.keys(restrictedMap).length,
          corsBlockedCount: corsBlockedCount
        });
      }

      var pageEl = pagesNow[idx];
      var order = getPageOrder(pageEl, idx);
      idx++;

      var pct = Math.round((idx / total) * 90);
      onProgress(pct, 'Scanning page ' + idx + ' of ' + total + '…');

      if (capturedMap[order] || restrictedMap[order]) {
        return processNext();
      }

      if (hasBlurRestriction(pageEl)) {
        restrictedMap[order] = true;
        return processNext();
      }

      // Scroll page into view so Studocu renders its img.bi and .t text layer live
      try {
        pageEl.scrollIntoView({ behavior: 'instant', block: 'center' });
      } catch (_) {
        pageEl.scrollIntoView(true);
      }

      return sleep(240)
        .then(function () {
          if (!isPageRendered(pageEl) && !hasBlurRestriction(pageEl)) {
            return sleep(350);
          }
          return null;
        })
        .then(function () {
          if (hasBlurRestriction(pageEl)) {
            restrictedMap[order] = true;
            return null;
          }
          // Wait up to 800ms extra if page images are still loading
          var imgs = pageEl.querySelectorAll('img[src]');
          var pending = [];
          for (var i = 0; i < imgs.length; i++) {
            if (!imgs[i].complete) {
              pending.push(new Promise(function (r) {
                imgs[i].onload = r;
                imgs[i].onerror = r;
                setTimeout(r, 800);
              }));
            }
          }
          return pending.length ? Promise.all(pending).then(function () { return sleep(80); }) : null;
        })
        .then(function () {
          if (restrictedMap[order] || !isPageRendered(pageEl)) return null;
          var isFirstPage = Object.keys(capturedMap).length === 0;
          return captureVisiblePage(pageEl, isFirstPage ? footerName : '');
        })
        .then(function (res) {
          if (res) {
            if (res.corsBlocked) corsBlockedCount++;
            if (res.bytes) capturedMap[order] = res;
          }
          return processNext();
        });
    }

    return processNext();
  }

  // Build minimal floating popup UI
  function createUi() {
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent =
      '#' + ROOT_ID + '{position:fixed;top:16px;right:16px;z-index:2147483647;width:290px;' +
      'background:#ffffff;color:#111827;border:1px solid #e5e7eb;border-radius:12px;' +
      'box-shadow:0 12px 30px rgba(0,0,0,0.16);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;' +
      'font-size:13px;line-height:1.4;padding:14px;box-sizing:border-box;}' +
      '#' + ROOT_ID + ' *{box-sizing:border-box;font-family:inherit;}' +
      '.__sd_dl_head{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;}' +
      '.__sd_dl_title{font-weight:700;font-size:14px;color:#0f172a;margin:0;}' +
      '.__sd_dl_close{background:none;border:none;color:#6b7280;font-size:18px;line-height:1;cursor:pointer;padding:2px 6px;border-radius:6px;}' +
      '.__sd_dl_close:hover{background:#f3f4f6;color:#111827;}' +
      '.__sd_dl_status{font-size:12.5px;margin:0 0 10px;color:#374151;}' +
      '.__sd_dl_status.ok{color:#047857;font-weight:500;}' +
      '.__sd_dl_status.err{color:#b91c1c;}' +
      '.__sd_dl_bar{height:4px;background:#e5e7eb;border-radius:999px;overflow:hidden;margin-bottom:10px;display:none;}' +
      '.__sd_dl_bar_fill{height:100%;width:0%;background:#2563eb;transition:width 150ms ease;}' +
      '.__sd_dl_btn{width:100%;padding:9px 12px;border:none;border-radius:8px;background:#2563eb;color:#ffffff;' +
      'font-size:13px;font-weight:600;cursor:pointer;transition:background 120ms ease;}' +
      '.__sd_dl_btn:hover:not(:disabled){background:#1d4ed8;}' +
      '.__sd_dl_btn:disabled{background:#9ca3af;cursor:not-allowed;}' +
      '.__sd_dl_btn_sec{width:100%;margin-top:7px;padding:7px 10px;border:1px solid #d1d5db;border-radius:8px;' +
      'background:#f9fafb;color:#1f2937;font-size:12px;font-weight:500;cursor:pointer;display:none;}' +
      '.__sd_dl_btn_sec:hover{background:#f3f4f6;}' +
      '.__sd_dl_mode{margin-top:8px;font-size:11.5px;color:#6b7280;text-align:center;}' +
      '.__sd_dl_note{margin-top:8px;font-size:11.5px;color:#4b5563;background:#f8fafc;border:1px solid #e2e8f0;' +
      'border-radius:6px;padding:7px 8px;display:none;}';
    document.head.appendChild(style);

    var root = document.createElement('div');
    root.id = ROOT_ID;
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', 'Studocu Downloader');

    root.innerHTML =
      '<div class="__sd_dl_head">' +
      '  <h2 class="__sd_dl_title">Studocu Downloader</h2>' +
      '  <button type="button" class="__sd_dl_close" aria-label="Close">&times;</button>' +
      '</div>' +
      '<p class="__sd_dl_status"></p>' +
      '<div class="__sd_dl_bar"><div class="__sd_dl_bar_fill"></div></div>' +
      '<button type="button" class="__sd_dl_btn">Download Full PDF</button>' +
      '<button type="button" class="__sd_dl_btn_sec" data-role="secondary"></button>' +
      '<div class="__sd_dl_mode"></div>' +
      '<div class="__sd_dl_note"></div>';

    document.body.appendChild(root);

    var closeBtn = root.querySelector('.__sd_dl_close');
    var statusEl = root.querySelector('.__sd_dl_status');
    var barEl = root.querySelector('.__sd_dl_bar');
    var barFillEl = root.querySelector('.__sd_dl_bar_fill');
    var mainBtn = root.querySelector('.__sd_dl_btn');
    var secBtn = root.querySelector('[data-role="secondary"]');
    var modeEl = root.querySelector('.__sd_dl_mode');
    var noteEl = root.querySelector('.__sd_dl_note');

    function destroy() {
      cancelRequested = true;
      revokeAllBlobUrls();
      document.removeEventListener('keydown', onKeyDown);
      if (root.parentNode) root.parentNode.removeChild(root);
      if (style.parentNode) style.parentNode.removeChild(style);
    }

    function onKeyDown(e) {
      if (e.key === 'Escape') destroy();
    }

    closeBtn.addEventListener('click', destroy);
    document.addEventListener('keydown', onKeyDown);

    return {
      setStatus: function (text, kind) {
        statusEl.textContent = text;
        statusEl.className = '__sd_dl_status' + (kind ? ' ' + kind : '');
      },
      setProgress: function (pct, text) {
        barEl.style.display = 'block';
        barFillEl.style.width = Math.max(0, Math.min(100, pct)) + '%';
        if (text) statusEl.textContent = text;
      },
      hideProgress: function () {
        barEl.style.display = 'none';
        barFillEl.style.width = '0%';
      },
      setMode: function (text) {
        modeEl.textContent = text;
      },
      setNote: function (text) {
        if (text) {
          noteEl.textContent = text;
          noteEl.style.display = 'block';
        } else {
          noteEl.style.display = 'none';
        }
      },
      setSecondary: function (label, handler) {
        if (!label || !handler) {
          secBtn.style.display = 'none';
          secBtn.onclick = null;
          return;
        }
        secBtn.textContent = label;
        secBtn.style.display = 'block';
        secBtn.onclick = handler;
      },
      mainBtn: mainBtn
    };
  }

  // Initialize & detect document state
  var siteName = getSiteName();
  var ui = createUi();
  if (siteName) {
    var titleEl = document.querySelector('#' + ROOT_ID + ' .__sd_dl_title');
    if (titleEl) titleEl.textContent = siteName + ' Downloader';
  }
  var directPdf = findDirectPdfResource();
  var nativeBtn = siteName ? findNativeDownloadButton() : null;
  var initialPages = getPageElements();
  var hasDocument = (!!siteName && (isSupportedDocumentUrl(siteName) || initialPages.length > 0 || !!directPdf));

  if (!siteName || !hasDocument) {
    ui.setStatus('Unsupported page — open a Studocu or Scribd document first.', 'err');
    ui.mainBtn.disabled = true;
    ui.setMode('No supported document detected');
    return;
  }

  var docTitle = getDocumentTitle();

  if (directPdf) {
    ui.setStatus('Document detected ✓', 'ok');
    ui.mainBtn.textContent = 'Download Original PDF';
    ui.setMode('Original PDF (' + directPdf.source + ')');
  } else {
    ui.setStatus('Document detected ✓ (' + initialPages.length + ' ' + (initialPages.length === 1 ? 'page' : 'pages') + ' found)', 'ok');
    ui.mainBtn.textContent = 'Download Full PDF';
    ui.setMode('HD PDF (original page size: images + text)');
    if (nativeBtn) {
      ui.setSecondary('Use ' + siteName + ' Native Download (Original)', function () {
        nativeBtn.click();
        ui.setNote('Triggered ' + siteName + '\'s built-in download button for the original file.');
      });
    }
  }

  ui.mainBtn.addEventListener('click', function () {
    if (isBusy) return;
    isBusy = true;
    cancelRequested = false;
    ui.mainBtn.disabled = true;
    ui.setNote('');

    var onProgress = function (pct, msg) {
      ui.setProgress(pct, msg);
    };

    if (directPdf) {
      downloadOriginalPdf(directPdf, docTitle, onProgress)
        .then(function () {
          ui.setStatus('Original PDF downloaded ✓', 'ok');
        })
        .catch(function (err) {
          ui.hideProgress();
          ui.setStatus('Original PDF unavailable: ' + err.message, 'err');
          ui.setMode('Fallback: Generated PDF');
          ui.setSecondary('Scan & Download Full PDF', function () {
            runScanExport();
          });
        })
        .then(function () {
          isBusy = false;
          ui.mainBtn.disabled = false;
        });
      return;
    }

    runScanExport();
  });

  function runScanExport() {
    isBusy = true;
    cancelRequested = false;
    ui.mainBtn.disabled = true;

    scanAndDownloadFullPdf(docTitle, HEADER_NAME, function (pct, msg) {
      ui.setProgress(pct, msg);
    })
      .then(function (summary) {
        ui.setStatus('PDF downloaded ✓ (' + summary.exportedPages + ' of ' + summary.totalFound + ' pages)', 'ok');
        var notes = ['Generated PDF from full-page scan (images + text), saved directly to Downloads.'];
        if (summary.corsBlockedCount > 0) {
          notes.push(summary.corsBlockedCount + ' page(s) had cross-origin images blocked by the browser.');
        }
        if (summary.restrictedCount > 0) {
          notes.push(summary.restrictedCount + ' restricted/blurred page(s) were skipped.');
        }
        ui.setNote(notes.join(' '));
      })
      .catch(function (err) {
        ui.hideProgress();
        ui.setStatus(err.message || 'Export failed.', 'err');
      })
      .then(function () {
        isBusy = false;
        ui.mainBtn.disabled = false;
      });
  }
})();
