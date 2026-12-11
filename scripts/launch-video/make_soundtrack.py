import subprocess
from pathlib import Path

import numpy as np
from scipy.io import wavfile
from scipy.signal import fftconvolve, butter, lfilter

ROOT = Path(__file__).resolve().parent
SR = 48000
DUR = 30.0
N = int(SR * DUR)
rng = np.random.default_rng(23)

L = np.zeros(N)
R = np.zeros(N)


def add(sig, start, pan=0.0, gain=1.0):
    i = int(start * SR)
    if i >= N:
        return
    n = min(len(sig), N - i)
    ang = (pan + 1) * np.pi / 4
    L[i:i + n] += sig[:n] * gain * np.cos(ang)
    R[i:i + n] += sig[:n] * gain * np.sin(ang)


def env(n, attack, release, curve=0.8):
    e = np.ones(n)
    a = max(1, min(int(attack * SR), n))
    r = max(1, min(int(release * SR), n))
    e[:a] = np.linspace(0, 1, a) ** curve
    e[-r:] *= np.linspace(1, 0, r) ** 1.2
    return e


def pad_tone(freq, dur, amp, attack=0.8, release=0.95):
    n = int(dur * SR)
    t = np.arange(n) / SR
    sig = (
        np.sin(2 * np.pi * freq * t)
        + 0.34 * np.sin(2 * np.pi * freq * 1.0015 * t + 0.5)
        + 0.18 * np.sin(2 * np.pi * freq * 2 * t + 0.9)
        + 0.05 * np.sin(2 * np.pi * freq * 3 * t + 1.4)
    )
    return sig * env(n, attack, release, 0.75) * amp


def bass_tone(freq, dur, amp):
    n = int(dur * SR)
    t = np.arange(n) / SR
    sig = np.sin(2 * np.pi * freq * t) + 0.14 * np.sin(2 * np.pi * freq * 2 * t)
    return sig * env(n, 0.28, 0.75, 0.65) * amp


def pluck(freq, dur, amp, bright=0.26):
    n = int(dur * SR)
    t = np.arange(n) / SR
    sig = (
        np.sin(2 * np.pi * freq * t)
        + bright * np.sin(2 * np.pi * freq * 2.002 * t)
        + 0.07 * np.sin(2 * np.pi * freq * 3.004 * t)
    )
    e = np.exp(-t * (4.2 / dur))
    a = max(1, int(0.004 * SR))
    e[:a] *= np.linspace(0, 1, a)
    return sig * e * amp


def bell(freq, dur, amp):
    n = int(dur * SR)
    t = np.arange(n) / SR
    parts = ((1.0, 1.0), (2.01, 0.32), (3.02, 0.12), (4.98, 0.05))
    sig = sum(h * np.sin(2 * np.pi * freq * m * t) for m, h in parts)
    return sig * np.exp(-t * (2.6 / dur)) * amp


def tap(amp=0.06):
    n = int(0.11 * SR)
    t = np.arange(n) / SR
    body = np.sin(2 * np.pi * 185 * t) * np.exp(-t * 52)
    noise = np.diff(rng.standard_normal(n), prepend=0) * np.exp(-t * 150)
    return (body + noise * 0.5) * amp


def shaker(amp=0.016):
    n = int(0.045 * SR)
    t = np.arange(n) / SR
    noise = np.diff(rng.standard_normal(n), prepend=0)
    return noise * np.exp(-t * 90) * amp


def tick(freq=1900, amp=0.022):
    n = int(0.028 * SR)
    t = np.arange(n) / SR
    return np.sin(2 * np.pi * freq * t) * np.exp(-t * 150) * amp


def riser(dur, f0, f1, amp):
    n = int(dur * SR)
    t = np.arange(n) / SR
    f = f0 * (f1 / f0) ** (t / dur)
    tone = np.sin(2 * np.pi * np.cumsum(f) / SR)
    air = np.diff(rng.standard_normal(n), prepend=0)
    air = np.convolve(air, np.ones(10) / 10, mode="same")
    mix = tone * 0.42 + air * 0.58
    e = np.sin(np.pi * np.clip(t / dur, 0, 1)) ** 1.35
    return mix * e * amp


NOTE = {
    "E3": 164.81, "C#3": 138.59, "A2": 110.00, "B2": 123.47,
    "E4": 329.63, "G#4": 415.30, "B4": 493.88, "D#5": 622.25,
    "F#5": 739.99, "C#4": 277.18, "A3": 220.00, "B3": 246.94,
    "F#4": 369.99, "A4": 440.00, "C#5": 554.37, "E5": 659.25,
    "G#5": 830.61, "B5": 987.77, "D#6": 1244.51, "E6": 1318.51,
    "F#6": 1479.98, "G#6": 1661.22, "A6": 1760.00, "B6": 1975.53,
}

chords = [
    (0.0, 2.4, ["E4", "G#4", "B4", "D#5", "F#5"], "E3"),
    (2.4, 2.4, ["C#4", "E4", "G#4", "B4", "D#5"], "C#3"),
    (4.8, 2.4, ["A3", "C#4", "E4", "G#4", "B4"], "A2"),
    (7.2, 2.4, ["B3", "E4", "F#4", "A4", "C#5"], "B2"),
    (9.6, 2.4, ["E4", "G#4", "B4", "D#5", "F#5"], "E3"),
    (12.0, 2.4, ["C#4", "E4", "G#4", "B4", "D#5"], "C#3"),
    (14.4, 2.4, ["A3", "C#4", "E4", "G#4", "B4"], "A2"),
    (16.8, 2.4, ["B3", "E4", "F#4", "A4", "C#5"], "B2"),
    (19.2, 2.4, ["E4", "G#4", "B4", "D#5", "F#5"], "E3"),
    (21.6, 2.4, ["A3", "C#4", "E4", "G#4", "B4"], "A2"),
    (24.0, 6.0, ["E4", "G#4", "B4", "D#5", "F#5"], "E3"),
]

pans = [-0.34, 0.28, -0.12, 0.38, -0.26]

for idx, (start, dur, notes, bass) in enumerate(chords):
    tail = 0.9 if idx < len(chords) - 1 else 2.2
    attack = 1.0 if idx == 0 else 0.75
    for j, name in enumerate(notes):
        add(pad_tone(NOTE[name], dur + tail, 0.024, attack, 0.95), start, pans[j])
        if j >= 3:
            add(pad_tone(NOTE[name] * 2, dur + tail, 0.0025, attack + 0.2, 1.1), start, -pans[j])
    add(bass_tone(NOTE[bass], dur + 0.35, 0.036), start, 0.0)

for t, name in ((0.35, "E5"), (2.45, "B4"), (4.85, "G#5"), (7.2, "B5"), (9.6, "E5")):
    add(pluck(NOTE[name], 1.7, 0.026, 0.2), t, 0.16)

for t in np.arange(7.2, 21.6, 1.2):
    add(tap(0.062), t, 0.0)
    add(shaker(0.014), t + 0.3, 0.2)
    add(shaker(0.01), t + 0.9, -0.2)

def chord_at(t):
    for start, dur, notes, bass in chords:
        if start <= t < start + dur:
            return notes
    return chords[-1][2]

pattern = [0, 2, 4, 1, 3, 4, 2, 1]
for k, t in enumerate(np.arange(12.0, 21.6, 0.3)):
    names = chord_at(t)
    name = names[pattern[k % len(pattern)] % len(names)]
    add(pluck(NOTE[name] * 2, 0.48, 0.015, 0.3), t, 0.3 if k % 2 == 0 else -0.3)

for k, t in enumerate((8.38, 8.93, 9.48, 10.03)):
    add(tick(1900, 0.022), t, 0.18)
    add(tick(2500, 0.008), t + 0.008, -0.18)

for k, t in enumerate((12.85, 14.05, 15.25, 16.45, 17.65)):
    add(pluck(NOTE[["E5", "G#5", "B5", "E6", "B5"][k]], 0.58, 0.018, 0.3), t, -0.14)

build = ["E5", "F#5", "G#5", "B5", "C#5", "E6", "F#6", "G#6"]
for k, name in enumerate(build):
    add(pluck(NOTE[name], 0.4, 0.014, 0.32), 18.7 + k * 0.15, 0.14 if k % 2 else -0.14)

add(tick(2100, 0.028), 5.8, 0.0)
add(tick(2800, 0.01), 5.81, 0.0)

add(riser(0.5, 300, 3400, 0.035), 6.95, 0.0)
add(riser(0.75, 220, 4800, 0.035), 22.45, 0.0)

add(bell(NOTE["E6"], 2.4, 0.017), 24.0, 0.12)
add(bell(NOTE["B5"], 2.0, 0.011), 24.2, -0.16)
add(pluck(NOTE["E5"], 1.4, 0.015, 0.2), 24.0, -0.1)

for k, name in enumerate(("E5", "G#5", "B5")):
    add(pluck(NOTE[name], 0.7, 0.014, 0.3), 26.2 + k * 0.09, -0.1 + k * 0.1)

add(bell(NOTE["E6"], 1.4, 0.012), 28.3, 0.0)

for seed, key in ((31, "L"), (32, "R")):
    ir_rng = np.random.default_rng(seed)
    n_ir = int(1.1 * SR)
    t_ir = np.arange(n_ir) / SR
    ir = ir_rng.standard_normal(n_ir) * np.exp(-t_ir * 4.2)
    b, a = butter(1, 0.28)
    ir = lfilter(b, a, ir)
    ir[: int(0.016 * SR)] = 0
    ir /= np.sqrt(np.sum(ir ** 2))
    if key == "L":
        wet_l = fftconvolve(L, ir)[:N]
    else:
        wet_r = fftconvolve(R, ir)[:N]

L = L * 0.92 + wet_l * 0.14
R = R * 0.92 + wet_r * 0.14

b, a = butter(2, 80, btype="highpass", fs=SR)
L = lfilter(b, a, L)
R = lfilter(b, a, R)

fade_in = int(0.06 * SR)
L[:fade_in] *= np.linspace(0, 1, fade_in)
R[:fade_in] *= np.linspace(0, 1, fade_in)

fade_out = int(1.3 * SR)
L[-fade_out:] *= np.linspace(1, 0, fade_out) ** 1.2
R[-fade_out:] *= np.linspace(1, 0, fade_out) ** 1.2

peak = max(np.max(np.abs(L)), np.max(np.abs(R)))
L = L / peak * 0.82
R = R / peak * 0.82

stereo = np.stack([L, R], axis=1)
raw = ROOT / "soundtrack-raw.wav"
final = ROOT / "soundtrack.wav"
wavfile.write(raw, SR, (stereo * 32767).astype(np.int16))
print("wrote", raw, stereo.shape, "peak", peak)

subprocess.run(
    [
        "ffmpeg", "-y", "-i", str(raw),
        "-af", "highpass=f=75,lowshelf=f=150:g=-2,treble=g=1.5:f=9000,loudnorm=I=-17:TP=-2:LRA=11",
        "-ar", "48000", "-c:a", "pcm_s16le", str(final),
    ],
    check=True,
)
print("wrote", final)
