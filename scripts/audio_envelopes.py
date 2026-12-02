# 120Hz audio envelopes + BPM/beat phase + vocal map for choreography.
# Usage: python -I scripts/audio_envelopes.py assets/edit.wav assets/edit_envelopes.json <durationSec>
# Install: pip install numpy scipy
import sys, json, numpy as np
from scipy.io import wavfile
from scipy.signal import butter, sosfiltfilt

sr, x = wavfile.read(sys.argv[1]); x = x.astype(np.float32) / 32768.0
mono = x.mean(1) if x.ndim > 1 else x
FPS = 120; dur = float(sys.argv[3]); N = int(round(dur * FPS)); hop = sr / FPS

def band(sig, lo, hi):
    if lo is None: sos = butter(4, hi, 'low', fs=sr, output='sos')
    elif hi is None: sos = butter(4, lo, 'high', fs=sr, output='sos')
    else: sos = butter(4, [lo, hi], 'band', fs=sr, output='sos')
    return sosfiltfilt(sos, sig)

def env(sig, win=0.03):
    w = int(sr * win); sq = np.concatenate([[0], np.cumsum(sig.astype(np.float64) ** 2)])
    out = np.zeros(N)
    for f in range(N):
        c = int(f * hop); a = max(0, c - w // 2); b = min(len(sig), c + w // 2)
        out[f] = np.sqrt((sq[b] - sq[a]) / max(1, b - a))
    return out

def norm(v, p=98):
    m = np.percentile(v, p); return np.clip(v / (m + 1e-9), 0, 1)

rms = env(mono); bass = env(band(mono, None, 150)); voc = env(band(mono, 300, 3400))
on_low = np.maximum(0, np.diff(np.log(env(band(mono, None, 150), 0.02) + 1e-4), prepend=0))
on_all = np.maximum(0, np.diff(np.log(rms + 1e-4), prepend=0))
onset = norm(on_all, 99.5)
k = norm(on_low, 99.3); kick = np.zeros(N); acc = 0
for i in range(N):
    acc = max(k[i], acc * 0.93); kick[i] = acc

o = onset - onset.mean(); ac = np.correlate(o, o, 'full')[N - 1:]
lags = np.arange(N); bpms = 60 * FPS / np.maximum(lags, 1)
mask = (bpms > 60) & (bpms < 160); best = lags[mask][np.argmax(ac[mask])]; bpm = 60 * FPS / best
beat = FPS * 60 / bpm
scores = [sum(onset[int(round(p + j * beat))] for j in range(int((N - 1 - p) / beat))) for p in np.arange(0, beat, 1)]
phase = np.argmax(scores) / FPS

r = lambda a: [round(float(v), 4) for v in a]
out = dict(fps=FPS, duration=dur, totalFrames=N, bpm=round(float(bpm), 2), beatPhase=round(float(phase), 4),
           kick_120hz=r(kick), vocal_120hz=r(norm(voc)), rms_120hz=r(norm(rms)), rms=r(norm(rms)),
           bass=r(norm(bass)), onset=r(onset))
json.dump(out, open(sys.argv[2], 'w'), separators=(',', ':'))
print('bpm', out['bpm'], 'phase', out['beatPhase'])
vv = norm(voc)
for s in range(int(dur * 10)):
    if s % 10 == 0: print()
    print(f"{s/10:5.1f}:{int(vv[s*12:(s+1)*12].mean()*9)}", end=' ')
print()
idx = np.argsort(onset)[::-1]; peaks = []
for i in idx:
    if all(abs(i - p) > 30 for p in peaks): peaks.append(i)
    if len(peaks) >= 30: break
print('onset peaks', sorted(round(p / FPS, 2) for p in peaks))
rr = norm(rms)
print('rms per second', [round(float(rr[s*120:(s+1)*120].mean()), 2) for s in range(int(dur))])
