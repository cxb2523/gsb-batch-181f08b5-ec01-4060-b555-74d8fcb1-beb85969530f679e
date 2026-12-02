(function (global) {
  'use strict';

  function pickMimeType(format) {
    if (typeof MediaRecorder === 'undefined') {
      return { mimeType: '', supported: false };
    }
    const candidates = format === 'mp4'
      ? [
          'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
          'video/mp4;codecs=avc1.4d401f,mp4a.40.2',
          'video/mp4;codecs=avc1,mp4a',
          'video/mp4'
        ]
      : [
          'video/webm;codecs=vp9,opus',
          'video/webm;codecs=vp8,opus',
          'video/webm;codecs=vp9',
          'video/webm'
        ];

    for (const mime of candidates) {
      if (MediaRecorder.isTypeSupported(mime)) {
        return { mimeType: mime, supported: true };
      }
    }
    return { mimeType: '', supported: false };
  }

  class AudvisExporter {
    constructor(audioEngine, rendererClass) {
      this.audioEngine = audioEngine;
      this.RendererClass = rendererClass;
      this.isExporting = false;
      this._session = null;
      this._lastSession = null;
    }

    isFormatSupported(format) {
      return pickMimeType(format).supported;
    }

    /**
     * Snapshot of the current export session, useful for UI wiring and tests.
     * Returns a plain object so nothing internal leaks out. Once a session
     * ends, `lastOutcome` / `lastMode` still describe how it finished.
     */
    getSessionState() {
      const session = this._session;
      const last = this._lastSession;
      return {
        active: Boolean(this.isExporting && session),
        finalized: Boolean(session && session.finalized),
        completed: Boolean(session && session.completed),
        cancelled: Boolean(session && session.cancelled),
        outcome: session ? session.outcome : null,
        mode: session ? session.mode : null,
        format: session ? session.format : null,
        isLive: session ? session.mode !== 'file' : false,
        canStopAndSave: Boolean(session && !session.finalized && session.mode !== 'file'),
        recorderState: session && session.recorder ? session.recorder.state : 'inactive',
        lastOutcome: last ? last.outcome : null,
        lastMode: last ? last.mode : null,
        lastFormat: last ? last.format : null,
        lastFileName: last ? last.fileName : null,
        lastFinalized: last ? last.finalized : false,
        lastCompleted: last ? last.completed : false
      };
    }

    _stopRenderLoop(session) {
      if (session.rafId !== null) {
        cancelAnimationFrame(session.rafId);
        session.rafId = null;
      }
      if (session.removeEnded) {
        try {
          session.removeEnded();
        } catch (_e) {}
        session.removeEnded = null;
      }
    }

    _stopVideoTracks(session) {
      if (!session.videoStream) return;
      try {
        session.videoStream.getTracks().forEach((t) => t.stop());
      } catch (_e) {}
      session.videoStream = null;
    }

    _clearActiveSession(session) {
      if (this._session === session) {
        this.isExporting = false;
        this._session = null;
      }
      this._lastSession = session;
    }

    /**
     * Single teardown + callback path for cancel, error and save.
     * Guarded so a session can only be completed once, no matter how many
     * events (onstop, onerror, natural end, double clicks) race in.
     */
    _finishSession(session) {
      if (session.completed) return;
      session.completed = true;

      this._stopRenderLoop(session);
      this._stopVideoTracks(session);

      // Cancel/error clear the exporting flag before the engine emits state,
      // so the transport UI is unlocked as soon as teardown finishes.
      if (session.outcome !== 'save') {
        this._clearActiveSession(session);
      }

      // Releases the per-session MediaStreamDestination, unlocks source
      // switching and stops/rewinds the active audio source.
      try {
        this.audioEngine.endExportSession(session.outcome);
      } catch (_e) {}

      const cb = session.callbacks;

      if (session.outcome === 'cancel') {
        if (typeof cb.onCancelled === 'function') {
          cb.onCancelled(session.cancelReason || 'cancelled');
        } else if (typeof cb.onError === 'function') {
          cb.onError('Export cancelled.');
        }
        return;
      }

      if (session.outcome === 'error') {
        if (typeof cb.onError === 'function') {
          cb.onError(session.errorMessage || 'Export failed.');
        }
        return;
      }

      // outcome === 'save'
      const finalizeBlob = async () => {
        const elapsedMs = performance.now() - session.startTimeMs;
        const rawBlob = new Blob(session.chunks, {
          type: session.mimeType || (session.format === 'mp4' ? 'video/mp4' : 'video/webm')
        });
        let finalBlob = rawBlob;
        if (session.format === 'webm' && global.AudvisWebm?.fixWebmDuration) {
          const durMs = session.isFileMode && session.totalDuration > 0
            ? session.totalDuration * 1000
            : elapsedMs;
          finalBlob = await global.AudvisWebm.fixWebmDuration(rawBlob, durMs);
        }

        const baseName = (session.trackName || 'audvis-track')
          .replace(/\.[^/.]+$/, '')
          .replace(/[^a-z0-9-_]+/gi, '-')
          .replace(/^-|-$/g, '')
          .toLowerCase() || 'audvis';
        const styleName = session.getOptions().graphType || 'visual';
        const fileName = `audvis-${baseName}-${styleName}.${session.format}`;

        const url = URL.createObjectURL(finalBlob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 10_000);

        session.fileName = fileName;
        this._clearActiveSession(session);
        if (typeof cb.onComplete === 'function') {
          cb.onComplete(fileName, finalBlob.size);
        }
      };

      finalizeBlob().catch((err) => {
        this._clearActiveSession(session);
        if (typeof cb.onError === 'function') {
          cb.onError(err?.message || 'Failed to finalize exported video.');
        }
      });
    }

    /**
     * Entry point for every way a session can end.
     * Returns false when the session was already finalized.
     */
    _finalizeSession(session, outcome, errorMessage) {
      if (!session || session.finalized) return false;
      session.finalized = true;
      session.outcome = outcome;
      if (outcome === 'cancel') session.cancelled = true;
      if (errorMessage) session.errorMessage = errorMessage;

      this._stopRenderLoop(session);

      const recorder = session.recorder;

      if (outcome === 'save') {
        // Let the recorder flush its final chunks; onstop completes the save.
        if (recorder && session.started && recorder.state !== 'inactive') {
          try {
            recorder.stop();
            return true;
          } catch (_e) {}
        }
        this._finishSession(session);
        return true;
      }

      // Cancel / error: stop the recorder best-effort, then tear everything
      // down immediately. Discarded chunks are never saved.
      if (recorder && session.started && recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch (_e) {}
      }
      this._finishSession(session);
      return true;
    }

    async startExport({
      previewCanvas,
      getOptions,
      scale = 2,
      fps = 60,
      format = 'webm',
      onProgress,
      onComplete,
      onError,
      onCancelled
    }) {
      if (this.isExporting) return false;

      const state = this.audioEngine.getState();
      if (!state.hasAudio) {
        onError?.('Load an audio file, start Demo Synth, or enable Microphone before exporting.');
        return false;
      }

      const { mimeType, supported } = pickMimeType(format);
      if (!supported) {
        onError?.(
          format === 'mp4'
            ? 'MP4 recording is not supported in this browser. Switch Export Format to WebM.'
            : 'WebM MediaRecorder is not supported in this browser.'
        );
        return false;
      }

      const rect = previewCanvas.getBoundingClientRect();
      const baseW = Math.max(320, Math.round(rect.width || previewCanvas.width || 1280));
      const baseH = Math.max(180, Math.round(rect.height || previewCanvas.height || 720));

      // Codecs require even pixel dimensions
      const exportW = Math.max(2, Math.floor((baseW * scale) / 2) * 2);
      const exportH = Math.max(2, Math.floor((baseH * scale) / 2) * 2);

      const exportCanvas = document.createElement('canvas');
      exportCanvas.width = exportW;
      exportCanvas.height = exportH;
      const exportCtx = exportCanvas.getContext('2d', { alpha: format === 'webm' });

      const exportRenderer = new this.RendererClass();
      const videoStream = exportCanvas.captureStream(fps);

      this.isExporting = true;

      const session = {
        mode: state.mode,
        trackName: state.trackName,
        isFileMode: state.mode === 'file',
        totalDuration: state.mode === 'file' ? this.audioEngine.getDuration() : 0,
        format,
        mimeType,
        chunks: [],
        recorder: null,
        started: false,
        finalized: false,
        completed: false,
        cancelled: false,
        outcome: null,
        errorMessage: null,
        rafId: null,
        videoStream,
        startTimeMs: 0,
        getOptions,
        callbacks: { onProgress, onComplete, onError, onCancelled }
      };
      this._session = session;

      // The exporter owns the audio stream lifecycle from here on:
      // one fresh MediaStreamDestination per session, released on teardown.
      let audioStream = null;
      try {
        audioStream = await this.audioEngine.beginExportSession();
      } catch (err) {
        this._session = null;
        this.isExporting = false;
        try {
          this.audioEngine.endExportSession('error');
        } catch (_e) {}
        this._stopVideoTracks(session);
        onError?.(err?.message || 'Could not prepare audio for export.');
        return false;
      }

      // The user may have cancelled while the context was resuming.
      if (session.finalized || !this.isExporting || this._session !== session) {
        try {
          this.audioEngine.endExportSession('cancel');
        } catch (_e) {}
        this._stopVideoTracks(session);
        return false;
      }

      const combinedStream = new MediaStream();
      videoStream.getVideoTracks().forEach((t) => combinedStream.addTrack(t));
      if (audioStream) {
        audioStream.getAudioTracks().forEach((t) => combinedStream.addTrack(t));
      }

      const bitrate = Math.min(18_000_000, Math.max(4_000_000, Math.round(exportW * exportH * 4)));
      let recorder;
      try {
        recorder = new MediaRecorder(combinedStream, {
          mimeType,
          videoBitsPerSecond: bitrate
        });
      } catch (_err) {
        try {
          recorder = new MediaRecorder(combinedStream);
        } catch (err) {
          session.finalized = true;
          session.outcome = 'error';
          session.errorMessage = err?.message || 'Could not create the media recorder.';
          this._finishSession(session);
          return false;
        }
      }
      session.recorder = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) session.chunks.push(e.data);
      };
      recorder.onstop = () => {
        this._finishSession(session);
      };
      recorder.onerror = () => {
        this._finalizeSession(session, 'error', 'MediaRecorder encountered an encoding error.');
      };

      session.startTimeMs = performance.now();

      // Rewind file to start & play
      if (session.isFileMode) {
        this.audioEngine.stop();
        this.audioEngine.seek(0);
      }

      if (session.isFileMode) {
        const onFileEnded = () => {
          this._finalizeSession(session, 'save');
        };
        this.audioEngine.audioEl.addEventListener('ended', onFileEnded, { once: true });
        session.removeEnded = () => {
          this.audioEngine.audioEl.removeEventListener('ended', onFileEnded);
        };
      }

      try {
        recorder.start(250);
        session.started = true;
      } catch (err) {
        this._finalizeSession(session, 'error', err?.message || 'Could not start the video recorder.');
        return false;
      }

      try {
        await this.audioEngine.play();
      } catch (err) {
        this._finalizeSession(session, 'error', err?.message || 'Could not start audio playback for export.');
        return false;
      }

      // A cancel that landed while playback was starting must not restart
      // the render loop, and must not leave the source playing.
      if (session.finalized || !this.isExporting || this._session !== session) {
        if (!this.isExporting) {
          try {
            this.audioEngine.endExportSession(session.outcome || 'cancel');
          } catch (_e) {}
        }
        return false;
      }

      const drawFrame = () => {
        if (!this.isExporting || session.finalized || !session.videoStream) return;
        const nowSec = performance.now() / 1000;
        const opts = getOptions();
        opts.isPlaying = this.audioEngine.isPlaying;
        const { freqData, timeData } = this.audioEngine.sample(nowSec);
        const forceOpaque = format === 'mp4';

        exportRenderer.render(exportCtx, exportW, exportH, freqData, timeData, opts, nowSec, forceOpaque);

        if (session.isFileMode && session.totalDuration > 0) {
          const cur = this.audioEngine.getCurrentTime();
          const pct = Math.max(0, Math.min(100, (cur / session.totalDuration) * 100));
          onProgress?.({
            percent: pct,
            current: cur,
            total: session.totalDuration,
            resolution: `${exportW}×${exportH}`,
            isLiveCapture: false
          });
        } else {
          const elapsed = (performance.now() - session.startTimeMs) / 1000;
          onProgress?.({
            percent: 100,
            current: elapsed,
            total: 0,
            resolution: `${exportW}×${exportH}`,
            isLiveCapture: true
          });
        }

        session.rafId = requestAnimationFrame(drawFrame);
      };

      session.rafId = requestAnimationFrame(drawFrame);
      return true;
    }

    stopAndSaveLiveExport() {
      const session = this._session;
      if (!session || !this.isExporting || session.finalized) return false;
      if (session.mode === 'file') return false;
      // Before the recorder has actually started there is nothing to save;
      // tear the session down rather than downloading an empty file. This
      // also covers a click that lands during the async startup window.
      if (!session.started) {
        session.cancelReason = 'not-started';
        return this._finalizeSession(session, 'cancel');
      }
      return this._finalizeSession(session, 'save');
    }

    cancelExport() {
      const session = this._session;
      if (!session || !this.isExporting || session.finalized) return false;
      return this._finalizeSession(session, 'cancel');
    }
  }

  global.AudvisExporter = AudvisExporter;
})(window);
