import type { ReactNode } from "react";
import { AudioSettings } from "../../../../../components/RequestForm";

export const dynamic = "force-dynamic";

export default function ChapterLayout({ children }: { children: ReactNode }) {
  const enabled = /^(true|1|yes|on)$/i.test(process.env.AUDIO_ENABLED?.trim() ?? "");
  return <AudioSettings enabled={enabled}>{children}</AudioSettings>;
}
