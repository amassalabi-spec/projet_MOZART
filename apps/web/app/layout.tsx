import type { ReactNode } from "react";
import "./style.css";

export const metadata = { title: "MOZART Lecture", description: "Lecture et révision" };

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="fr"><body>{children}</body></html>;
}
