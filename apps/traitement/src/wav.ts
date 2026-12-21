import { createHash } from "node:crypto";

const SAMPLE_RATE = 16_000;
const CHANNELS = 1;
const BITS_PER_SAMPLE = 16;
const MAX_DURATION_SECONDS = 12;

/**
 * Deterministic placeholder waveform used only for local plumbing tests.
 * It is not speech synthesis; keep AUDIO_ENABLED=false until a real TTS
 * provider is integrated for EF-06.
 */
export function generateWav(text: string, options: Record<string, unknown> = {}): Buffer {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const requestedSpeed = typeof options.speed === "number" && Number.isFinite(options.speed)
    ? Math.min(2, Math.max(0.5, options.speed))
    : 1;
  const durationSeconds = Math.min(
    MAX_DURATION_SECONDS,
    Math.max(1, Math.round((1 + Math.min(words.length, 200) / 40) / requestedSpeed)),
  );
  const totalSamples = Math.floor(SAMPLE_RATE * durationSeconds);
  const dataSize = totalSamples * CHANNELS * (BITS_PER_SAMPLE / 8);
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write("RIFF", 0, "ascii");
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8, "ascii");
  buffer.write("fmt ", 12, "ascii");
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(CHANNELS, 22);
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * CHANNELS * (BITS_PER_SAMPLE / 8), 28);
  buffer.writeUInt16LE(CHANNELS * (BITS_PER_SAMPLE / 8), 32);
  buffer.writeUInt16LE(BITS_PER_SAMPLE, 34);
  buffer.write("data", 36, "ascii");
  buffer.writeUInt32LE(dataSize, 40);

  const syllableSamples = Math.floor(SAMPLE_RATE * 0.14);
  const source = words.length > 0 ? words.join(" ") : "audio";
  const fingerprint = createHash("sha256").update(source, "utf8").digest();
  for (let index = 0; index < totalSamples; index += 1) {
    const wordIndex = Math.floor(index / syllableSamples) % source.length;
    const code = source.charCodeAt(wordIndex) ^ fingerprint[wordIndex % fingerprint.length];
    const frequency = 190 + (code % 17) * 22;
    const envelope = Math.sin(Math.PI * ((index % syllableSamples) / syllableSamples));
    const sample = Math.sin((2 * Math.PI * frequency * index) / SAMPLE_RATE) * envelope * 0.16;
    buffer.writeInt16LE(Math.round(sample * 32767), 44 + index * 2);
  }
  return buffer;
}
