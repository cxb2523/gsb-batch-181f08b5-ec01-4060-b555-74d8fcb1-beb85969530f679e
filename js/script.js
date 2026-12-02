var pokiDebug = false;
var postRunDone = false;
var theDomLoaded = false;
var pokiInited = false;
var gameReadyToStart = false;
var requestedCanvas = false;
var adblocker = false;
var gameStarted = false;
var updatedScreenSize = false;
var startupTimeStr = "";
var loadProgressFrac = 0;
var fakeProgressPercentStart = 80 + Math.random() * 15;
window.addEventListener("DOMContentLoaded", domContentLoaded);
window.addEventListener("load", function () {
  console.log("Load event received");
  if (inIframe()) {
    document.addEventListener("click", (ev) => {
      let canvas = document.getElementById("canvas");
      if (canvas) {
        canvas.focus();
      }
    });
  }
});

function inIframe() {
  try {
    return window.self !== window.top;
  } catch (e) {
    return true;
  }
}

function updateLoadProgress() {
  let progressElement = document.getElementById("progress");
  if (progressElement) {
    progressElement.value = Math.round(
      loadProgressFrac * fakeProgressPercentStart
    );
    progressElement.max = 100;
  }
  if (loadProgressFrac >= 1) {
    console.log("Loading done");
    tryStartGame();
  }
}

function domContentLoaded() {
  initPokiSdk();
  console.log("DOM content loaded event received");
  let canvas = document.getElementById("canvas");
  canvas.addEventListener("contextmenu", stopContextMenu);
  if (!postRunDone) {
    resizeCanvas(false);
  }
  window.addEventListener("blur", (ev) => setGameFocus(false));
  window.addEventListener("focus", (ev) => setGameFocus(true));
  canvas.onpointerdown = beginPointerDrag;
  canvas.onpointerup = endPointerDrag;
  theDomLoaded = true;
}

function beginPointerDrag(e) {
  let canvas = document.getElementById("canvas");
  canvas.setPointerCapture(e.pointerId);
}

function endPointerDrag(e) {
  let canvas = document.getElementById("canvas");
  canvas.releasePointerCapture(e.pointerId);
}

function setGameFocus(f) {
  if (postRunDone) {
    Module.ccall("set_game_focus", "v", ["number"], [f]);
  }
}

function canBeGameGuid(str) {
  return str && str.match("([A-F]|[0-9]){16}");
}

function getMeta(metaName) {
  const metas = document.getElementsByTagName("meta");
  for (let i = 0; i < metas.length; i++) {
    if (metas[i].getAttribute("name") === metaName) {
      return metas[i].getAttribute("content");
    }
  }
  return "";
}

function getCSSRgb(color) {
  return `rgb(${Math.round(color[0])}, ${Math.round(color[1])}, ${Math.round(
    color[2]
  )})`;
}
let lastGradientStyleStr = "";
let lastDeepLinkLoadFraction = 0;

function getGradientStr(frac) {
  let fromColor = [frac * 0x70, frac * 0xe1, frac * 0xfd];
  let toColor = [frac * 0x00, frac * 0xa2, frac * 0xff];
  let str = `linear-gradient(135deg, ${getCSSRgb(fromColor)}, ${getCSSRgb(
    toColor
  )})`;
  return str;
}

function hideOverlayGradient() {
  var gradient = document.getElementById("gradient");
  gradient.style.display = "none";
}
var showedStartGameError = false;

function setPokiInited() {
  pokiInited = true;
}

function initPokiSdk() {
  setPokiInited();
}

function hideOverlay() {
  var playContent = document.getElementById("play_content");
  playContent.style.display = "none";
  hideOverlayGradient();
}

function startGame() {
  try {
    console.log("Registering event listeners");
    window.addEventListener("beforeunload", function (event) {
      Module.ccall("app_terminate_if_necessary", "v");
    });
    window.addEventListener("unload", function (event) {
      Module.ccall("app_terminate_if_necessary", "v");
    });
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible") {
        Module.ccall("app_resume", "v");
      } else {
        Module.ccall("app_pause", "v");
      }
    });
    console.log("Confirming accept in app");
    try {
      Module.ccall("user_accepted_and_clicked", "v");
      Module.ccall(
        "set_is_mobile",
        "v",
        ["number"],
        [matchMedia("(pointer:coarse)").matches]
      );
    } catch (err4) {}
    gameStarted = true;
    if (!updatedScreenSize) {
      resizeCanvas(true);
    }
  } catch (err) {
    if (!showedStartGameError) {
      let foundModuleAsm = false;
      let additionalInfo = "";
      try {
        if (Module["asm"]) {
          foundModuleAsm = true;
        }
      } catch (err2) {}
      if (!foundModuleAsm) {
        additionalInfo += "Could not find Module.asm";
      }
      console.log(
        `Error when starting game. Try to reload the page. Error message: ${err}. ${additionalInfo}`
      );
      showedStartGameError = true;
    }
  }
}
var pokiStopped = true;

function pokiEnsureStop() {
  if (!pokiStopped) {
    pokiStopped = true;
  }
}

function pokiEnsureStart() {
  if (pokiStopped) {
    pokiStopped = false;
  }
}
var startGameAttempts = 0;
var tryStartGameTimeout = null;

function tryStartGame() {
  console.log("tryStartGame()", gameReadyToStart);
  if (gameReadyToStart) {
    return;
  }
  if (!postRunDone || !theDomLoaded || !pokiInited) {
    startGameAttempts++;
    if (startGameAttempts == 20) {
      return;
    }
    if (tryStartGameTimeout != null) {
      clearTimeout(tryStartGameTimeout);
    }
    tryStartGameTimeout = setTimeout(tryStartGame, startGameAttempts * 100);
    console.log("Not ready to start game yet...");
    return;
  }
  gameReadyToStart = true;
  console.log("Starting game");
  startGame();
}

function simpleLogC(str) {
  if (postRunDone) {
    Module.ccall("log_simple", "v", ["string"], [str]);
  } else {
    console.log(str);
  }
}

function appErrorC(code, str) {
  if (postRunDone) {
    Module.ccall("app_error", "v", ["number", "string"], [code, str]);
  } else {
    console.error(str, code);
  }
}

function simpleAppErrorC(str) {
  appErrorC(1, str);
}

function parseUrlArgument(name) {
  let result = "";
  let str = window.location.search;
  if (str.length > 0 && str[0] == "?") {
    var arr = str.substr(1).split("&");
    for (let i = 0; i < arr.length; i++) {
      if (arr[i].startsWith(name + "=")) {
        result = arr[i].substr(name.length + 1);
        break;
      }
    }
  }
  return result;
}

function parseUrlArgumentInt(name) {
  let str = parseUrlArgument(name);
  let parsed = parseInt(str);
  if (isNaN(parsed)) {
    return 0;
  } else {
    return parsed;
  }
}

function resizeCanvas(informC) {
  let iw = window.innerWidth;
  let ih = window.innerHeight;
  let canvas = document.getElementById("canvas");
  let border = document.getElementById("canvas_border");
  canvas.width = iw * window.devicePixelRatio;
  canvas.height = ih * window.devicePixelRatio;
  border.style.marginTop = "0px";
  let gradient = document.getElementById("gradient");
  let webViewContent = document.getElementById("webview_content");
  [gradient, webViewContent].forEach((e) => {
    if (e) {
      e.style.left = "0px";
    }
  });
  [canvas, gradient, webViewContent].forEach((e) => {
    if (e) {
      e.style.width = iw + "px";
      e.style.height = ih + "px";
      e.style.borderRadius = "0px";
    }
  });
  if (informC && gameStarted && requestedCanvas) {
    Module.ccall(
      "update_screen_size",
      "v",
      ["number", "number", "number"],
      [canvas.width, canvas.height, window.devicePixelRatio]
    );
    updatedScreenSize = true;
  }
}

function stopContextMenu(event) {
  event.preventDefault();
  return false;
}
var Module = {
  locateFile: function (path, prefix) {
    if (prefix == "") {
      return "" + path;
    }
    return prefix + path;
  },
  preRun: [
    function () {
      console.log("preRun() called");
    },
  ],
  postRun: [
    function () {
      console.log("postRun() called");
      document.onfullscreenchange = function () {
        setTimeout(function () {
          resizeCanvas(true);
          if (document.fullscreenElement && gameStarted && requestedCanvas) {
            let canvas = document.getElementById("canvas");
            Module.ccall(
              "update_screen_size",
              "v",
              ["number", "number", "number"],
              [canvas.width, canvas.height, 1]
            );
          }
        }, 500);
      };
      window.addEventListener("resize", (event) => resizeCanvas(true), false);
      if (theDomLoaded) {
        resizeCanvas(true);
      }
      console.log("Registering keydown listener");
      window.addEventListener("keydown", (e) => {
        ccall("keydown_browser", "v", ["string"], [e.key]);
      });
      postRunDone = true;
    },
  ],
  print: (function () {
    return function (text) {
      if (arguments.length > 1)
        text = Array.prototype.slice.call(arguments).join(" ");
      console.log(text);
    };
  })(),
  printErr: function (text) {
    if (arguments.length > 1)
      text = Array.prototype.slice.call(arguments).join(" ");
    console.error(text);
  },
  canvas: (function () {
    var canvas = document.getElementById("canvas");
    canvas.addEventListener(
      "webglcontextlost",
      function (e) {
        alert("WebGL context lost. You will need to reload the page.");
        e.preventDefault();
      },
      false
    );
    requestedCanvas = true;
    return canvas;
  })(),
  setStatus: function (text) {
    if (!Module.setStatus.last)
      Module.setStatus.last = {
        time: Date.now(),
        text: "",
      };
    if (text === Module.setStatus.last.text) return;
    var m = text.match(/([^(]+)\((\d+(\.\d+)?)\/(\d+)\)/);
    var now = Date.now();
    if (m && now - Module.setStatus.last.time < 30) return;
    Module.setStatus.last.time = now;
    Module.setStatus.last.text = text;
    if (m) {
      text = m[1];
      loadProgressFrac = parseInt(m[2]) / parseInt(m[4]);
    } else {
      loadProgressFrac = 1;
    }
    updateLoadProgress();
  },
  totalDependencies: 0,
  monitorRunDependencies: function (left) {
    this.totalDependencies = Math.max(this.totalDependencies, left);
  },
};
var notifications = [];

// ---------------------------------------------------------------------------
// Webview session management
//
// Every webViewOpen() creates an independent session with a unique id. A
// session owns its iframe, its DOMContentLoaded listener and the queue of
// scripts that were requested before the page finished loading. Closing a
// page - or replacing it with another one - tears the whole session down,
// so queued scripts can never be delivered into a later page and a removed
// iframe can no longer talk to the game.
// ---------------------------------------------------------------------------
var webViewSession = null;
var webViewSessionSeq = 0;
var webViewMessageHandler = null;

async function isUrlFound(url) {
  try {
    const response = await fetch(url, {
      method: "HEAD",
      cache: "no-cache",
    });
    return response.status === 200;
  } catch (error) {
    return false;
  }
}

function checkHintFileExist(src, li) {
  isUrlFound(src).then((found) => {
    if (found) {
      Module.ccall("hint_file_exists", "v", ["number"], [li]);
    }
  });
}

// Registers a single, stable message listener for the lifetime of the page.
// It only forwards messages that originate from the iframe of the session
// currently open, so messages from replaced/closed frames are dropped.
function ensureWebViewMessageListener() {
  if (webViewMessageHandler !== null) {
    return;
  }
  webViewMessageHandler = function (event) {
    var session = webViewSession;
    if (
      !session ||
      session.closed ||
      !session.iframe ||
      event.source !== session.iframe.contentWindow
    ) {
      return;
    }
    try {
      webViewPostMessage(event.data);
    } catch (err) {
      // Forwarding a message must never break the host page.
    }
  };
  window.addEventListener("message", webViewMessageHandler);
}

function postScriptToSession(session, jsString) {
  if (!session || session.closed || !session.iframe) {
    return;
  }
  var targetWindow = session.iframe.contentWindow;
  if (!targetWindow) {
    return;
  }
  targetWindow.postMessage("eval:" + jsString, "*");
}

function flushSessionScripts(session) {
  if (!session || session.closed) {
    return;
  }
  var queued = session.pendingScripts;
  for (var i = 0; i < queued.length; i++) {
    postScriptToSession(session, queued[i]);
  }
  session.pendingScripts.length = 0;
}

function createWebViewSession(html, content) {
  var iframe = document.createElement("iframe");
  iframe.classList.add("webview");
  iframe.allowtransparency = true;

  var session = {
    id: ++webViewSessionSeq,
    iframe: iframe,
    content: content,
    domLoaded: false,
    closed: false,
    pendingScripts: [],
    onDomContentLoaded: null,
    loadTimer: null,
  };

  function markLoaded() {
    // Events or timers from a frame that is no longer live must not flush
    // anything into the game or a replacement page.
    if (session.closed || webViewSession !== session || session.domLoaded) {
      return;
    }
    session.domLoaded = true;
    if (session.loadTimer !== null) {
      clearTimeout(session.loadTimer);
      session.loadTimer = null;
    }
    flushSessionScripts(session);
  }
  session.onDomContentLoaded = markLoaded;

  content.appendChild(iframe);
  var iframeWindow = iframe.contentWindow;
  iframeWindow.addEventListener(
    "DOMContentLoaded",
    session.onDomContentLoaded
  );
  iframeWindow.document.open();
  iframeWindow.document.write(html);
  iframeWindow.document.close();

  // Some browsers (notably recent Chrome for document.write-created
  // about:blank frames) never deliver DOMContentLoaded and jump straight to
  // readyState "complete". Poll readyState with a bounded fallback so the
  // session always reaches a loaded state and queued scripts cannot hang.
  var elapsedMs = 0;
  var pollIntervalMs = 50;
  var maxWaitMs = 3000;
  // Started via startLoadWatch() only once this session has been registered
  // as the live one; running it inline during construction would observe the
  // still-null global session and bail out immediately.
  function pollLoad() {
    if (session.closed || webViewSession !== session || session.domLoaded) {
      return;
    }
    var readyState = "";
    try {
      readyState = iframeWindow.document
        ? iframeWindow.document.readyState
        : "";
    } catch (err) {
      readyState = "";
    }
    elapsedMs += pollIntervalMs;
    if (
      readyState === "complete" ||
      readyState === "interactive" ||
      elapsedMs >= maxWaitMs
    ) {
      markLoaded();
    } else {
      session.loadTimer = setTimeout(pollLoad, pollIntervalMs);
    }
  }

  session.startLoadWatch = function () {
    pollLoad();
  };

  return session;
}

// Idempotent cleanup: safe to call several times for the same session and
// on half-initialised sessions left behind by a failed open.
function destroyWebViewSession(session) {
  if (!session || session.closed) {
    return;
  }
  session.closed = true;

  // Scripts queued for this page die with the session; they must never be
  // replayed against a different (newer) page.
  session.pendingScripts.length = 0;

  try {
    if (session.loadTimer !== null) {
      clearTimeout(session.loadTimer);
      session.loadTimer = null;
    }
  } catch (err) {}

  try {
    if (session.onDomContentLoaded && session.iframe) {
      var iframeWindow = session.iframe.contentWindow;
      if (iframeWindow) {
        iframeWindow.removeEventListener(
          "DOMContentLoaded",
          session.onDomContentLoaded
        );
      }
    }
  } catch (err) {
    // The inner window may already be gone; there is nothing else to detach.
  }

  try {
    if (session.iframe && session.iframe.parentNode) {
      session.iframe.parentNode.removeChild(session.iframe);
    }
  } catch (err) {}

  session.iframe = null;
  session.content = null;
  session.onDomContentLoaded = null;
}

function restoreGameFocus() {
  setTimeout(function () {
    try {
      Module.ccall("set_game_focus", "v", ["number"], [true]);
      var canvas = document.getElementById("canvas");
      if (canvas && typeof canvas.focus === "function") {
        canvas.focus();
      }
    } catch (err) {}
  }, 100);
}

function webViewPostMessage(message) {
  Module.ccall("app_webview_message", "v", ["string"], [message]);
}

function webViewError(type, message) {
  try {
    webViewPostMessage(
      "error|" + type + "|" + (message && message.message ? message.message : message)
    );
  } catch (err) {}
}

function webViewClose() {
  var content = null;
  try {
    content = document.getElementById("webview_content");
    var session = webViewSession;
    if (session) {
      destroyWebViewSession(session);
      if (webViewSession === session) {
        webViewSession = null;
      }
    }
  } catch (err) {
    try {
      webViewError("close", err);
    } catch (err2) {}
  } finally {
    try {
      if (content) {
        content.style.display = "none";
      }
    } catch (err2) {}
    restoreGameFocus();
  }
}

function webViewOpen(path) {
  var html;
  try {
    var arr = readLocalFile(path);
    html = new TextDecoder("utf-8").decode(arr);
  } catch (err) {
    // The page could not even be read: leave any currently open page and
    // session untouched rather than tearing down working state.
    webViewError("open", err);
    return;
  }

  var session = null;
  try {
    html = html.replace("common.js", "webapp/view_common.js");
    html = html.replace("common.css", "webapp/view_common.css");

    ensureWebViewMessageListener();

    var content = document.getElementById("webview_content");

    // Replace any session that is still open: its iframe, listener and
    // queued scripts are removed before the new page is created.
    if (webViewSession) {
      destroyWebViewSession(webViewSession);
      webViewSession = null;
    }

    content.style.display = "block";
    session = createWebViewSession(html, content);
    webViewSession = session;
    // Now that the session is the live one, begin watching for load. The
    // first check often resolves immediately (readyState already complete).
    session.startLoadWatch();
  } catch (err) {
    // Roll back anything created for this failed open so no hidden iframe
    // or dangling listener is left behind.
    try {
      if (webViewSession) {
        destroyWebViewSession(webViewSession);
        webViewSession = null;
      }
      var failedContent = document.getElementById("webview_content");
      if (failedContent) {
        failedContent.style.display = "none";
      }
    } catch (rollbackErr) {}
    webViewError("open", err);
  }
}

function webViewExecuteJS(jsString) {
  var session = webViewSession;
  if (!session || session.closed) {
    // No live page to receive the script. Dropping it is safer than
    // risking delivery into a replaced or removed frame.
    return;
  }
  try {
    if (!session.domLoaded) {
      // Bound to this session: it can only be flushed by this session's
      // own DOMContentLoaded, never by a later page.
      session.pendingScripts.push(jsString);
      return;
    }
    postScriptToSession(session, jsString);
  } catch (err) {
    webViewError("execute", err);
  }
}

function getHostname() {
  let hostname = window.location.hostname.split(":")[0];
  let lengthBytes = lengthBytesUTF8(hostname) + 1;
  let stringOnWasmHeap = _malloc(lengthBytes);
  stringToUTF8(hostname, stringOnWasmHeap, lengthBytes);
  return stringOnWasmHeap;
}

function parseUrlArgumentString(name) {
  let str = parseUrlArgument(name);
  let lengthBytes = lengthBytesUTF8(str) + 1;
  let stringOnWasmHeap = _malloc(lengthBytes);
  stringToUTF8(str, stringOnWasmHeap, lengthBytes);
  return stringOnWasmHeap;
}

function writeLocalFile(buffer, pathDevice) {
  let arr = new Uint8Array(buffer);
  let stream = FS.open(pathDevice, "w");
  FS.write(stream, arr, 0, arr.length, 0);
  FS.close(stream);
}

function readLocalFile(path) {
  let stream = FS.open(path, "r");
  FS.llseek(stream, 0, 2);
  let fileSize = stream.position;
  FS.llseek(stream, 0, 0);
  let buf = new Uint8Array(fileSize);
  FS.read(stream, buf, 0, fileSize, 0);
  FS.close(stream);
  return buf;
}

function resizeModal(modal, modalContent, maxWidth) {
  let iw = window.innerWidth;
  let ih = window.innerHeight;
  let top = Math.min(0.15 * ih, 100);
  let w = Math.min(iw, maxWidth);
  modal.style.display = "block";
  modalContent.style.width = w + "px";
  modal.style.paddingTop = top + "px";
  return w;
}

function fetchUrl(url, id, useToken) {}

function adInit() {
  setTimeout(() => Module.ccall("ad_on_inited", "v"), 100);
}

function firebasePause() {}

function firebaseResume() {}

function adInterstitialLoad() {
  setTimeout(
    () => Module.ccall("ad_interstitial_on_loaded", "v", ["number"], [1]),
    100
  );
}

function adInterstitialShow() {
  Module.ccall("ad_interstitial_on_showed", "v", ["number"], [1]);
}

function adRewardedLoad() {
  setTimeout(
    () => Module.ccall("ad_rewarded_on_loaded", "v", ["number"], [1]),
    100
  );
}

function adRewardedShow() {
  pokiEnsureStop();
  Module.ccall("ad_rewarded_on_reward", "v");
  Module.ccall("ad_rewarded_on_showed", "v", ["number"], [true]);
}

function firebaseDeinit() {}

function currentTimeSecondsRound() {
  return Math.round(Date.now() / 1000);
}
