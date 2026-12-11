import subprocess
from pathlib import Path

import numpy as np
from scipy.io import wavfile
from scipy.signal import fftconvolve, butter, lfilter

ROOT = Path(__file__).resolve().parent
SR = 48000
BPM = 120
BEAT = 60.0 / BPM
BAR = BEAT * 4
DUR = 52.0
N = int(SR * DUR)
rng = np.random.default_rng(20261029)

pad_l = np.zeros(N)
pad_r = np.zeros(N)
str_l = np.zeros(N)
str_r = np.zeros(N)
bass_l = np.zeros(N)
bass_r = np.zeros(N)
arp_l = np.zeros(N)
arp_r = np.zeros(N)
lead_l = np.zeros(N)
lead_r = np.zeros(N)
piano_l = np.zeros(N)
piano_r = np.zeros(N)
bell_l = np.zeros(N)
bell_r = np.zeros(N)
drum_l = np.zeros(N)
drum_r = np.zeros(N)
fx_l = np.zeros(N)
fx_r = np.zeros(N)


def midi(n):
    return 440.0 * (2.0 ** ((n - 69) / 12.0))


def add(L, R, sig, start, pan=0.0, gain=1.0):
    i = int(round(start * SR))
    if i >= N or i < 0:
        return
    n = min(len(sig), N - i)
    ang = (pan + 1) * np.pi / 4
    L[i:i + n] += sig[:n] * gain * np.cos(ang)
    R[i:i + n] += sig[:n] * gain * np.sin(ang)


def add_stereo(L, R, sigL, sigR, start, gain=1.0):
    i = int(round(start * SR))
    if i >= N or i < 0:
        return
    n = min(len(sigL), N - i)
    L[i:i + n] += sigL[:n] * gain
    R[i:i + n] += sigR[:n] * gain


def env(n, attack, release, curve=1.0):
    e = np.ones(n)
    a = max(1, min(int(attack * SR), n))
    r = max(1, min(int(release * SR), n))
    e[:a] = np.linspace(0, 1, a) ** curve
    e[-r:] *= np.linspace(1, 0, r) ** 1.15
    return e


def lowpass(sig, cutoff, order=2):
    b, a = butter(order, cutoff, btype="lowpass", fs=SR)
    return lfilter(b, a, sig)


def highpass(sig, cutoff, order=2):
    b, a = butter(order, cutoff, btype="highpass", fs=SR)
    return lfilter(b, a, sig)


def bandpass(sig, lo, hi, order=2):
    b, a = butter(order, [lo, hi], btype="bandpass", fs=SR)
    return lfilter(b, a, sig)


def chord_sig(freqs, n, detune=0.0, phase=0.0, harm=9):
    t = np.arange(n) / SR
    k = np.arange(1, harm + 1)
    f = np.array(freqs)[:, None] * (1.0 + detune)
    freqs_all = (f * k[None, :])[:, :, None]
    phases = (phase * k)[None, :, None]
    waves = np.sin(2 * np.pi * freqs_all * t[None, None, :] + phases)
    return (waves / k[None, :, None]).sum(axis=(0, 1))


def pad_pair(freqs, dur, attack, release, cutoff, amp, detune=0.004, harm=8):
    n = int(dur * SR)
    left = chord_sig(freqs, n, -detune, 0.0, harm)
    right = chord_sig(freqs, n, detune, 0.7, harm)
    left = lowpass(left, cutoff)
    right = lowpass(right, cutoff)
    e = env(n, attack, release, 0.85)
    left = left * e * amp
    right = right * e * amp
    return left, right


def string_pair(freqs, dur, amp, cutoff=3200):
    n = int(dur * SR)
    left = chord_sig(freqs, n, -0.003, 0.3, 7)
    right = chord_sig(freqs, n, 0.003, 1.1, 7)
    left = lowpass(left, cutoff)
    right = lowpass(right, cutoff)
    e = env(n, 0.28, 0.65, 1.2)
    return left * e * amp, right * e * amp


def bass_note(freq, dur, amp, cutoff=300, drive=0.4):
    n = int(dur * SR)
    t = np.arange(n) / SR
    saw = 2.0 * ((freq * t) % 1.0) - 1.0
    sig = 0.62 * saw + 0.7 * np.sin(2 * np.pi * freq * t) + 0.16 * np.sin(2 * np.pi * freq * 2 * t)
    sig = lowpass(sig, cutoff)
    sig = np.tanh(sig * (1.0 + drive)) / np.tanh(1.0 + drive)
    e = np.exp(-t * (4.2 / dur))
    a = max(1, int(0.004 * SR))
    e[:a] *= np.linspace(0, 1, a)
    return sig * e * amp


def pluck(freq, dur, amp, bright=0.32):
    n = int(dur * SR)
    t = np.arange(n) / SR
    sig = (
        np.sin(2 * np.pi * freq * t)
        + bright * np.sin(2 * np.pi * freq * 2.002 * t)
        + 0.13 * np.sin(2 * np.pi * freq * 3.006 * t)
        + 0.05 * np.sin(2 * np.pi * freq * 4.01 * t)
    )
    e = np.exp(-t * (5.5 / dur))
    a = max(1, int(0.003 * SR))
    e[:a] *= np.linspace(0, 1, a)
    return sig * e * amp


def lead_note(freq, dur, amp, cutoff=4200):
    n = int(dur * SR)
    t = np.arange(n) / SR
    vib = 1.0 + 0.0028 * np.sin(2 * np.pi * 5.4 * t)

    def voice(detune, phase):
        f = freq * (1.0 + detune) * vib
        ph = 2 * np.pi * np.cumsum(f) / SR + phase
        out = np.zeros(n)
        for k in range(1, 9):
            out += np.sin(ph * k + phase * k) / k
        return out

    sig = voice(-0.003, 0.0) + voice(0.004, 0.7) * 0.7
    sig = lowpass(sig, cutoff)
    e = env(n, 0.012, 0.10, 0.8)
    return sig * e * amp


def piano_note(freq, dur, amp):
    n = int(dur * SR)
    t = np.arange(n) / SR
    parts = ((1.0, 1.0), (2.0, 0.32), (3.01, 0.13), (4.02, 0.06), (5.03, 0.025))
    sig = sum(h * np.sin(2 * np.pi * freq * m * t) for m, h in parts)
    sig += 0.05 * np.sin(2 * np.pi * freq * 1.002 * t)
    e = np.exp(-t * (2.4 / dur))
    a = max(1, int(0.006 * SR))
    e[:a] *= np.linspace(0, 1, a)
    return sig * e * amp


def bell(freq, dur, amp):
    n = int(dur * SR)
    t = np.arange(n) / SR
    parts = ((1.0, 1.0), (2.01, 0.30), (3.03, 0.12), (4.98, 0.05), (6.9, 0.02))
    sig = sum(h * np.sin(2 * np.pi * freq * m * t) for m, h in parts)
    return sig * np.exp(-t * (2.1 / dur)) * amp


def kick(amp=0.28, tone=48, length=0.38):
    n = int(length * SR)
    t = np.arange(n) / SR
    f = tone * 0.75 + 120.0 * np.exp(-t * 26)
    phase = 2 * np.pi * np.cumsum(f) / SR
    body = np.sin(phase) * np.exp(-t * 8.5)
    click = rng.standard_normal(n) * np.exp(-t * 320) * 0.12
    return (body + click) * amp


def sub_boom(amp=0.5):
    n = int(1.1 * SR)
    t = np.arange(n) / SR
    f = 28 + 58 * np.exp(-t * 9)
    phase = 2 * np.pi * np.cumsum(f) / SR
    return np.sin(phase) * np.exp(-t * 2.7) * amp


def clap(amp=0.15):
    n = int(0.23 * SR)
    t = np.arange(n) / SR
    sig = np.zeros(n)
    for d in (0.0, 0.017, 0.034):
        idx = int(d * SR)
        m = n - idx
        burst = rng.standard_normal(m) * np.exp(-np.arange(m) / SR * 52)
        sig[idx:] += burst
    sig = bandpass(sig, 900, 4600)
    return sig * amp


def snare(amp=0.10, tone=190):
    n = int(0.20 * SR)
    t = np.arange(n) / SR
    noise = bandpass(rng.standard_normal(n), 1300, 7200)
    body = np.sin(2 * np.pi * tone * t) * np.exp(-t * 28) * 0.45
    return (noise + body) * amp


def hat(amp=0.035, open_=False):
    n = int((0.20 if open_ else 0.055) * SR)
    t = np.arange(n) / SR
    noise = highpass(rng.standard_normal(n), 7200)
    return noise * np.exp(-t * (17 if open_ else 90)) * amp


def shaker(amp=0.017):
    n = int(0.07 * SR)
    t = np.arange(n) / SR
    noise = bandpass(rng.standard_normal(n), 4500, 11000)
    return noise * np.exp(-t * 65) * amp


def tom(freq, amp=0.12):
    n = int(0.55 * SR)
    t = np.arange(n) / SR
    f = freq * 0.72 + freq * 0.9 * np.exp(-t * 12)
    phase = 2 * np.pi * np.cumsum(f) / SR
    return np.sin(phase) * np.exp(-t * 5.5) * amp


def crash(amp=0.10):
    n = int(2.4 * SR)
    t = np.arange(n) / SR
    noise = highpass(rng.standard_normal(n), 3200, 1)
    return noise * np.exp(-t * 2.4) * amp


def riser(dur, f0, f1, amp):
    n = int(dur * SR)
    t = np.arange(n) / SR
    f = f0 * (f1 / f0) ** (t / dur)
    tone = np.sin(2 * np.pi * np.cumsum(f) / SR) * 0.3
    air = highpass(rng.standard_normal(n), 1200)
    air = lowpass(air, 9000)
    mix = tone + air * 0.75
    e = np.linspace(0, 1, n) ** 1.6
    return mix * e * amp


def reverse_swell(dur, amp):
    n = int(dur * SR)
    noise = bandpass(rng.standard_normal(n), 500, 7000)
    e = np.linspace(0, 1, n) ** 2.2
    return noise * e * amp


def impact():
    sub = sub_boom(0.5)
    noise = rng.standard_normal(int(0.16 * SR)) * np.exp(-np.arange(int(0.16 * SR)) / SR * 22) * 0.18
    noise = highpass(noise, 1500)
    sig = np.zeros(max(len(sub), len(noise)))
    sig[:len(sub)] += sub
    sig[:len(noise)] += noise
    return sig


CHORDS = {
    "E": [52, 59, 64, 71],
    "B": [47, 54, 59, 66],
    "C#m": [49, 56, 61, 68],
    "A": [45, 52, 57, 64],
}
BASS_ROOT = {"E": 40, "B": 35, "C#m": 37, "A": 33}
PROG = ["E", "B", "C#m", "A"]
CHORD_AT = []
for bar in range(26):
    name = PROG[bar % 4]
    if bar == 22:
        name = "A"
    if bar == 23:
        name = "E"
    if bar == 24:
        name = "B"
    if bar == 25:
        name = "E"
    CHORD_AT.append(name)


def chord_freqs(name, octave=0):
    return [midi(n + octave * 12) for n in CHORDS[name]]


for bar in range(26):
    start = bar * BAR
    name = CHORD_AT[bar]
    freqs = chord_freqs(name)
    if start < 8:
        attack, release, cutoff, amp = 0.65, 0.9, 950, 0.024
    elif start < 24:
        attack, release, cutoff, amp = 0.045, 0.42, 3300, 0.019
    elif start < 36:
        attack, release, cutoff, amp = 0.05, 0.45, 5200, 0.021
    elif start < 40:
        attack, release, cutoff, amp = 0.06, 0.35, 2600, 0.020
    elif start < 44:
        attack, release, cutoff, amp = 0.02, 0.5, 7000, 0.030
    else:
        attack, release, cutoff, amp = 0.45, 1.5, 2400, 0.028
    left, right = pad_pair(freqs, BAR + 0.15, attack, release, cutoff, amp)
    add_stereo(pad_l, pad_r, left, right, start)

    if 14 <= start < 36:
        s_amp = 0.010 if start < 30 else 0.012
        sl, sr = string_pair(chord_freqs(name, 1), BAR + 0.1, s_amp)
        add_stereo(str_l, str_r, sl, sr, start)
    if 40 <= start < 44:
        sl, sr = string_pair(chord_freqs(name, 1), BAR, 0.017, 4200)
        add_stereo(str_l, str_r, sl, sr, start)
    if 44 <= start:
        sl, sr = string_pair(chord_freqs(name, 1), BAR + 0.2, 0.015, 2400)
        add_stereo(str_l, str_r, sl, sr, start)

for t in (0.0, 2.0, 4.0, 6.0):
    name = CHORD_AT[int(t // BAR)]
    add(bass_l, bass_r, bass_note(midi(BASS_ROOT[name]), 1.9, 0.045, 200), t, 0.0)
for t in (0.0, 0.55, 2.0, 2.55, 4.0, 4.55, 6.0, 6.55):
    add(drum_l, drum_r, kick(0.19, 42, 0.45), t, 0.0)

for t in (0.0, 2.0, 4.0, 6.0):
    n = int(2.1 * SR)
    tt = np.arange(n) / SR
    drone = np.sin(2 * np.pi * midi(28) * tt)
    drone += 0.34 * np.sin(2 * np.pi * midi(40) * tt)
    drone += 0.14 * np.sin(2 * np.pi * midi(47) * tt)
    drone = lowpass(drone, 150) * env(n, 1.0, 0.9, 0.7) * 0.030
    add(bass_l, bass_r, drone, t, 0.0)

for bar in range(4, 18):
    start = bar * BAR
    name = CHORD_AT[bar]
    root = BASS_ROOT[name]
    pattern = [0, 0, 12, 0, 7, 0, 12, 7]
    for i, step in enumerate(pattern):
        t = start + i * (BEAT / 2)
        dur = 0.23
        gain = 0.085 if start < 24 else 0.092
        add(bass_l, bass_r, bass_note(midi(root + step), dur, gain, 340), t, 0.0)

for bar in range(18, 20):
    start = bar * BAR
    name = CHORD_AT[bar]
    root = BASS_ROOT[name]
    pattern = [0, 12, 7, 12, 0, 12, 7, 12]
    for i, step in enumerate(pattern):
        add(bass_l, bass_r, bass_note(midi(root + step), 0.23, 0.075, 300), start + i * (BEAT / 2), 0.0)

for bar in range(20, 22):
    start = bar * BAR
    name = CHORD_AT[bar]
    root = BASS_ROOT[name]
    pattern = [0, 0, 12, 0, 7, 0, 12, 7]
    for i, step in enumerate(pattern):
        add(bass_l, bass_r, bass_note(midi(root + step), 0.23, 0.115, 380), start + i * (BEAT / 2), 0.0)

for t in (44.0, 46.0, 48.0, 50.0):
    name = CHORD_AT[int(t // BAR)]
    add(bass_l, bass_r, bass_note(midi(BASS_ROOT[name] - 12), 2.0, 0.055, 180), t, 0.0)

for bar in range(4, 20):
    start = bar * BAR
    name = CHORD_AT[bar]
    tones = [midi(n + 24) for n in CHORDS[name]]
    seq = [0, 1, 2, 3, 2, 1, 3, 2]
    gain = 0.009 if start < 24 else 0.011
    if start >= 36:
        gain = 0.010
    for i in range(16):
        t = start + i * (BEAT / 4)
        freq = tones[seq[i % len(seq)]]
        add(arp_l, arp_r, pluck(freq, 0.18, gain * (0.8 + 0.2 * (i % 4 == 0)), 0.38), t, 0.3 if i % 2 else -0.3)

for bar in range(20, 22):
    start = bar * BAR
    name = CHORD_AT[bar]
    tones = [midi(n + 24) for n in CHORDS[name]]
    seq = [0, 1, 2, 3, 2, 1, 3, 2]
    for i in range(16):
        add(arp_l, arp_r, pluck(tones[seq[i % len(seq)]], 0.18, 0.013, 0.4), start + i * (BEAT / 4), 0.3 if i % 2 else -0.3)

LEAD_PHRASES = [
    [76, 80, 83, 80, 78, 76, 75, 71],
    [73, 76, 80, 83, 81, 80, 78, 76],
    [76, 83, 87, 83, 80, 78, 76, 71],
    [69, 73, 76, 80, 83, 80, 76, 73],
]
for phrase_index, start in enumerate(np.arange(18.0, 34.0, 4.0)):
    motif = LEAD_PHRASES[phrase_index % 4]
    lift = 12 if start >= 30 else 0
    for j, note in enumerate(motif):
        add(lead_l, lead_r, lead_note(midi(note + lift), 0.40, 0.020 if start < 30 else 0.024), start + j * 0.5, 0.14 if j % 2 else -0.14)

for phrase_index, start in enumerate((40.0, 42.0)):
    motif = LEAD_PHRASES[2 + phrase_index]
    for j, note in enumerate(motif):
        add(lead_l, lead_r, lead_note(midi(note + 12), 0.46, 0.028, 5600), start + j * 0.5, 0.12 if j % 2 else -0.12)

INTRO_MOTIF = [(0.45, 76, 2.4), (0.95, 71, 2.0), (1.45, 80, 2.2), (1.95, 78, 2.6)]
for base in (0.0, 2.0, 4.0, 6.0):
    for offset, note, dur in INTRO_MOTIF:
        add(piano_l, piano_r, piano_note(midi(note), dur, 0.032), base + offset, -0.1 if note % 2 else 0.1)

for t, note, gain in [(44.2, 76, 0.038), (44.8, 80, 0.030), (45.4, 83, 0.030), (46.1, 88, 0.028), (47.0, 83, 0.026), (48.0, 80, 0.026), (49.2, 76, 0.028)]:
    add(piano_l, piano_r, piano_note(midi(note), 3.2, gain), t, 0.1)

for t, note, gain in [(0.45, 88, 0.024), (4.45, 87, 0.020), (6.45, 91, 0.022), (44.4, 88, 0.028), (46.0, 91, 0.022), (48.0, 88, 0.024), (50.0, 95, 0.017)]:
    add(bell_l, bell_r, bell(midi(note), 3.4, gain), t, 0.12 if note % 2 else -0.12)

for bar in range(4, 18):
    start = bar * BAR
    for beat in range(4):
        t = start + beat * BEAT
        add(drum_l, drum_r, kick(0.24), t, 0.0)
        if beat in (1, 3):
            add(drum_l, drum_r, clap(0.12), t, 0.05)
    for i in range(8):
        t = start + i * (BEAT / 2)
        add(drum_l, drum_r, hat(0.017 if i % 2 == 0 else 0.011), t, 0.2 if i % 2 else -0.2)

for bar in range(8, 18):
    start = bar * BAR
    for i in range(16):
        t = start + i * (BEAT / 4)
        add(drum_l, drum_r, hat(0.009 if i % 2 else 0.013), t, 0.24 if i % 2 else -0.24)
        add(drum_l, drum_r, shaker(0.006), t + 0.02, 0.22 if i % 2 else -0.22)
    for beat in (0.5, 1.5, 2.5, 3.5):
        add(drum_l, drum_r, hat(0.014, True), start + beat * BEAT, 0.16)

for bar in range(12, 18):
    start = bar * BAR
    for beat in (0.0, 1.0, 2.0, 3.0):
        add(drum_l, drum_r, tom(92 if beat % 2 == 0 else 74, 0.06), start + beat * BEAT, -0.1 if beat % 2 else 0.1)

for bar in range(18, 20):
    start = bar * BAR
    add(drum_l, drum_r, kick(0.26), start, 0.0)
    add(drum_l, drum_r, crash(0.06), start, 0.0)
    for i in range(8):
        add(drum_l, drum_r, hat(0.012 if i % 2 else 0.018), start + i * (BEAT / 2), 0.2 if i % 2 else -0.2)

for bar in range(20, 22):
    start = bar * BAR
    for beat in range(4):
        t = start + beat * BEAT
        add(drum_l, drum_r, kick(0.27), t, 0.0)
        if beat in (1, 3):
            add(drum_l, drum_r, clap(0.14), t, 0.05)
    for i in range(16):
        t = start + i * (BEAT / 4)
        add(drum_l, drum_r, hat(0.009 if i % 2 else 0.014), t, 0.24 if i % 2 else -0.24)
        add(drum_l, drum_r, shaker(0.007), t + 0.02, 0.22 if i % 2 else -0.22)
    for beat in (0.5, 1.5, 2.5, 3.5):
        add(drum_l, drum_r, hat(0.017, True), start + beat * BEAT, 0.16)

tick = 0.0
while tick < 8.0:
    if tick >= 4.0:
        add(drum_l, drum_r, hat(0.014, False), tick, 0.3 if int(tick * 4) % 2 else -0.3)
    tick += 0.25

snare_start = 36.0
t = snare_start
step = 0.25
while t < 39.55:
    p = (t - snare_start) / (39.55 - snare_start)
    add(drum_l, drum_r, snare(0.025 + 0.065 * p), t, 0.0)
    if t > 37.2:
        step = 0.125
    if t > 38.4:
        step = 0.0625
    t += step

for t in (37.0, 38.0, 39.0, 39.5):
    add(drum_l, drum_r, tom(70, 0.10), t, 0.0)

add(fx_l, fx_r, riser(4.0, 160, 8800, 0.040), 4.0, 0.0)
add(fx_l, fx_r, reverse_swell(0.7, 0.12), 7.3, 0.0)
add(fx_l, fx_r, riser(4.0, 260, 12000, 0.075), 36.0, 0.0)
add(fx_l, fx_r, reverse_swell(0.55, 0.18), 39.45, 0.0)
add(fx_l, fx_r, reverse_swell(0.8, 0.10), 43.15, 0.0)
add(drum_l, drum_r, kick(0.10, 40, 0.5), 44.0, 0.0)
add(drum_l, drum_r, kick(0.08, 40, 0.5), 46.0, 0.0)

add(fx_l, fx_r, impact(), 8.0, 0.0)
add(fx_l, fx_r, crash(0.075), 8.0, 0.0)
add(fx_l, fx_r, impact(), 30.0, 0.0)
add(fx_l, fx_r, crash(0.070), 30.0, 0.0)
add(fx_l, fx_r, impact(), 40.0, 0.0)
add(fx_l, fx_r, crash(0.105), 40.0, 0.0)
add(fx_l, fx_r, sub_boom(0.35), 44.0, 0.0)
add(fx_l, fx_r, impact(), 24.0, 0.0)
add(fx_l, fx_r, crash(0.050), 24.0, 0.0)

kick_times = []
for bar in range(4, 18):
    for beat in range(4):
        kick_times.append(bar * BAR + beat * BEAT)
for bar in range(20, 22):
    for beat in range(4):
        kick_times.append(bar * BAR + beat * BEAT)

duck = np.ones(N)
for t in kick_times:
    i = int(t * SR)
    n = min(int(0.30 * SR), N - i)
    tt = np.arange(n) / SR
    shape = 1 - 0.34 * np.exp(-tt * 13)
    duck[i:i + n] = np.minimum(duck[i:i + n], shape)

for buf in (pad_l, pad_r, str_l, str_r, bass_l, bass_r, arp_l, arp_r, lead_l, lead_r):
    buf *= duck


def stereo_delay(L, R, delay_time, feedback, mix):
    d = int(delay_time * SR)
    outL = L.copy()
    outR = R.copy()
    tapL = L.copy()
    tapR = R.copy()
    for tap in range(1, 4):
        gain = (feedback ** (tap - 1)) * mix
        if tap % 2 == 1:
            outL[d * tap:] += tapR[:N - d * tap] * gain
            outR[d * tap:] += tapL[:N - d * tap] * gain
        else:
            outL[d * tap:] += tapL[:N - d * tap] * gain
            outR[d * tap:] += tapR[:N - d * tap] * gain
    return outL, outR


arp_l, arp_r = stereo_delay(arp_l, arp_r, BEAT * 0.75, 0.34, 0.22)
lead_l, lead_r = stereo_delay(lead_l, lead_r, BEAT * 0.75, 0.30, 0.20)

drum_l = np.tanh(drum_l * 1.25) / np.tanh(1.25)
drum_r = np.tanh(drum_r * 1.25) / np.tanh(1.25)

send = pad_l + pad_r + str_l + str_r + lead_l + lead_r + arp_l + arp_r + piano_l + piano_r + bell_l + bell_r
send = send * 0.5
send_l = send + rng.standard_normal(N) * 0.0004
send_r = send + rng.standard_normal(N) * 0.0004

ir_rng = np.random.default_rng(771)
n_ir = int(1.9 * SR)
t_ir = np.arange(n_ir) / SR
ir = ir_rng.standard_normal(n_ir) * np.exp(-t_ir * 2.8)
ir = lowpass(ir, 5200, 1)
ir[: int(0.014 * SR)] = 0
ir /= np.sqrt(np.sum(ir ** 2))
wet_l = fftconvolve(send_l, ir)[:N]
wet_r = fftconvolve(send_r, ir)[:N]

L = pad_l + str_l + bass_l + arp_l + lead_l + piano_l + bell_l + drum_l + fx_l
R = pad_r + str_r + bass_r + arp_r + lead_r + piano_r + bell_r + drum_r + fx_r
L = L * 0.90 + wet_l * 0.14
R = R * 0.90 + wet_r * 0.14

L = highpass(L, 30)
R = highpass(R, 30)

fade_in = int(0.06 * SR)
L[:fade_in] *= np.linspace(0, 1, fade_in)
R[:fade_in] *= np.linspace(0, 1, fade_in)
fade_out = int(1.8 * SR)
L[-fade_out:] *= np.linspace(1, 0, fade_out) ** 1.15
R[-fade_out:] *= np.linspace(1, 0, fade_out) ** 1.15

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
        "-af",
        "highpass=f=30,"
        "lowshelf=f=85:g=1.4,"
        "equalizer=f=280:g=-1.6:width_type=o:width=1.3,"
        "equalizer=f=900:g=0.8:width_type=o:width=1.2,"
        "treble=g=1.4:f=5500,"
        "treble=g=1.8:f=11000,"
        "acompressor=threshold=-17dB:ratio=2.4:attack=8:release=170:makeup=2,"
        "loudnorm=I=-14:TP=-1.5:LRA=10",
        "-ar", "48000", "-c:a", "pcm_s16le", str(final)
    ],
    check=True
)
print("wrote", final)
