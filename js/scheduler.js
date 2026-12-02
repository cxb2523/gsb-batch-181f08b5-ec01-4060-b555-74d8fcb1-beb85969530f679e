"use strict";

function Scheduler(songObj, barCallback, stepCallback) {
	Tone.Transport.bpm.value = songObj.bpm;

	let isPlaying = false;
	let isPatternPlaying = false;
	let onInnerStopCallback = null;
	let schedulerId = null;
	let isRendering = false;

	this.isPlaying = () => isPlaying;
	this.isRendering = () => isRendering;

	this.stop = () => {
		stop();

		if (onInnerStopCallback) {
			onInnerStopCallback();
			onInnerStopCallback = null;
		}
	}

	this.playSong = (callback) => {
		if (isRendering) {
			showToast("Audio export is in progress");
			return;
		}

		stop();
		onInnerStopCallback = callback;

		for (let i = 0; i < songObj.synths.length; i++) {
			songObj.synths[i].resetFilter();
			songObj.synths[i].resetPorta();
		}

		isPlaying = true;
		isPatternPlaying = false;
		scheduleSong();
		Tone.Transport.start();
		console.log("Play SONG");
	}

	this.playLoop = (callback, barsInLoop) => {
		if (isRendering) {
			showToast("Audio export is in progress");
			return songObj.arrangeStartPoint;
		}

		stop();
		onInnerStopCallback = callback;

		isPlaying = true;
		isPatternPlaying = false;
		scheduleLoop(barsInLoop * songObj.barSteps);
		Tone.Transport.start();
		console.log("Play LOOP");

		return songObj.arrangeStartPoint;
	}

	this.playPattern = (callback) => {
		if (isRendering) {
			showToast("Audio export is in progress");
			return;
		}

		stop();
		onInnerStopCallback = callback;

		isPlaying = true;
		isPatternPlaying = true;
		schedulePattern();
		Tone.Transport.start();
		console.log("Play PATTERN");
	}

	this.release = () => {
		for (let i = 0; i < songObj.synths.length; i++)
			songObj.synths[i].triggerRelease();
	}

	this.releasePattern = () => {
		if (isPatternPlaying)
			this.release();
	}

	this.renderSong = (renderLength) => {
		if (isRendering)
			return Promise.reject(new Error("Another audio export is already in progress"));

		this.stop();
		isRendering = true;

		// Keep references to the live objects so they can be restored even if
		// the offline render throws. The offline chain must never leave
		// temporary synths/compressor inside songObj.
		const liveSynths = songObj.synths;
		const liveCompressor = songObj.compressor;
		const muteStates = liveSynths.map(synth => synth.isMuted);

		let offlineSynths = [];
		let offlineCompressor = null;
		let offlineFxPlugins = [];

		const restoreLiveObjects = () => {
			songObj.synths = liveSynths;
			songObj.compressor = liveCompressor;

			// Make sure the restored instruments keep their pre-export
			// mute state and their original output/send routing.
			for (let i = 0; i < liveSynths.length; i++) {
				if (typeof liveSynths[i].mute == "function")
					liveSynths[i].mute(muteStates[i]);
			}

			if (typeof songObj.restoreSends == "function")
				songObj.restoreSends();
		};

		const disposeOfflineObjects = () => {
			for (let synth of offlineSynths) {
				try {
					if (synth && typeof synth.destroy == "function")
						synth.destroy();
				} catch (error) {
					console.error("Error while destroying offline synth", error);
				}
			}

			for (let plugin of offlineFxPlugins) {
				try {
					if (plugin && typeof plugin.destroy == "function")
						plugin.destroy();
				} catch (error) {
					console.error("Error while destroying offline FX plugin", error);
				}
			}

			try {
				if (offlineCompressor && offlineCompressor.dispose)
					offlineCompressor.dispose();
			} catch (error) {
				console.error("Error while destroying offline compressor", error);
			}
		};

		console.log("Render SONG: " + renderLength + " sec.");

		let schedulerData = {
			stepIndex: 0,
			barIndex: 0,
			swingedStep: false,
			queue: []
		};

		const liveContext = Tone.getContext();

		const renderPromise = Tone.Offline(async ({ transport }) => {
			try {
				transport.bpm.value = songObj.bpm;
				offlineCompressor = new Tone.Compressor(songObj.compressorThreshold, songObj.compressorRatio);
				offlineCompressor.toDestination();

				for (let i = 0; i < songObj.synthParams.length; i++) {
					console.log(" >> >> Offline synth " + i);

					if (songObj.synthParams[i].pluginState)
						offlineSynths[i] = new WamSynth(offlineCompressor, songObj.bpm);
					else
						offlineSynths[i] = new Synth(offlineCompressor, songObj.bpm);

					offlineSynths[i].mute(muteStates[i]);

					for (let key in songObj.synthParams[i]) {
						if (key == "pluginState")
							continue;
						synthParamApply(key, songObj.synthParams[i][key], offlineSynths[i]);
					}
				}

				// From here on the scheduler and the plugin restore routines must
				// operate on the offline copies, not on the live instruments.
				songObj.synths = offlineSynths;
				songObj.compressor = offlineCompressor;

				// A fresh WamInit binds its host to this render's offline
				// AudioContext (Tone.getContext() is the offline context here).
				// It must not be reused between renders or against live objects.
				await buildOfflineEffectsAndInstruments(
					offlineSynths, offlineCompressor, new WamInit(), offlineFxPlugins);

				let synced = false;
				transport.scheduleRepeat(function (time) {
					if (!synced) {
						syncLfos(offlineSynths, time);
						synced = true;
					}

					performSchedulerStep(schedulerData, offlineSynths, time, null, songObj.song.length);
				}, "16n");

				transport.start(0.2);
			} catch (error) {
				// Tone.Offline only restores the global context when the
				// callback resolves; on a throw it would leave Tone.context
				// pointing at the dead offline context. Restore it here so the
				// live audio graph keeps working after a failed export.
				Tone.setContext(liveContext);
				throw error;
			}
		}, renderLength);

		return renderPromise.then(buffer => {
			restoreLiveObjects();
			disposeOfflineObjects();
			isRendering = false;
			return buffer;
		}, error => {
			console.error("Offline render failed", error);
			restoreLiveObjects();
			disposeOfflineObjects();
			isRendering = false;
			throw error;
		});
	};

	async function buildOfflineEffectsAndInstruments(offlineSynths, offlineCompressor, wamLoader, offlineFxPlugins) {
		// Rebuild FX (send) plugins inside the offline context. A failed
		// plugin load must not abort the whole export: the affected slot is
		// skipped and synths routed to it fall back to the compressor.
		for (let i = 0; i < songObj.pluginStates.length; i++) {
			let pluginState = songObj.pluginStates[i];
			if (!pluginState)
				continue;

			try {
				let plugin = await wamLoader.loadModule(pluginState.name, true, false);
				if (!plugin) {
					console.warn("Offline export: skipping unavailable FX plugin", pluginState.name);
					continue;
				}

				if (pluginState.state)
					await plugin.wamInstance.audioNode.setState(pluginState.state);

				Tone.connect(plugin.node, offlineCompressor);
				offlineFxPlugins[i] = plugin;
			} catch (error) {
				console.warn("Offline export: FX plugin failed, slot skipped", pluginState.name, error);
			}
		}

		// Apply sends against the offline graph. Slots without a working
		// plugin reconnect straight to the offline compressor.
		for (let i = 0; i < offlineSynths.length; i++) {
			let sendIndex = songObj.sends[i];

			if (sendIndex === null || sendIndex === undefined || !offlineFxPlugins[sendIndex]) {
				offlineSynths[i].reconnect(offlineCompressor);
			} else {
				offlineSynths[i].reconnect(offlineFxPlugins[sendIndex].node);
			}
		}

		// Restore instrument plugin state on the offline synths. A failed
		// instrument plugin only silences that track, the rest still render.
		for (let i = 0; i < offlineSynths.length; i++) {
			let pState = songObj.synthParams[i].pluginState;
			if (!pState)
				continue;

			try {
				let plugin = await wamLoader.loadModule(pState.name, true, true);
				if (!plugin) {
					console.warn("Offline export: skipping unavailable instrument plugin", pState.name);
					continue;
				}

				if (pState.state)
					await plugin.wamInstance.audioNode.setState(pState.state);

				offlineSynths[i].setPlugin(plugin);
			} catch (error) {
				console.warn("Offline export: instrument plugin failed, track skipped", pState.name, error);
			}
		}
	}

	this.exportMidiSequence = (isOverlap, isExpand, velocityType) => {
		console.log("Export MIDI");

		let lSynths = [];
		for (let i = 0; i < songObj.synthParams.length; i++)
			lSynths[i] = new MidSynth(songObj, i, { isOverlap, isExpand, velocityType });

		let schedulerData = {
			stepIndex: 0,
			barIndex: 0,
			swingedStep: false,
			queue: []
		};

		let len = songObj.song.length * songObj.barSteps;
		let stepDuration = (60 / songObj.bpm) / 4;

		for (let i = 0; i < len; i++) {
			performSchedulerStep(schedulerData, lSynths, i * stepDuration, null, songObj.song.length);

			if (i % songObj.barSteps == 0)
				lSynths.forEach((e) => { e.setBarMarker(i * stepDuration) });
		}

		let tracks = [];
		for (let i = 0; i < lSynths.length; i++) {
			let e = lSynths[i];
			if (e.isEmpty) {
				console.log("empty track >>", songObj.synthNames[i]);
			} else {
				e.finish();
				tracks.push(e.track);
			}
		}

		return { tracks };
	};

	function stop() {
		if (!isPlaying)
			return;

		if (schedulerId !== null) {
			Tone.Transport.clear(schedulerId);
			schedulerId = null;
		}
		Tone.Transport.cancel(Tone.now());
		Tone.Transport.stop(Tone.now());

		isPlaying = false;
		isPatternPlaying = false;
		console.log("STOP Playback");

		scheduleCall(stepCallback, -1, Tone.now());
		scheduleCall(barCallback, -1, Tone.now());

		for (let i = 0; i < songObj.synths.length; i++)
			songObj.synths[i].triggerRelease(Tone.now());
	}

	function syncLfos(synths, time) {
		for (let synth of synths) {
			if (synth.lfo1) {
				synth.lfo1.stop(time);
				synth.lfo1.start(time);
			}

			if (synth.lfo2) {
				synth.lfo2.stop(time);
				synth.lfo2.start(time);
			}
		}
	}

	function scheduleCall(callback, param, time) {
		Tone.Draw.schedule(() => { callback(param) }, time)
	}

	function schedulePattern() {
		let sequenceIndex = 0;
		let synced = false;
		let isSwingedStep = false;

		schedulerId = Tone.Transport.scheduleRepeat(function (time) {
			if (!synced) {
				syncLfos(songObj.synths, time);
				synced = true;
			}

			playPatternStep(sequenceIndex, songObj.currentPattern, songObj.synths, time, isSwingedStep);
			isSwingedStep = !isSwingedStep;

			scheduleCall(stepCallback, sequenceIndex, time);

			sequenceIndex++;
			if (sequenceIndex >= songObj.currentPattern.length)
				sequenceIndex = 0;

			if (sequenceIndex % songObj.barSteps == 0)
				isSwingedStep = false;
		}, "16n");
	}

	function scheduleSong() {
		let schedulerData = {
			stepIndex: 0,
			barIndex: songObj.arrangeStartPoint,
			swingedStep: false,
			queue: []
		};
		let synced = false;

		schedulerId = Tone.Transport.scheduleRepeat(function (time) {
			if (!synced) {
				syncLfos(songObj.synths, time);
				synced = true;
			}

			performSchedulerStep(schedulerData, songObj.synths, time, barCallback, songObj.playableLength + 1);
		}, "16n");
	}

	function scheduleLoop(steps) {
		let startPoint = songObj.arrangeStartPoint;
		let schedulerData = {
			stepIndex: 0,
			barIndex: startPoint,
			swingedStep: false,
			queue: []
		};
		let synced = false;

		schedulerId = Tone.Transport.scheduleRepeat(function (time) {
			if (!synced) {
				syncLfos(songObj.synths, time);
				synced = true;
			}

			if (schedulerData.stepIndex >= steps) {
				schedulerData.stepIndex = 0;
				schedulerData.barIndex = startPoint;
				schedulerData.queue = [];
				for (let i = 0; i < songObj.synths.length; i++)
					songObj.synths[i].triggerRelease(time);
			}

			performSchedulerStep(schedulerData, songObj.synths, time, barCallback, songObj.song.length);
		}, "16n");
	}

	function performSchedulerStep(data, synths, time, realtimeBarCallback, stopPoint) {
		if (data.stepIndex % songObj.barSteps == 0) {
			if (data.barIndex >= stopPoint) {

				if (realtimeBarCallback) {
					console.log("Song END");
					stop();
					if (onInnerStopCallback) {
						onInnerStopCallback();
						onInnerStopCallback = null;
					}
				}

				return;
			}

			if (realtimeBarCallback)
				scheduleCall(realtimeBarCallback, data.barIndex, time);

			for (let i = 0; i < songObj.song[data.barIndex].length; i++) {
				if (songObj.song[data.barIndex][i])
					data.queue.push({ pattern: i, index: 0 });
			}

			data.barIndex++;
			data.swingedStep = false;
		}

		for (let i = 0; i < data.queue.length; i++) {
			let stepIndex = data.queue[i].index;
			let pind = data.queue[i].pattern;
			let pattern = songObj.patterns[pind];

			playPatternStep(stepIndex, pattern, synths, time, data.swingedStep);
			data.queue[i].index++;
		}

		for (let i = data.queue.length - 1; i >= 0; i--) {
			if (songObj.patterns[data.queue[i].pattern].length <= data.queue[i].index)
				data.queue.splice(i, 1);
		}

		data.stepIndex++;
		data.swingedStep = !data.swingedStep;
	}

	function playPatternStep(stepIndex, pattern, synths, time, isSwingedStep) {
		for (let j = 0; j < pattern.patternData.length; j++) {
			let notes = pattern.patternData[j].notes;
			let lengths = pattern.patternData[j].lengths;
			let note = notes[stepIndex];
			let volume = pattern.patternData[j].volumes[stepIndex];
			let synthIndex = pattern.patternData[j].synthIndex;

			let filterF = pattern.patternData[j].filtF[stepIndex];
			let filterQ = pattern.patternData[j].filtQ[stepIndex];
			let fxWet = pattern.patternData[j].fxWet[stepIndex];

			if (synthIndex !== null) {
				let synth = synths[synthIndex];

				let attackTime = time;
				let lenCoef = lengths[stepIndex] / 100;
				let stepLen = (60 / songObj.bpm) / 4 - 0.001;
				let stopTime = time + lenCoef * stepLen;

				let automated = true;
				for (let k = 0; k < j; k++)
					if (pattern.patternData[k].synthIndex === synthIndex) {
						automated = false;
						break;
					}
				if (automated) {
					synth.filterSweep(filterF, filterQ, time, stepLen);
					synth.fxSweep(fxWet, time, stepLen);
				}

				if (!note)
					continue;

				if (songObj.swing && isSwingedStep) {
					attackTime = time + stepLen * songObj.swing / 200;
					stopTime = Math.min(attackTime + lenCoef * stepLen, time + stepLen);
				}

				if (stepIndex > 0 && lengths[stepIndex - 1] >= 100)
					synth.glideTo(note, volume, time, stepLen, notes[stepIndex - 1])
				else
					synth.triggerAttack(note, volume, attackTime, stepLen);

				if (lengths[stepIndex] < 100 || stepIndex == pattern.length - 1 || !notes[stepIndex + 1])
					synth.triggerRelease(stopTime, note);
			}
		}
	}
}