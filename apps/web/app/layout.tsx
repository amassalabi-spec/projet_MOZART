import type { ReactNode } from "react";
import { SiteHeader } from "../components/SiteHeader";
import "./style.css";

export const metadata = { title: "MOZART Lecture", description: "Lecture et révision" };

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="fr"><body>
    <a className="skip" href="#contenu">Aller au contenu</a>
    <SiteHeader />
    <main id="contenu">{children}</main>
  </body></html>;
}
