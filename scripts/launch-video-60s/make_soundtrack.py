import subprocess
from pathlib import Path

import numpy as np
from scipy.io import wavfile
from scipy.signal import fftconvolve, butter, lfilter

ROOT = Path(__file__).resolve().parent
SR = 48000
DUR = 60.0
N = int(SR * DUR)
rng = np.random.default_rng(41)

pad_l = np.zeros(N)
pad_r = np.zeros(N)
bass_l = np.zeros(N)
bass_r = np.zeros(N)
arp_l = np.zeros(N)
arp_r = np.zeros(N)
lead_l = np.zeros(N)
lead_r = np.zeros(N)
drum_l = np.zeros(N)
drum_r = np.zeros(N)
fx_l = np.zeros(N)
fx_r = np.zeros(N)


def add_pair(left, right, sig, start, pan=0.0, gain=1.0):
    i = int(start * SR)
    if i >= N:
        return
    n = min(len(sig), N - i)
    ang = (pan + 1) * np.pi / 4
    left[i:i + n] += sig[:n] * gain * np.cos(ang)
    right[i:i + n] += sig[:n] * gain * np.sin(ang)


def env(n, attack, release, curve=0.8):
    e = np.ones(n)
    a = max(1, min(int(attack * SR), n))
    r = max(1, min(int(release * SR), n))
    e[:a] = np.linspace(0, 1, a) ** curve
    e[-r:] *= np.linspace(1, 0, r) ** 1.15
    return e


def saw_sig(freq, n, harmonics=8):
    t = np.arange(n) / SR
    sig = np.zeros(n)
    for k in range(1, harmonics + 1):
        sig += np.sin(2 * np.pi * freq * k * t + 0.21 * k) / k
    return sig


def pad_tone(freq, dur, amp, attack=0.45, release=0.7):
    n = int(dur * SR)
    t = np.arange(n) / SR
    sig = (
        saw_sig(freq, n, 6)
        + 0.45 * saw_sig(freq * 1.004, n, 4)
        + 0.18 * np.sin(2 * np.pi * freq * 0.5 * t)
    )
    return sig * env(n, attack, release, 0.9) * amp


def string_tone(freq, dur, amp):
    n = int(dur * SR)
    t = np.arange(n) / SR
    sig = saw_sig(freq, n, 10) + 0.3 * np.sin(2 * np.pi * freq * 2 * t)
    return sig * env(n, 0.05, 0.5, 1.5) * amp


def bass_tone(freq, dur, amp, cutoff=380):
    n = int(dur * SR)
    t = np.arange(n) / SR
    sig = saw_sig(freq, n, 10) + 0.5 * np.sin(2 * np.pi * freq * t)
    b, a = butter(2, cutoff, btype="lowpass", fs=SR)
    sig = lfilter(b, a, sig)
    e = np.exp(-t * (5.2 / dur))
    a0 = max(1, int(0.004 * SR))
    e[:a0] *= np.linspace(0, 1, a0)
    return sig * e * amp


def pluck(freq, dur, amp, bright=0.35):
    n = int(dur * SR)
    t = np.arange(n) / SR
    sig = (
        np.sin(2 * np.pi * freq * t)
        + bright * np.sin(2 * np.pi * freq * 2.002 * t)
        + 0.12 * np.sin(2 * np.pi * freq * 3.004 * t)
    )
    e = np.exp(-t * (5.0 / dur))
    a0 = max(1, int(0.003 * SR))
    e[:a0] *= np.linspace(0, 1, a0)
    return sig * e * amp


def lead_tone(freq, dur, amp):
    n = int(dur * SR)
    t = np.arange(n) / SR
    vib = 1 + 0.0025 * np.sin(2 * np.pi * 5.2 * t)
    sig = saw_sig(freq * vib, n, 7)
    b, a = butter(2, 3200, btype="lowpass", fs=SR)
    sig = lfilter(b, a, sig)
    e = env(n, 0.012, 0.09, 0.8)
    return sig * e * amp


def bell(freq, dur, amp):
    n = int(dur * SR)
    t = np.arange(n) / SR
    parts = ((1.0, 1.0), (2.01, 0.34), (3.02, 0.14), (4.98, 0.06))
    sig = sum(h * np.sin(2 * np.pi * freq * m * t) for m, h in parts)
    return sig * np.exp(-t * (2.9 / dur)) * amp


def kick(amp=0.28):
    n = int(0.3 * SR)
    t = np.arange(n) / SR
    f = 42 + 78 * np.exp(-t * 24)
    phase = 2 * np.pi * np.cumsum(f) / SR
    body = np.sin(phase) * np.exp(-t * 10)
    click = rng.standard_normal(n) * np.exp(-t * 260) * 0.1
    return (body + click) * amp


def clap(amp=0.16):
    n = int(0.19 * SR)
    t = np.arange(n) / SR
    sig = np.zeros(n)
    for d in (0.0, 0.018, 0.036):
        idx = int(d * SR)
        m = n - idx
        burst = rng.standard_normal(m) * np.exp(-np.arange(m) / SR * 55)
        sig[idx:] += burst
    b, a = butter(2, [900, 4200], btype="bandpass", fs=SR)
    sig = lfilter(b, a, sig)
    return sig * amp


def hat(amp=0.035, open_=False):
    n = int((0.12 if open_ else 0.045) * SR)
    t = np.arange(n) / SR
    noise = np.diff(rng.standard_normal(n), prepend=0)
    return noise * np.exp(-t * (24 if open_ else 90)) * amp


def shaker(amp=0.015):
    n = int(0.05 * SR)
    t = np.arange(n) / SR
    noise = np.diff(rng.standard_normal(n), prepend=0)
    return noise * np.exp(-t * 80) * amp


def snare(amp=0.09):
    n = int(0.18 * SR)
    t = np.arange(n) / SR
    noise = np.diff(rng.standard_normal(n), prepend=0)
    b, a = butter(2, [1200, 6000], btype="bandpass", fs=SR)
    noise = lfilter(b, a, noise)
    body = np.sin(2 * np.pi * 185 * t) * np.exp(-t * 25) * 0.45
    return (noise + body) * amp


def crash(amp=0.09):
    n = int(1.8 * SR)
    t = np.arange(n) / SR
    noise = rng.standard_normal(n)
    b, a = butter(1, 3500, btype="highpass", fs=SR)
    noise = lfilter(b, a, noise)
    return noise * np.exp(-t * 3.0) * amp


def riser(dur, f0, f1, amp):
    n = int(dur * SR)
    t = np.arange(n) / SR
    f = f0 * (f1 / f0) ** (t / dur)
    tone = np.sin(2 * np.pi * np.cumsum(f) / SR)
    air = np.diff(rng.standard_normal(n), prepend=0)
    air = np.convolve(air, np.ones(8) / 8, mode="same")
    mix = tone * 0.35 + air * 0.65
    e = np.sin(np.pi * np.clip(t / dur, 0, 1)) ** 1.2
    return mix * e * amp


NOTE = {
    "E2": 82.41, "C#2": 69.30, "A1": 55.00, "B1": 61.74,
    "E3": 164.81, "C#3": 138.59, "A2": 110.00, "B2": 123.47,
    "E4": 329.63, "G#4": 415.30, "B4": 493.88, "D#5": 622.25,
    "F#5": 739.99, "C#4": 277.18, "A3": 220.00, "B3": 246.94,
    "F#4": 369.99, "A4": 440.00, "C#5": 554.37, "E5": 659.25,
    "G#5": 830.61, "B5": 987.77, "D#6": 1244.51, "E6": 1318.51,
    "F#6": 1479.98, "G#6": 1661.22, "A6": 1760.00, "B6": 1975.53,
}

chords = [
    (0, ["E4", "G#4", "B4", "D#5", "F#5"], "E3"),
    (2, ["C#4", "E4", "G#4", "B4", "D#5"], "C#3"),
    (4, ["A3", "C#4", "E4", "G#4", "B4"], "A2"),
    (6, ["B3", "E4", "F#4", "A4", "C#5"], "B2"),
]

pans = [-0.36, 0.28, -0.12, 0.4, -0.26]

for bar in range(30):
    start = bar * 2.0
    notes, bass = chords[bar % 4][1], chords[bar % 4][2]
    for j, name in enumerate(notes):
        dur = 2.25 if bar < 27 else 2.4
        add_pair(pad_l, pad_r, pad_tone(NOTE[name], dur, 0.017, 0.45, 0.7), start, pans[j])
        if j >= 3:
            add_pair(pad_l, pad_r, pad_tone(NOTE[name] * 2, dur, 0.0022, 0.6, 0.8), start, -pans[j])
    if 16 <= bar < 20 or 24 <= bar < 27:
        for name in notes:
            add_pair(pad_l, pad_r, string_tone(NOTE[name], 2.0, 0.008), start, -pans[notes.index(name)])

for t in (0.45, 2.45, 4.45, 6.45):
    add_pair(fx_l, fx_r, bell(NOTE[["E5", "B4", "G#5", "B5"][int(t // 2)]], 2.4, 0.02), t, 0.1)

arp_names = ["E4", "G#4", "B4", "D#5", "F#5", "B4", "G#4", "D#5"]
for k, t in enumerate(np.arange(8.0, 48.0, 0.25)):
    bar = int(t // 2.0)
    name = arp_names[k % len(arp_names)]
    gain = 0.011 + 0.003 * min(1, (t - 8) / 24)
    if t >= 40:
        gain = 0.012 * (1 - (t - 40) / 9)
    add_pair(arp_l, arp_r, pluck(NOTE[name] * 2, 0.32, gain, 0.35), t, 0.3 if k % 2 else -0.3)

for k, t in enumerate(np.arange(8.0, 54.0, 0.25)):
    bar = int(t // 2.0)
    root = chords[bar % 4][2]
    gain = 0.075 if t < 40 else (0.045 if t < 48 else 0.085)
    if t >= 54:
        gain = 0
    add_pair(bass_l, bass_r, bass_tone(NOTE[root], 0.24, gain, 400), t, 0.0)

lead_bars = [
    ("E5", "G#5", "B5", "G#5"),
    ("F#5", "E5", "D#5", "B4"),
    ("E5", "G#5", "B5", "D#6"),
    ("C#5", "E5", "G#5", "B5"),
]
for bar in range(8, 20):
    start = bar * 2.0
    motif = lead_bars[bar % 4]
    for j, name in enumerate(motif):
        t = start + j * 0.5
        add_pair(lead_l, lead_r, lead_tone(NOTE[name], 0.36, 0.017), t, 0.12 if j % 2 else -0.12)
for bar, motif in [(24, ("E5", "G#5", "B5", "D#6")), (25, ("B5", "G#5", "F#5", "D#6"))]:
    for j, name in enumerate(motif):
        add_pair(lead_l, lead_r, lead_tone(NOTE[name], 0.38, 0.022), bar * 2.0 + j * 0.5, 0.1 if j % 2 else -0.1)

kick_times = []
for t in np.arange(8.0, 40.0, 0.5):
    kick_times.append(t)
for t in np.arange(40.0, 44.0, 1.0):
    kick_times.append(t)
for t in np.arange(48.0, 54.0, 0.5):
    kick_times.append(t)

for t in kick_times:
    add_pair(drum_l, drum_r, kick(0.24), t, 0.0)

for t in np.arange(16.0, 40.0, 1.0):
    add_pair(drum_l, drum_r, clap(0.14), t, 0.08)
for t in np.arange(48.0, 54.0, 1.0):
    add_pair(drum_l, drum_r, clap(0.15), t, 0.08)

for k, t in enumerate(np.arange(8.0, 54.0, 0.5)):
    add_pair(drum_l, drum_r, hat(0.026 if t < 24 else 0.032), t, 0.2 if k % 2 else -0.2)
    if t >= 24 and t < 40:
        add_pair(drum_l, drum_r, hat(0.018, True), t + 0.25, -0.25)

for t in np.arange(16.0, 40.0, 0.25):
    add_pair(drum_l, drum_r, shaker(0.012), t, 0.25 if int(t * 4) % 2 else -0.25)
for t in np.arange(48.0, 54.0, 0.25):
    add_pair(drum_l, drum_r, shaker(0.014), t, 0.25 if int(t * 4) % 2 else -0.25)

for t in np.arange(44.0, 48.0, 0.25):
    add_pair(drum_l, drum_r, snare(0.02 + 0.05 * (t - 44) / 4), t, 0.0)

add_pair(fx_l, fx_r, riser(4.0, 180, 9000, 0.05), 44.0, 0.0)
add_pair(fx_l, fx_r, riser(1.6, 300, 5000, 0.04), 6.4, 0.0)
add_pair(fx_l, fx_r, crash(0.075), 48.0, 0.0)
add_pair(fx_l, fx_r, kick(0.14), 48.0, 0.0)

for t, name, gain in [(54.2, "E6", 0.02), (54.7, "B5", 0.014), (56.2, "E6", 0.016), (58.2, "B6", 0.01)]:
    add_pair(fx_l, fx_r, bell(NOTE[name], 3.0, gain), t, 0.12 if name != "E6" else -0.08)

add_pair(bass_l, bass_r, bass_tone(NOTE["E3"], 4.0, 0.035, 300), 54.0, 0.0)

duck = np.ones(N)
for t in kick_times:
    i = int(t * SR)
    n = min(int(0.28 * SR), N - i)
    tt = np.arange(n) / SR
    shape = 1 - 0.32 * np.exp(-tt * 15)
    duck[i:i + n] = np.minimum(duck[i:i + n], shape)

pad_l *= duck
pad_r *= duck
bass_l *= duck
bass_r *= duck
arp_l *= duck
arp_r *= duck
lead_l *= duck
lead_r *= duck

L = pad_l + bass_l + arp_l + lead_l + drum_l + fx_l
R = pad_r + bass_r + arp_r + lead_r + drum_r + fx_r

for seed, key in ((71, "L"), (72, "R")):
    ir_rng = np.random.default_rng(seed)
    n_ir = int(1.5 * SR)
    t_ir = np.arange(n_ir) / SR
    ir = ir_rng.standard_normal(n_ir) * np.exp(-t_ir * 3.3)
    b, a = butter(1, 0.24)
    ir = lfilter(b, a, ir)
    ir[: int(0.018 * SR)] = 0
    ir /= np.sqrt(np.sum(ir ** 2))
    if key == "L":
        wet_l = fftconvolve(L, ir)[:N]
    else:
        wet_r = fftconvolve(R, ir)[:N]

L = L * 0.9 + wet_l * 0.16
R = R * 0.9 + wet_r * 0.16

b, a = butter(2, 35, btype="highpass", fs=SR)
L = lfilter(b, a, L)
R = lfilter(b, a, R)

fade_in = int(0.05 * SR)
L[:fade_in] *= np.linspace(0, 1, fade_in)
R[:fade_in] *= np.linspace(0, 1, fade_in)

fade_out = int(1.6 * SR)
L[-fade_out:] *= np.linspace(1, 0, fade_out) ** 1.2
R[-fade_out:] *= np.linspace(1, 0, fade_out) ** 1.2

peak = max(np.max(np.abs(L)), np.max(np.abs(R)))
L = L / peak * 0.9
R = R / peak * 0.9

stereo = np.stack([L, R], axis=1)
raw = ROOT / "soundtrack-raw.wav"
final = ROOT / "soundtrack.wav"
wavfile.write(raw, SR, (stereo * 32767).astype(np.int16))
print("wrote", raw, stereo.shape, "peak", peak)

subprocess.run(
    [
        "ffmpeg", "-y", "-i", str(raw),
        "-af", "highpass=f=35,lowshelf=f=160:g=-1.5,treble=g=1.5:f=4000,treble=g=1.5:f=10000,loudnorm=I=-15:TP=-1.5:LRA=11",
        "-ar", "48000", "-c:a", "pcm_s16le", str(final),
    ],
    check=True,
)
print("wrote", final)
