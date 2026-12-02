/*
 * Emscripten environment stubs shared by the interactive acceptance page and
 * the headless --dump-dom runner. The real js/script.js expects FS, Module and
 * a handful of helpers to exist; here they are backed by in-memory virtual
 * files and a recording ccall so the webview glue runs unchanged.
 *
 * Exposes window.WebviewTestEnv with the recorded calls and virtual files.
 */
(function () {
  "use strict";

  function makeHtml(title) {
    return (
      '<!doctype html><html><head><title>' + title + "</title></head>" +
      "<body><h1>" + title + "</h1></body></html>"
    );
  }

  // Slow pages are written into the frame but never closed by the stub; the
  // scenario explicitly finishes them with finishSlowPage(), which lets tests
  // drive webViewExecuteJS() while the frame is still in readyState "loading".
  function makeSlowHtml(title) {
    return (
      '<!--slow--><html><head><title>' + title +
      "</title></head><body><h1>" + title + "</h1>"
    );
  }

  const virtualFiles = new Map();
  virtualFiles.set("/page-a.html", makeHtml("Page A"));
  virtualFiles.set("/page-b.html", makeHtml("Page B"));
  virtualFiles.set("/slow-a.html", makeSlowHtml("Slow A"));
  virtualFiles.set("/slow-b.html", makeSlowHtml("Slow B"));
  const slowPaths = new Set(["/slow-a.html", "/slow-b.html"]);

  const encoder = new TextEncoder();
  const ccallLog = [];
  const focusEvents = [];
  const problems = [];

  window.addEventListener("error", (event) => {
    problems.push("window.error: " + event.message);
  });
  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason;
    problems.push(
      "unhandledrejection: " +
        (reason && reason.message ? reason.message : String(reason))
    );
  });

  window.FS = {
    open(path) {
      if (!virtualFiles.has(path)) {
        throw new Error("ENOENT: no such virtual file " + path);
      }
      return { position: 0, bytes: encoder.encode(virtualFiles.get(path)) };
    },
    llseek(stream, offset, whence) {
      stream.position = whence === 2 ? stream.bytes.length : offset;
    },
    read(stream, buf) {
      let n = 0;
      while (stream.position < stream.bytes.length && n < buf.length) {
        buf[n++] = stream.bytes[stream.position++];
      }
      return n;
    },
    close() {},
    write() {},
  };

  window._malloc = () => 0;
  window.lengthBytesUTF8 = () => 0;
  window.stringToUTF8 = () => {};
  window.matchMedia = () => ({ matches: false });

  // Install the recording ccall after js/script.js has declared Module.
  window.WebviewTestEnv = {
    installCcall() {
      window.Module.ccall = (name, ret, types, args) => {
        const entry = { name, args: args || [] };
        ccallLog.push(entry);
        if (name === "set_game_focus") focusEvents.push(args && args[0]);
      };

      // For a slow page the stub swallows document.close() until the scenario
      // calls finishSlowPage(), keeping readyState "loading" so the pre-load
      // script queueing path can be exercised deterministically in a real
      // browser (a normal document.write frame reaches "complete" at once).
      // An iframe only has a contentWindow after it is attached, so the
      // document wrappers are installed when the glue appends it to its
      // container.
      function installSlowClose(el) {
        const win = el.contentWindow;
        if (!win || !win.document) return;
        const doc = win.document;
        if (doc.__slowWrapped) return;
        doc.__slowWrapped = true;
        const origWrite = doc.write.bind(doc);
        const origClose = doc.close.bind(doc);
        doc.write = function (markup) {
          if (String(markup).indexOf("<!--slow-->") !== -1) {
            doc.__slowClose = true;
          }
          return origWrite(markup);
        };
        doc.close = function () {
          if (doc.__slowClose) return; // hold the frame open
          return origClose();
        };
        doc.__releaseSlow = function () {
          doc.__slowClose = false;
          doc.write("</body></html>");
          origClose();
        };
      }

      const container = document.getElementById("webview_content");
      const origAppend = container.appendChild.bind(container);
      container.appendChild = function (child) {
        const result = origAppend(child);
        if (child && child.tagName === "IFRAME") installSlowClose(child);
        return result;
      };
    },
    // Finishes a slow frame held open by the stub.
    finishSlowPage(session) {
      const doc = session.iframe.contentWindow.document;
      if (typeof doc.__releaseSlow === "function") doc.__releaseSlow();
    },
    isSlowPath(path) {
      return slowPaths.has(path);
    },
    ccallLog,
    focusEvents,
    problems,
    virtualFiles,
  };
})();
