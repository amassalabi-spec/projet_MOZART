"use client";

import { usePathname } from "next/navigation";

const links = [
  ["/", "Accueil"], ["/catalogue", "Catalogue"], ["/sources", "Sources"], ["/bibliotheque", "Bibliothèque"],
  ["/demandes", "Demandes"], ["/espace", "Mon espace"],
  ["/connexion", "Connexion"], ["/inscription", "Inscription"],
];

export function SiteHeader() {
  const pathname = usePathname();
  return <header className="masthead">
    <a className="brand" href="/">MOZART <em>Lecture</em></a>
    <nav aria-label="Navigation principale">
      {links.map(([href, label]) => <a key={href} href={href}
        aria-current={pathname === href ? "page" : undefined}>{label}</a>)}
    </nav>
  </header>;
}
