import { execFile } from "node:child_process";
import { permanentError } from "./errors";

// Même limite que l'API de stockage Contenu. Ne jamais publier un extrait tronqué.
const MAX_WAV_BYTES = 8 * 1024 * 1024;

// En mode flux, eSpeak ne connaît pas encore la longueur lors de l'écriture de l'en-tête.
export function finalizeWav(wav: Buffer): Buffer {
  if (wav.length <= 44 || wav.length % 2 || wav.toString("ascii", 0, 4) !== "RIFF" ||
      wav.toString("ascii", 8, 16) !== "WAVEfmt " || wav.toString("ascii", 36, 40) !== "data" ||
      wav.readUInt16LE(20) !== 1 || wav.readUInt16LE(22) !== 1 || wav.readUInt16LE(34) !== 16) {
    throw permanentError("AUDIO_GENERATION_FAILED", "Invalid speech synthesis output");
  }
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.writeUInt32LE(wav.length - 44, 40);
  return wav;
}

export async function generateWav(text: string, options: Record<string, unknown> = {}): Promise<Buffer> {
  const voice = options.language === "en" ? "en-gb" : "fr-fr";
  const speed = typeof options.speed === "number" && Number.isFinite(options.speed)
    ? Math.max(0.5, Math.min(2, options.speed)) : 1;
  const args = ["--stdin", "--stdout", "-b", "1", "-v", voice, "-s", String(Math.round(160 * speed))];
  const bytes = await new Promise<Buffer>((resolve, reject) => {
    const child = execFile("espeak-ng", args, {
      encoding: "buffer", timeout: 15000, maxBuffer: MAX_WAV_BYTES, windowsHide: true,
    }, (error, stdout) => {
      if (!error) return resolve(stdout);
      if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
        return reject(permanentError("AUDIO_TOO_LARGE", "Chapter audio exceeds 8 MiB"));
      }
      reject(permanentError("AUDIO_GENERATION_FAILED", "Speech synthesis failed"));
    });
    // Le texte privé est transmis par le flux standard, jamais dans la ligne de commande.
    child.stdin?.on("error", () => child.kill());
    child.stdin?.end(text, "utf8");
  });
  return finalizeWav(bytes);
}
