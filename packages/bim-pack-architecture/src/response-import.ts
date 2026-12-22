// SPDX-License-Identifier: Apache-2.0
/** Local interchange. No dependence on browser codecs, filenames or device settings.
 * REW File > Export > Export impulse response as WAV. Use measured mono at the original rate.
 * https://www.roomeqwizard.com/help/help_en-GB/html/file.html */
export const MAX_WAVE_BYTES = 16 * 1024 * 1024;
export type MonoWave = { rateHz: number; samples: Float32Array };

export function readMonoWave(buffer: ArrayBuffer): MonoWave {
  const data = new DataView(buffer);
  const u32 = (i: number) => data.getUint32(i, true);
  const u16 = (i: number) => data.getUint16(i, true);
  const tag = (i: number) => data.getUint32(i);
  if (data.byteLength > MAX_WAVE_BYTES || data.byteLength < 44 || tag(0) !== 0x52494646 ||
      tag(8) !== 0x57415645 || u32(4) + 8 !== data.byteLength) {
    throw new Error("Choose a complete RIFF WAV up to 16 MiB.");
  }
  let format = 0, padding = 0, rateHz = 0, width = 0, start = 0, size = 0;
  for (let i = 12; i < data.byteLength;) {
    if (i + 8 > data.byteLength) throw new Error("Incomplete WAV chunk.");
    const id = tag(i), length = u32(i + 4), body = i + 8;
    i = body + length + length % 2;
    if (i > data.byteLength) throw new Error("Truncated WAV.");
    if (id === 0x666d7420) { // fmt
      if (format || length < 16) throw new Error("Invalid WAV format chunk.");
      format = u16(body);
      rateHz = u32(body + 4);
      width = u16(body + 14) / 8;
      // WAVE_FORMAT_EXTENSIBLE. Measurement tools write it even for mono. The real codec is
      // the sub-format GUID; valid bits may be fewer than the container, left-justified.
      if (format === 0xfffe) {
        const tail = [0x00, 0x00, 0x10, 0x00, 0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71];
        const extension = length >= 18 ? u16(body + 16) : 0;
        const valid = extension >= 22 && 18 + extension <= length ? u16(body + 18) : 0;
        format = length >= 40 && tail.every((x, k) => data.getUint8(body + 28 + k) === x) ? u32(body + 24) : 0;
        if (!valid || valid > width * 8 || (format === 3 && valid !== 32)) format = 0;
        padding = width * 8 - valid;
        if (format !== 1 && format !== 3) throw new Error("Use mono PCM 16/24/32 or float32 WAV, 8 to 192 kHz.");
      }
      if (u16(body + 2) !== 1 || !((format === 1 && [2, 3, 4].includes(width)) || (format === 3 && width === 4))
          || rateHz < 8000 || rateHz > 192000 || u16(body + 12) !== width || u32(body + 8) !== rateHz * width) {
        throw new Error("Use mono PCM 16/24/32 or float32 WAV, 8 to 192 kHz.");
      }
    } else if (id === 0x64617461) { // data
      if (start) throw new Error("Multiple WAV data chunks.");
      start = body;
      size = length;
    }
  }
  if (!format || !size || size % width || size > width * rateHz * 30) throw new Error("Use a nonempty WAV up to 30 seconds.");
  const samples = new Float32Array(size / width);
  const scale = 2 ** (width * 8 - padding - 1);
  function pcm(j: number) {
    const raw = width === 2 ? data.getInt16(j, true)
      : width === 3 ? data.getInt16(j + 1, true) * 256 + data.getUint8(j)
      : data.getInt32(j, true);
    return (raw >> padding) / scale;
  }
  for (let n = 0, j = start; n < samples.length; n++, j += width) {
    const x = format === 3 ? data.getFloat32(j, true) : pcm(j);
    if (!Number.isFinite(x)) throw new Error("WAV contains a non-finite sample.");
    samples[n] = x;
  }
  if (!samples.some((x) => x !== 0)) throw new Error("WAV contains only silence.");
  return { rateHz, samples };
}

/** Operator-supplied zero, never the largest sample. Preserve the original linear scale.
 * 200 quarter-ms peak bins, including nulls where the record ended. No SPL inference. */
export function earlyTrace(samples: ArrayLike<number>, rateHz: number, directSample: number) {
  if (!Number.isInteger(rateHz) || rateHz < 8000 || rateHz > 192000 ||
    !Number.isSafeInteger(directSample) || directSample < 0 || directSample >= samples.length) {
    throw new Error("Mark the direct arrival with a zero-based sample index inside the recording.");
  }
  const peaks = Array<number | null>(200).fill(null);
  const count = Math.min(samples.length - directSample, Math.ceil(rateHz / 20));
  for (let i = 0; i < count; i++) {
    const x = samples[i + directSample];
    if (x === undefined || !Number.isFinite(x)) throw new Error("Invalid impulse sample.");
    const bin = Math.floor(i * 4000 / rateHz);
    peaks[bin] = Math.max(peaks[bin] ?? 0, Math.abs(x));
  }
  if (!peaks.some((v) => v)) throw new Error("No signal in the first 50 ms. Check the direct sample.");
  return { directSample, rateHz, binMs: 0.25, peaks };
}

/** Portable one-position octave table. Blank means unknown, never zero.
 * Do not derive an IR, sound level or isolation from a decay time. */
export function octaveDecay(csv: string) {
  if (csv.length > 4096) throw new Error("Choose one octave table up to 4 KiB.");
  const [header, ...rows] = csv.trim().split(/\r?\n/);
  if (header !== "band_hz,edt_s,t20_s,t30_s" || !rows.length || rows.length > 8) {
    throw new Error("Expected band_hz,edt_s,t20_s,t30_s and 1 to 8 octave rows.");
  }
  const seconds = (raw: string) => {
    const v = raw.trim();
    if (!v) return null;
    if (!/^(?:\d+\.?\d*|\.\d+)$/.test(v) || !Number.isFinite(+v) || +v <= 0) {
      throw new Error("Use positive decimal seconds or leave a missing value blank.");
    }
    return +v;
  };
  const seen = new Set<number>();
  return rows.map((line) => {
    const cells = line.split(",");
    const hz = Number(cells[0]);
    if (cells.length !== 4 || String(hz) !== cells[0]?.trim() || ![63, 125, 250, 500, 1000, 2000, 4000, 8000].includes(hz) || seen.has(hz)) {
      throw new Error("Use one four-column row per octave from 63 to 8000 Hz.");
    }
    seen.add(hz);
    const [edt, t20, t30] = cells.slice(1).map(seconds);
    if (!edt && !t20 && !t30) throw new Error("Each listed band needs at least one reading.");
    return { bandHz: hz, edtSeconds: edt ?? null, t20Seconds: t20 ?? null, t30Seconds: t30 ?? null };
  }).sort((a, b) => a.bandHz - b.bandHz);
}
