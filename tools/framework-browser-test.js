/**
 * Headless-browser verification for tools/framework-behavior-test.html.
 *
 * Drives the test page through the Chrome DevTools Protocol (works with
 * Chrome or Edge), exercises pause/resume with real wall-clock waits, the
 * spatial grid, and audio lifecycle, then prints the results. Uses only
 * Node built-ins.
 *
 *   node tools/framework-browser-test.js
 *
 * Set BROWSER_PATH to override the browser location and CHROME_PORT to
 * override the debug port.
 */

const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const net = require('net');
const { execFileSync } = require('child_process');

const BROWSER_CANDIDATES = [
    process.env.BROWSER_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean);

const CHROME = BROWSER_CANDIDATES.find(p => fs.existsSync(p));
const PAGE = 'file:///' + path.join(__dirname, 'framework-behavior-test.html').replace(/\\/g, '/');

if (!CHROME) {
    console.error('No browser found. Set BROWSER_PATH to chrome.exe or msedge.exe.');
    process.exit(2);
}

// Pick a free port unless the caller pinned one.
function pickPort() {
    if (process.env.CHROME_PORT) return Promise.resolve(parseInt(process.env.CHROME_PORT, 10));
    return new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.once('error', reject);
        srv.listen(0, '127.0.0.1', () => {
            const port = srv.address().port;
            srv.close(() => resolve(port));
        });
    });
}

// Chrome on Windows wants a native Windows path for --user-data-dir, even
// when launched from Git Bash. Convert a POSIX-ish path to absolute Windows.
function toWindowsPath(p) {
    if (p.includes(':') || p.includes('\\')) return p;
    try {
        return execFileSync('cygpath', ['-w', p], { encoding: 'utf8' }).trim() || p;
    } catch (e) {
        return p;
    }
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function httpJson(host, port, method, urlPath) {
    return new Promise((resolve, reject) => {
        const req = http.request({ host, port, path: urlPath, method }, (res) => {
            let body = '';
            res.on('data', d => body += d);
            res.on('end', () => {
                try { resolve(JSON.parse(body)); }
                catch (e) { reject(new Error('bad JSON from ' + urlPath + ': ' + body)); }
            });
        });
        req.on('error', reject);
        req.end();
    });
}

async function waitForDevTools(port, timeoutMs) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        try {
            const v = await httpJson('127.0.0.1', port, 'GET', '/json/version');
            if (v && v.webSocketDebuggerUrl) return true;
        } catch (e) { /* not up yet */ }
        await sleep(250);
    }
    return false;
}

function spawnChrome(port) {
    const profile = path.join(os.tmpdir(), 'fw-test-profile-' + process.pid);
    fs.mkdirSync(profile, { recursive: true });
    const args = [
        '--headless',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--mute-audio',
        '--user-data-dir=' + toWindowsPath(profile),
        '--remote-debugging-port=' + port,
        '--window-size=800,600',
        'about:blank',
    ];
    const child = spawn(CHROME, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    child.stderr.on('data', () => {}); // drain so the pipe never blocks
    return { child, profile };
}

class CDP {
    constructor(wsUrl) {
        this.nextId = 0;
        this.pending = new Map();
    }
    async connect(wsUrl) {
        this.ws = new WebSocket(wsUrl);
        await new Promise((res, rej) => {
            this.ws.addEventListener('open', res, { once: true });
            this.ws.addEventListener('error', () => rej(new Error('websocket error')), { once: true });
        });
        this.onMessage = null;
        this.ws.addEventListener('message', (ev) => {
            const msg = JSON.parse(ev.data);
            if (msg.id !== undefined && this.pending.has(msg.id)) {
                const p = this.pending.get(msg.id);
                this.pending.delete(msg.id);
                if (msg.error) p.reject(new Error(msg.error.message));
                else p.resolve(msg.result);
            } else if (this.onMessage) {
                this.onMessage(msg);
            }
        });
    }
    send(method, params = {}) {
        const id = ++this.nextId;
        return new Promise((resolve, reject) => {
            this.pending.set(id, { resolve, reject });
            this.ws.send(JSON.stringify({ id, method, params }));
        });
    }
    async evaluate(expression) {
        const r = await this.send('Runtime.evaluate', {
            expression,
            awaitPromise: true,
            returnByValue: true,
        });
        if (r.exceptionDetails) {
            throw new Error(r.exceptionDetails.exception?.description || 'evaluation failed');
        }
        return r.result.value;
    }
}

(async () => {
    const port = await pickPort();
    const { child, profile } = spawnChrome(port);
    let exitCode = 0;
    const cleanup = () => {
        try { child.kill(); } catch (e) {}
        try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) {}
    };
    try {
        if (!await waitForDevTools(port, 15000)) {
            throw new Error('DevTools did not come up on port ' + port);
        }
        const target = await httpJson('127.0.0.1', port, 'PUT', '/json/new?about:blank');
        const page = new CDP();
        await page.connect(target.webSocketDebuggerUrl);
        await page.send('Page.enable');
        await page.send('Runtime.enable');

        const pageErrors = [];
        page.onMessage = (msg) => {
            if (msg.method === 'Runtime.exceptionThrown') {
                pageErrors.push(msg.params.exceptionDetails.exception?.description || 'exception');
            }
        };

        await page.send('Page.navigate', { url: PAGE });

        let ready = false;
        for (let i = 0; i < 60; i++) {
            await sleep(100);
            try {
                ready = await page.evaluate('typeof window.__testHarness !== "undefined"');
            } catch (e) { /* page still loading */ }
            if (ready) break;
        }
        if (!ready) throw new Error('test harness did not load: ' + pageErrors.join('; '));

        const results = [];
        const assert = (cond, msg) => results.push({ ok: !!cond, msg });

        // ---- Pause / resume with a real wall-clock pause -------------------
        const pauseResult = await page.evaluate(`(async () => {
            const g = window.__testHarness.game;
            const innerDraw = g.draw.bind(g);
            let drawn = 0;
            g.draw = function () { drawn++; innerDraw(); };

            g.pause();
            const atPause = drawn;
            const pausedAt = performance.now();
            const walkerBefore = { x: g.entities[0].x, y: g.entities[0].y };
            await new Promise(r => setTimeout(r, 2500));
            const frozen = drawn;

            g.resume();
            const resumedAt = performance.now();
            const afterResume = drawn;
            await new Promise(r => requestAnimationFrame(r));
            const firstDt = g.deltaTime;
            const walkerAfter = { x: g.entities[0].x, y: g.entities[0].y };

            g.draw = innerDraw;
            return { atPause, frozen, afterResume, firstDt, pausedAt, resumedAt,
                     walkerBefore, walkerAfter };
        })()`);
        assert(pauseResult.frozen === pauseResult.atPause,
            `no draws while paused (frozen=${pauseResult.frozen}, atPause=${pauseResult.atPause})`);
        assert(pauseResult.resumedAt - pauseResult.pausedAt > 2300,
            `paused for the full window (${Math.round(pauseResult.resumedAt - pauseResult.pausedAt)}ms)`);
        assert(pauseResult.afterResume >= pauseResult.atPause + 1,
            'drawing resumed after pause');
        assert(pauseResult.firstDt < 0.2,
            'first post-resume deltaTime excludes paused window (dt=' + pauseResult.firstDt.toFixed(3) + ')');

        // ---- Spatial grid -------------------------------------------------
        const grid = await page.evaluate(`(() => {
            const g = window.__testHarness.game;
            const marker = g.entities[1];
            const doomed = g.entities[2];
            const out = {};
            out.atCurrent = g.getNearbyEntities(marker.x, marker.y, 40).includes(marker);
            marker.x = 40; marker.y = 40;
            g.updateSpatialGrid(marker);
            out.oldCellEmpty = !g.getNearbyEntities(360, 200, 40).includes(marker);
            out.newCellHas = g.getNearbyEntities(40, 40, 40).includes(marker);
            out.doomedBefore = g.getNearbyEntities(doomed.x, doomed.y, 40).includes(doomed);
            g.removeEntity(doomed);
            out.removedFromList = g.entities.indexOf(doomed) === -1;
            out.removedFromGrid = !g.getNearbyEntities(doomed.x, doomed.y, 40).includes(doomed);
            return out;
        })()`);
        assert(grid.atCurrent, 'marker found at its current cell');
        assert(grid.oldCellEmpty, 'moved entity dropped from its old cell');
        assert(grid.newCellHas, 'moved entity indexed at its new cell');
        assert(grid.doomedBefore, 'doomed entity indexed before removal');
        assert(grid.removedFromList, 'removeEntity drops from entity list');
        assert(grid.removedFromGrid, 'removeEntity drops from spatial queries');

        // ---- Audio --------------------------------------------------------
        const audio = await page.evaluate(`(async () => {
            const g = window.__testHarness.game;
            // Ensure a context exists first, then confirm 30 more calls reuse it.
            g.playSound(440, 90, 0.05);
            const initial = g._audioContext;
            for (let i = 0; i < 30; i++) g.playSound(440, 90, 0.05);
            const reused = g._audioContext === initial && initial !== null;
            g.stop();
            const closed = g._audioContext === null;
            let secondStopThrew = false;
            try { g.stop(); } catch (e) { secondStopThrew = true; }
            g.playSound(500, 80, 0.05);
            const recreated = g._audioContext !== null;
            g.stop();
            return { reused, closed, secondStopThrew, recreated };
        })()`);
        assert(audio.reused, 'single AudioContext reused across many playSound calls');
        assert(audio.closed, 'stop() releases the AudioContext');
        assert(!audio.secondStopThrew, 'repeated stop() does not throw');
        assert(audio.recreated, 'playSound() creates a fresh context after stop');

        // ---- Report -------------------------------------------------------
        console.log('');
        for (const r of results) console.log(`  ${r.ok ? 'PASS' : 'FAIL'}  ${r.msg}`);
        const failed = results.filter(r => !r.ok);
        console.log(`\n${results.length - failed.length}/${results.length} browser checks passed.`);
        if (pageErrors.length) {
            console.log('Page exceptions:');
            pageErrors.forEach(e => console.log('   ' + e));
            exitCode = 1;
        }
        if (failed.length) exitCode = 1;
    } finally {
        cleanup();
    }
    process.exit(exitCode);
})().catch((e) => {
    console.error(e.message || e);
    process.exit(1);
});
