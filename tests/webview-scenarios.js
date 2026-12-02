/*
 * Shared webview session scenarios.
 *
 * Used by:
 *   - tests/webview-acceptance.html  (interactive manual page)
 *   - tests/browser-runner.js        (headless Chrome --dump-dom run, which
 *                                     inlines js/script.js and this file)
 *
 * The host page must provide the Emscripten stubs (FS, Module.ccall, etc.)
 * and the real DOM elements #canvas and #webview_content before calling
 * WebviewScenarios.run().
 */
(function () {
  "use strict";

  function createHarness() {
    const ccallLog = [];
    const focusEvents = [];
    const problems = [];

    window.addEventListener("error", (event) => {
      problems.push("window.error: " + event.message);
    });
    window.addEventListener("unhandledrejection", (event) => {
      problems.push(
        "unhandledrejection: " +
          (event.reason && event.reason.message ? event.reason.message : event.reason)
      );
    });

    return { ccallLog, focusEvents, problems };
  }

  function nextFrame() {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }

  function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function iframeCount() {
    return document
      .getElementById("webview_content")
      .querySelectorAll("iframe").length;
  }

  // Record every "eval:" message delivered to a given window.
  function recordEval(targetWindow) {
    const received = [];
    targetWindow.addEventListener("message", (event) => {
      if (typeof event.data === "string" && event.data.indexOf("eval:") === 0) {
        received.push(event.data.slice("eval:".length));
      }
    });
    return received;
  }

  // Wait until a session reports its frame has loaded. The glue detects this
  // via DOMContentLoaded and a readyState poll with a fallback, so tests must
  // not assume the frame event itself will fire (it does not for
  // document.write-created about:blank frames in current Chrome).
  async function waitForLoaded(session, timeoutMs) {
    const deadline = Date.now() + (timeoutMs || 4000);
    while (!session.domLoaded && !session.closed && Date.now() < deadline) {
      await wait(20);
    }
    return session.domLoaded;
  }

  async function runScenarios(h, report) {
    const { check, line } = report;
    const ccallLog = h.ccallLog;
    const focusEvents = h.focusEvents;

    // --- 1: open then immediately close (before load completes) ----------
    line("[1] Open then immediately close (before load completes)");
    webViewOpen("/slow-a.html");
    const session = webViewSession;
    check("1.1 session created", !!session);
    const frame = session.iframe;
    check("1.2 iframe attached", iframeCount() === 1);
    const win = frame.contentWindow;
    const received1 = recordEval(win);

    // Slow page is still loading: these calls must queue on the session.
    check("1.2b frame still loading before finish",
      win.document.readyState !== "complete");
    webViewExecuteJS("late-script-1");
    webViewExecuteJS("late-script-2");
    check("1.3 scripts queued on session", session.pendingScripts.length === 2);

    webViewClose();
    check("1.4 session cleared", webViewSession === null);
    check("1.5 old iframe removed from DOM", iframeCount() === 0);
    check(
      "1.6 container hidden",
      document.getElementById("webview_content").style.display === "none"
    );

    // A late DOMContentLoaded from the dead frame must be a no-op.
    let threw = false;
    try {
      win.dispatchEvent(new Event("DOMContentLoaded"));
    } catch (e) {
      threw = true;
    }
    check("1.7 late DOMContentLoaded on closed frame does not throw", !threw);
    await wait(150); // let the 100ms focus-restore timer fire
    check("1.8 queued scripts never delivered to dead frame",
      received1.length === 0);
    check("1.9 focus callback fired with true",
      focusEvents.some((v) => v === true));

    let closeThrew = false;
    try {
      webViewClose();
      webViewClose();
    } catch (e) {
      closeThrew = true;
    }
    check("1.10 repeated close does not throw", !closeThrew);

    // --- 2: two different pages opened in quick succession ---------------
    line("[2] Open two different pages in quick succession");
    webViewOpen("/slow-a.html");
    const first = webViewSession;
    const firstWin = first.iframe.contentWindow;
    const firstReceived = recordEval(firstWin);
    webViewExecuteJS("a-only-script");
    check("2.1 first session queued a script", first.pendingScripts.length === 1);

    webViewOpen("/page-b.html"); // replaces A before A loaded
    const second = webViewSession;
    check("2.2 new session differs from old", !!second && second !== first);
    check("2.3 first session closed", first.closed === true);
    check("2.4 only one iframe in DOM", iframeCount() === 1);
    check("2.5 old frame is detached", first.iframe === null);

    firstWin.dispatchEvent(new Event("DOMContentLoaded"));
    await nextFrame();
    check("2.6 old session script never posted", firstReceived.length === 0);

    const secondWin = second.iframe.contentWindow;
    const secondReceived = recordEval(secondWin);
    const secondLoaded = await waitForLoaded(second);
    check("2.7 second session reaches loaded state", secondLoaded === true);
    webViewExecuteJS("b-only-script");
    await nextFrame();
    check(
      "2.8 new frame receives only its own script",
      JSON.stringify(secondReceived) === JSON.stringify(["b-only-script"])
    );
    webViewClose();

    // --- 3: multiple scripts before load, then close ---------------------
    line("[3] Inject multiple scripts before load, then close");
    webViewOpen("/slow-a.html");
    const s3 = webViewSession;
    const win3 = s3.iframe.contentWindow;
    const received3 = recordEval(win3);

    webViewExecuteJS("s1");
    webViewExecuteJS("s2");
    webViewExecuteJS("s3");
    check("3.1 three scripts queued", s3.pendingScripts.length === 3);

    // Finish the slow frame; the glue's load watch then detects completion.
    WebviewTestEnv.finishSlowPage(s3);
    const loaded3 = await waitForLoaded(s3);
    check("3.2 queue drained on load",
      loaded3 === true && s3.pendingScripts.length === 0);
    await nextFrame();
    check(
      "3.3 all scripts delivered in order to the owning frame",
      JSON.stringify(received3) === JSON.stringify(["s1", "s2", "s3"])
    );

    webViewExecuteJS("s4"); // post-load: immediate delivery
    await nextFrame();
    check(
      "3.4 post-load script delivered immediately",
      received3.length === 4 && received3[3] === "s4"
    );

    webViewClose();
    webViewExecuteJS("after-close");
    await nextFrame();
    check("3.5 script after close is dropped", received3.length === 4);

    // --- 4: open failure path --------------------------------------------
    line("[4] Open a missing file (failure path)");
    let openThrew = false;
    try {
      webViewOpen("/does-not-exist.html");
    } catch (e) {
      openThrew = true;
    }
    check("4.1 open failure does not throw", !openThrew);
    check("4.2 no session left behind", webViewSession === null);
    check("4.3 no iframe left in DOM", iframeCount() === 0);
    check(
      "4.4 error reported to game",
      ccallLog.some(
        (c) =>
          c.name === "app_webview_message" &&
          String(c.args[0]).indexOf("error|open|") === 0
      )
    );

    webViewOpen("/page-b.html");
    check("4.5 open works again after failure", !!webViewSession);
    webViewClose();

    // --- 5: messages from old/foreign frames are ignored -----------------
    line("[5] Messages from old/foreign frames are ignored");
    webViewOpen("/page-a.html");
    const live = webViewSession;
    const liveWin = live.iframe.contentWindow;
    window.dispatchEvent(
      new MessageEvent("message", { data: "answer-from-live", source: liveWin })
    );
    check(
      "5.1 live frame message forwarded to game",
      ccallLog.some(
        (c) =>
          c.name === "app_webview_message" &&
          c.args[0] === "answer-from-live"
      )
    );

    const foreign = document.createElement("iframe");
    document.body.appendChild(foreign);
    window.dispatchEvent(
      new MessageEvent("message", {
        data: "rogue",
        source: foreign.contentWindow,
      })
    );
    check(
      "5.2 foreign frame message dropped",
      !ccallLog.some(
        (c) => c.name === "app_webview_message" && c.args[0] === "rogue"
      )
    );
    foreign.remove();

    webViewClose();
    window.dispatchEvent(
      new MessageEvent("message", { data: "post-close", source: liveWin })
    );
    check(
      "5.3 message after close dropped",
      !ccallLog.some(
        (c) => c.name === "app_webview_message" && c.args[0] === "post-close"
      )
    );
  }

  window.WebviewScenarios = {
    createHarness,
    run: runScenarios,
  };
})();
