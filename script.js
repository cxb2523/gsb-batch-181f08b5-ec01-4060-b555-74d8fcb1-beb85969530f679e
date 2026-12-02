let filesSelected = { media: false, audio: false, video: false, srt: false };

class SubtitleParser {
    static parseSRT(srtContent) {
        const subtitles = [];
        const segments = srtContent.trim().replace(/\r/g, "").split("\n\n");

        for (const segment of segments) {
            const lines = segment.split("\n");
            if (lines.length < 3) continue;

            const timeString = lines[1];
            const [start, end] = timeString.split(" --> ").map(
                this.timeToSeconds,
            );
            const text = lines.slice(2).join("\n");

            const speakerMatch = text.match(/\[([^\]]+)\]:\s*(.*)/);
            let speaker = "", content = text;

            if (speakerMatch) {
                const speakerText = speakerMatch[1];
                // Check if it's a SPEAKER_number format (case insensitive)
                const speakerNumberMatch = speakerText.match(/^speaker[_\-\s]?(\d+)$/i);
                if (speakerNumberMatch) {
                    speaker = "S" + speakerNumberMatch[1];
                } else {
                    // Use the actual name as-is
                    speaker = speakerText;
                }
                content = speakerMatch[2].trim();
            }

            const plainText = this.stripHtml(content);

            subtitles.push({
                start,
                end,
                speaker,
                text: content,
                plainText,
            });
        }

        return subtitles;
    }

    static stripHtml(html) {
        const temp = document.createElement("div");
        temp.innerHTML = html;
        return temp.textContent || temp.innerText || "";
    }

    static timeToSeconds(timeString) {
        const [time, ms] = timeString.split(",");
        const [hours, minutes, seconds] = time.split(":").map(Number);
        return hours * 3600 + minutes * 60 + seconds + Number(ms) / 1000;
    }
}

// Exposed for consumers/tests that load this file as a classic page script
window.SubtitleParser = SubtitleParser;

class SubtitleCarousel {
    constructor(container, subtitles) {
        this.container = container;
        this.subtitles = subtitles;
        this.currentLines = [];
        this.currentLinesObjects = [];
        this.currentIndex = -1;
        this.currentPlainText = "";
        // Session-scoped resources, all released by destroy()
        this.pendingTimers = new Set();
        this.resizeObservers = new Set();
        this.uniqueSubtitleGroups = this.generateUniqueSubtitleGroups(
            subtitles,
        );
        this.initialize();
    }

    get lineHeight() {
        return this.container.clientHeight / 5;
    }

    /**
     * Tracked setTimeout: every pending transition timer is registered so a
     * session teardown can cancel it instead of letting it mutate a rebuilt
     * carousel (or touch detached DOM).
     */
    schedule(callback, ms) {
        const timerId = setTimeout(() => {
            this.pendingTimers.delete(timerId);
            callback();
        }, ms);
        this.pendingTimers.add(timerId);
    }

    /**
     * End this carousel session: cancel pending timers, disconnect every
     * ResizeObserver and remove all rendered lines (including lines mid
     * transition whose removal timer has not fired yet).
     */
    destroy() {
        for (const timerId of this.pendingTimers) {
            clearTimeout(timerId);
        }
        this.pendingTimers.clear();

        for (const observer of this.resizeObservers) {
            observer.disconnect();
        }
        this.resizeObservers.clear();

        for (const line of this.currentLines) {
            line.remove();
        }
        this.currentLines = [];
        this.currentLinesObjects = [];
        // Also drops any shifted-out line still waiting on its removal timer
        this.container.innerHTML = "";
        this.currentIndex = -1;
        this.currentPlainText = "";
    }

    generateUniqueSubtitleGroups(subtitles) {
        const groups = [];
        let lastSubtitle;

        for (const subtitle of subtitles) {
            if (
                !groups.length || !lastSubtitle ||
                lastSubtitle.plainText !== subtitle.plainText
            ) {
                groups.push({
                    plainText: subtitle.plainText,
                    timeStampStart: subtitle.start,
                    subtitles: [],
                });
            }

            const lastGroup = groups[groups.length - 1];
            lastGroup.subtitles.push(subtitle);
            lastGroup.timeStampStart = Math.min(
                lastGroup.timeStampStart,
                subtitle.start,
            );

            lastSubtitle = subtitle;
        }

        return groups.map((group, index) => ({
            ...group,
            index,
        }));
    }

    getUniqueGroupIndex(currentSubtitle) {
        const matchingGroups = this.uniqueSubtitleGroups.filter(
            (group) => group.plainText === currentSubtitle.plainText,
        );

        if (matchingGroups.length === 0) {
            return -1;
        }

        const closestMatch = matchingGroups.sort(
            (a, b) =>
                Math.abs(a.timeStampStart - currentSubtitle.start) -
                Math.abs(b.timeStampStart - currentSubtitle.start),
        )[0];

        return this.uniqueSubtitleGroups.indexOf(closestMatch);
    }

    /**
     * Resolve which unique group is active at an arbitrary time. Returns -1
     * when no subtitle covers the time (gaps, before first / after last).
     */
    resolveGroupIndexAtTime(time) {
        const currentSubtitle = this.subtitles.find(
            (sub) => time >= sub.start && time <= sub.end,
        );
        return currentSubtitle ? this.getUniqueGroupIndex(currentSubtitle) : -1;
    }

    getAdjacentGroups(currentGroupIndex, offset = 0) {
        const groups = [];
        // Get previous 2 groups
        for (let i = 2; i > 0; i--) {
            const index = currentGroupIndex - i + offset;
            if (index >= 0) {
                groups.push(this.uniqueSubtitleGroups[index]);
            } else {
                // Push empty group for positions before the start
                groups.push(null);
            }
        }

        // Add current group
        const currentIndex = currentGroupIndex + offset;
        if (
            currentIndex >= 0 && currentIndex < this.uniqueSubtitleGroups.length
        ) {
            groups.push(this.uniqueSubtitleGroups[currentIndex]);
        }

        // Get next 2 groups
        for (let i = 1; i <= 2; i++) {
            const index = currentGroupIndex + i + offset;
            if (index < this.uniqueSubtitleGroups.length) {
                groups.push(this.uniqueSubtitleGroups[index]);
            }
        }

        return groups;
    }

    initialize() {
        for (let i = 0; i < 5; i++) {
            const line = document.createElement("div");
            line.className = "subtitle-line";
            line.style.translate = `0px ${this.getLinePosition(i)}px`;
            this.updateLineStyle(line, i);
            this.container.appendChild(line);
            this.currentLines.push(line);
        }
    }

    updateLineStyle(line, index) {
        line.classList.remove("active", "adjacent", "outer");

        if (index === 2) {
            line.classList.add("active");
        } else if (index === 1 || index === 3) {
            line.classList.add("adjacent");
        } else {
            line.classList.add("outer");
        }
    }

    getLinePosition(index) {
        return index * this.lineHeight;
    }

    createSubtitleElement(subtitle) {
        const container = document.createElement("div");
        container.style.display = "flex";
        container.style.alignItems = "center";
        container.style.justifyContent = "center";
        container.setAttribute("data-subtitleData", JSON.stringify(subtitle));

        const contentWrapper = document.createElement("div");
        contentWrapper.className = "subtitle-content";

        if (subtitle.speaker) {
            const speakerLabel = document.createElement("span");
            speakerLabel.className = "speaker-label";
            speakerLabel.textContent = `[${subtitle.speaker}]:`;
            contentWrapper.appendChild(speakerLabel);
        }

        const textContent = document.createElement("span");
        textContent.innerHTML = subtitle.text;
        contentWrapper.appendChild(textContent);

        container.appendChild(contentWrapper);

        // Add ResizeObserver to check and adjust text size
        this.observeTextSize(container, contentWrapper);

        return container;
    }

    observeTextSize(container, contentWrapper) {
        const observer = new ResizeObserver(() => {
            this.adjustTextSize(container, contentWrapper);
        });

        observer.observe(container);
        this.resizeObservers.add(observer);

        // Initial size adjustment
        this.schedule(() => {
            this.adjustTextSize(container, contentWrapper);
        }, 0);
    }

    adjustTextSize(container, contentWrapper) {
        function getScale(element) {
            return parseFloat(
                (element.style.fontSize || "1em").replace(/[^0-9\.]/g, ""),
            );
        }

        function setScale(element, scale) {
            if (scale !== null) {
                element.style.fontSize = `${scale}em`;
            } else {
                element.style.fontSize = "";
            }
        }

        // Reset transform to measure true height
        setScale(contentWrapper, 1);

        while (true) {
            const containerHeight =
                container.parentElement?.parentElement?.offsetHeight ??
                    container.offsetHeight;
            const contentHeight = contentWrapper.offsetHeight;

            if (contentHeight > containerHeight) {
                // const scale = containerHeight / contentHeight;
                const scale = getScale(contentWrapper) - 0.05;
                // Limit minimum scale to 0.5 (50% of original size)
                const finalScale = Math.max(scale, 0.5);
                setScale(contentWrapper, finalScale);

                if (finalScale === 0.5) break;
            } else {
                break;
            }
        }
    }

    updateActiveLineContent(subtitle) {
        const activeLine = this.currentLines[2];
        if (activeLine) {
            activeLine.innerHTML = "";
            const subtitleElement = this.createSubtitleElement(subtitle);
            activeLine.appendChild(subtitleElement);
            this.adjustTextSize(subtitleElement, subtitleElement.firstChild);
        }
    }

    updateSubtitle(currentTime) {
        const currentSubtitle = this.subtitles.find(
            (sub) => currentTime >= sub.start && currentTime <= sub.end,
        );

        if (currentSubtitle) {
            const currentGroupIndex = this.getUniqueGroupIndex(currentSubtitle);

            if (currentGroupIndex !== this.currentIndex) {
                this.currentIndex = currentGroupIndex;
                this.currentPlainText = currentSubtitle.plainText;
                this.advanceCarousel(currentGroupIndex);
            } else {
                this.updateActiveLineContent(currentSubtitle);
            }
        }
    }

    /**
     * Immediate, animation-free re-render centered on the subtitle active at
     * the given time. Used after any seek (2.5s skip / Shift subtitle jump /
     * session rebuild) so the view is correct even while playback is paused.
     * With no matching subtitle every line is rendered empty, so no stale
     * group content survives the jump.
     */
    renderAtTime(time) {
        const groupIndex = this.resolveGroupIndexAtTime(time);
        this.currentIndex = groupIndex;
        this.currentPlainText = groupIndex >= 0
            ? this.uniqueSubtitleGroups[groupIndex].plainText
            : "";

        const groups = groupIndex >= 0
            ? this.getAdjacentGroups(groupIndex)
            : [null, null, null, null, null];

        this.currentLines.forEach((line, index) => {
            line.classList.remove("hidden-top", "hidden-bottom");
            line.style.translate = `0px ${this.getLinePosition(index)}px`;
            this.updateLineStyle(line, index);
            line.innerHTML = "";

            const group = groups[index];
            if (group) {
                line.appendChild(
                    this.createSubtitleElement(group.subtitles[0]),
                );
            }
        });
    }

    advanceCarousel(currentGroupIndex) {
        function setTranslateY(element, scale) {
            element.style.translate = "0px " + scale;
        }

        // Remove the top line with animation
        const topLine = this.currentLines.shift();
        topLine.classList.add("hidden-top");
        this.schedule(() => topLine.remove(), 500);

        // Move existing lines up
        this.currentLines.forEach((line, index) => {
            setTranslateY(line, `${this.getLinePosition(index)}px`);
            this.updateLineStyle(line, index);
        });

        // Create new line at the bottom
        const newLine = document.createElement("div");
        newLine.className = "subtitle-line hidden-bottom outer";

        // Get the content for the new line
        const futureGroups = this.getAdjacentGroups(currentGroupIndex);
        if (futureGroups[4]) { // If we have a future group for this position
            const subtitleElement = this.createSubtitleElement(
                futureGroups[4].subtitles[0],
            );
            newLine.appendChild(subtitleElement);
        }

        setTranslateY(newLine, `${this.getLinePosition(4)}px`);
        this.container.appendChild(newLine);

        // Trigger reflow
        newLine.offsetHeight;

        // Show the new line
        newLine.classList.remove("hidden-bottom");
        this.currentLines.push(newLine);

        // Update all line contents with logic to clear future subtitles above active line
        const groups = this.getAdjacentGroups(currentGroupIndex);
        this.currentLines.forEach((line, index) => {
            line.innerHTML = "";

            if (index < groups.length) {
                // Only show content for lines at or below the active line (index >= 2)
                // or for previous content (groups[index] time < current time)
                if (
                    index >= 2 ||
                    (groups[index] &&
                        groups[index].subtitles[0].end <=
                            groups[2].subtitles[0].start)
                ) {
                    if (groups[index]) {
                        const subtitleElement = this.createSubtitleElement(
                            groups[index].subtitles[0],
                        );
                        line.appendChild(subtitleElement);
                    }
                }
            }
        });
    }
}

class TitleManager {
    constructor() {
        this.audioTitle = "";
        this.currentSubtitle = "";
        this.isPlaying = false;
    }

    /**
     * Clear all session-derived title state (media title, subtitle, play
     * state) when a new media session begins.
     */
    resetSession() {
        this.audioTitle = "";
        this.currentSubtitle = "";
        this.isPlaying = false;
        this.updateTitle();
    }

    async setAudioTitle(file, sessionToken) {
        // First try to get metadata from the audio file
        try {
            const metadata = await this.getAudioMetadata(file);
            // A newer media session may have started while metadata loaded
            if (sessionToken !== activeSessionToken) return;
            if (metadata && metadata.title) {
                this.audioTitle = metadata.title.substring(0, 10);
            } else {
                // Fallback to filename if no metadata title
                this.audioTitle = file.name.split(".")[0].substring(0, 10);
            }
        } catch (error) {
            console.warn("Could not extract metadata:", error);
            if (sessionToken !== activeSessionToken) return;
            this.audioTitle = file.name.split(".")[0].substring(0, 10);
        }
        if (sessionToken === activeSessionToken) {
            this.updateTitle();
        }
    }

    async getAudioMetadata(file) {
        return new Promise((resolve) => {
            if (filesSelected.video) return resolve(null);

            const audio = new Audio();
            const url = URL.createObjectURL(file);

            const handleMetadata = () => {
                const metadata = {
                    title: audio.title || null,
                    artist: audio.artist || null,
                    album: audio.album || null,
                };

                URL.revokeObjectURL(url);
                audio.removeEventListener("loadedmetadata", handleMetadata);
                audio.removeEventListener("error", handleError);
                resolve(metadata);
            };

            const handleError = () => {
                URL.revokeObjectURL(url);
                audio.removeEventListener("loadedmetadata", handleMetadata);
                audio.removeEventListener("error", handleError);
                resolve(null);
            };

            audio.addEventListener("loadedmetadata", handleMetadata);
            audio.addEventListener("error", handleError);
            audio.src = url;
        });
    }

    /**
     * Set or clear (pass null / undefined) the subtitle portion of the title.
     * Clearing is required after seeking to a time with no matching subtitle
     * so the previous text does not linger in the title bar.
     */
    setCurrentSubtitle(subtitle) {
        const plainText = subtitle
            ? (subtitle.plainText || subtitle)
            : "";

        if (plainText === this.currentSubtitle) return;

        this.currentSubtitle = plainText;
        this.updateTitle();
    }

    setPlayState(isPlaying) {
        if (this.isPlaying === isPlaying) return;
        this.isPlaying = isPlaying;
        this.updateTitle();
    }

    updateTitle() {
        const playIcon = this.isPlaying ? "▶" : "⏸";
        document.title =
            `${playIcon} | ${this.audioTitle} | ${this.currentSubtitle}`;
    }
}

// ---------------------------------------------------------------------------
// Session state
//
// A session is the chain formed by: media source + subtitle data + carousel
// view + title bar. Selecting a new media file or a new SRT file ends the
// previous session first: old media is stopped, animation frames and pending
// transition timers are cancelled, the carousel DOM and ResizeObservers are
// torn down, and object URLs are revoked before anything is rebuilt.
// ---------------------------------------------------------------------------
let subtitleCarousel;
let currentSubtitles = [];
let mediaObjectUrl = null;
let activeSessionToken = 0;

const audioPlayer = document.getElementById("audioPlayer");
const videoPlayer = document.getElementById("videoPlayer");
const fileInputs = document.getElementById("fileInputs");
const speedControl = document.getElementById("speedControl");
const carouselContainer = document.getElementById("subtitleCarousel");
const mediaInput = document.getElementById("mediaFile");
const srtInput = document.getElementById("srtFile");
let animationFrameId = null;
const titleManager = new TitleManager();

function currentPlayer() {
    if (filesSelected.video) return videoPlayer;
    return audioPlayer;
}

function startTick() {
    if (animationFrameId !== null) return;

    const tick = () => {
        syncViewToTime(currentPlayer().currentTime);
        animationFrameId = requestAnimationFrame(tick);
    };
    animationFrameId = requestAnimationFrame(tick);
}

function stopTick() {
    if (animationFrameId !== null) {
        cancelAnimationFrame(animationFrameId);
        animationFrameId = null;
    }
}

/**
 * Push the subtitle carousel and title bar to the state for the given time.
 * - normal ticks (seek = false): incremental carousel updates, title tracks
 *   the active subtitle and clears when nothing matches
 * - seek = true: forced immediate re-render so jumps are reflected while
 *   paused, without waiting for playback to resume
 */
function syncViewToTime(time, { seek = false } = {}) {
    if (!subtitleCarousel) {
        titleManager.setCurrentSubtitle(null);
        return;
    }

    if (seek) {
        subtitleCarousel.renderAtTime(time);
    } else {
        subtitleCarousel.updateSubtitle(time);
    }

    const currentSubtitle = subtitleCarousel.subtitles.find(
        (sub) => time >= sub.start && time <= sub.end,
    );
    titleManager.setCurrentSubtitle(currentSubtitle ?? null);
}

/**
 * Tear down the media half of a session: stop both players, release their
 * sources, cancel the subtitle tick and revoke the object URL so nothing
 * from the previous media lingers.
 */
function teardownMediaSession() {
    stopTick();

    for (const player of [audioPlayer, videoPlayer]) {
        player.pause();
        player.removeAttribute("src");
        // load() with no src makes the element release the previous resource
        player.load();
    }

    if (mediaObjectUrl) {
        URL.revokeObjectURL(mediaObjectUrl);
        mediaObjectUrl = null;
    }
}

function destroyCarousel() {
    if (subtitleCarousel) {
        subtitleCarousel.destroy();
        subtitleCarousel = null;
    }
}

function buildCarousel(time) {
    destroyCarousel();
    if (currentSubtitles.length > 0) {
        subtitleCarousel = new SubtitleCarousel(
            carouselContainer,
            currentSubtitles,
        );
        subtitleCarousel.renderAtTime(time);
    }
}

// New keyboard control functions
function findNextSubtitleTime(currentTime, direction) {
    const groups = subtitleCarousel.uniqueSubtitleGroups;
    const currentGroupIndex =
        subtitleCarousel.resolveGroupIndexAtTime(currentTime);

    if (currentGroupIndex === -1) {
        // No subtitle is active at this time: jump to the nearest group
        if (direction === "forward") {
            return groups.find(
                (group) => group.timeStampStart > currentTime,
            )?.subtitles[0].start;
        }
        return [...groups].reverse().find(
            (group) => group.timeStampStart < currentTime,
        )?.subtitles[0].start;
    }

    // Otherwise mirror the carousel window: the adjacent group above/below
    const targetIndex = direction === "forward"
        ? currentGroupIndex + 1
        : currentGroupIndex - 1;
    return groups[targetIndex]?.subtitles[0].start;
}

function handleKeyboardControls(e) {
    if (!audioPlayer.src && !videoPlayer.src) return; // Don't handle keyboard events if no media is loaded

    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault(); // Prevent default scrolling behavior
        const player = currentPlayer();

        if (e.shiftKey) {
            // Jump to next/previous subtitle
            const direction = e.key === "ArrowRight" ? "forward" : "backward";
            const nextTime = findNextSubtitleTime(
                player.currentTime,
                direction,
            );
            if (nextTime !== undefined) {
                player.currentTime = nextTime;
                // Reflect the jump immediately, even while paused
                syncViewToTime(nextTime, { seek: true });
            }
        } else {
            // Jump 2.5 seconds
            const offset = e.key === "ArrowRight" ? 2.5 : -2.5;
            const nextTime = Math.max(0, player.currentTime + offset);
            player.currentTime = nextTime;
            // Reflect the jump immediately, even while paused
            syncViewToTime(nextTime, { seek: true });
        }
    } else if (e.code === "Space") {
        e.preventDefault();
        if (currentPlayer().paused) {
            currentPlayer().play();
        } else {
            currentPlayer().pause();
        }
    } else if (e.key.toLowerCase() === "f") {
        e.preventDefault();
        toggleFullscreen();
    }
}

// Fullscreen functionality
const container = document.getElementById("fullscreen-container");
const fullscreenButton = document.getElementById("fullscreenButton");

function toggleFullscreen() {
    if (!document.fullscreenElement) {
        container.requestFullscreen().catch((err) => {
            console.error(
                `Error attempting to enable fullscreen: ${err.message}`,
            );
        });
    } else {
        document.exitFullscreen();
    }
}

document.addEventListener("fullscreenchange", () => {
    container.classList.toggle(
        "fullscreen",
        document.fullscreenElement !== null,
    );
    fullscreenButton.textContent = document.fullscreenElement ? "⛶" : "⛶";
});

fullscreenButton.addEventListener("click", toggleFullscreen);

// Add keyboard event listener
document.addEventListener("keydown", handleKeyboardControls);

// Speed control handling
speedControl.addEventListener("click", (e) => {
    if (e.target.classList.contains("speed-button")) {
        const speed = parseFloat(e.target.dataset.speed);
        currentPlayer().playbackRate = speed;

        // Update active button
        speedControl.querySelectorAll(".speed-button").forEach((btn) => {
            btn.classList.toggle("active", btn === e.target);
        });
    }
});

/**
 * Wire one media element. Every handler ignores events from the other
 * (non-current) player, so playback of the previously selected media can
 * never drive the title bar or the subtitle tick of the current session.
 */
function bindPlayerEvents(player) {
    player.addEventListener("play", () => {
        if (currentPlayer() !== player) return;
        titleManager.setPlayState(true);
        startTick();
    });

    player.addEventListener("pause", () => {
        if (currentPlayer() !== player) return;
        titleManager.setPlayState(false);
        stopTick();
    });

    player.addEventListener("seeked", () => {
        if (currentPlayer() !== player) return;
        // Seeks must update the view immediately, including while paused
        syncViewToTime(player.currentTime, { seek: true });
    });

    player.addEventListener("timeupdate", () => {
        if (currentPlayer() !== player) return;
        syncViewToTime(player.currentTime);
    });
}

bindPlayerEvents(videoPlayer);
bindPlayerEvents(audioPlayer);

// Modified file input handler for media
mediaInput.addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    // End the previous session before building the new one:
    // stop old media, cancel its animation frame, revoke its object URL,
    // tear down carousel timers/observers/DOM and reset title state.
    teardownMediaSession();
    destroyCarousel();
    titleManager.resetSession();

    const sessionToken = ++activeSessionToken;
    const isVideo = file.type.startsWith("video/");

    // Show/hide appropriate player
    if (isVideo) {
        videoPlayer.classList.add("active");
        audioPlayer.classList.remove("active");
        container.classList.add("video-active");
        container.classList.remove("audio-active");
    } else {
        audioPlayer.classList.add("active");
        videoPlayer.classList.remove("active");
        container.classList.add("audio-active");
        container.classList.remove("video-active");
    }

    // Set the source
    filesSelected.media = true;
    filesSelected.audio = !isVideo;
    filesSelected.video = isVideo;

    const url = URL.createObjectURL(file);
    mediaObjectUrl = url;

    if (isVideo) {
        videoPlayer.src = url;
    } else {
        audioPlayer.src = url;
    }

    await titleManager.setAudioTitle(file, sessionToken);

    // Rebuild the carousel from the currently loaded subtitle data (if any),
    // positioned at the start of the new media
    buildCarousel(0);

    checkHideInputs();
});

srtInput.addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
        // End the previous subtitle session: cancel transition timers,
        // disconnect ResizeObservers and clear leftover carousel lines
        destroyCarousel();
        titleManager.setCurrentSubtitle(null);

        currentSubtitles = SubtitleParser.parseSRT(event.target.result);
        filesSelected.srt = true;

        // Rebuild around the media's current position (0 when no media yet)
        const time = (audioPlayer.src || videoPlayer.src)
            ? currentPlayer().currentTime
            : 0;
        buildCarousel(time);

        checkHideInputs();
    };
    reader.readAsText(file);
});

function checkHideInputs() {
    if (filesSelected.media && filesSelected.srt) {
        fileInputs.classList.add("hidden");
    }
}

// Clean up on page unload
window.addEventListener("unload", () => {
    stopTick();
    destroyCarousel();
    teardownMediaSession();
});
