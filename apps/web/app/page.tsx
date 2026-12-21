export default function Home() {
  return <section className="intro">
    <div>
      <h1>Ton espace de lecture</h1>
      <p>Explore le catalogue public. Connecte-toi pour retrouver tes livres privés, lire un chapitre ou demander un résumé.</p>
      <div className="actions">
        <a className="action" href="/catalogue">Explorer le catalogue</a>
        <a href="/espace">Mon espace</a>
      </div>
    </div>
    <figure>
      <blockquote>«&nbsp;La lecture de tous les bons livres est comme une conversation avec les plus honnêtes gens des siècles passés…&nbsp;»</blockquote>
      <figcaption>René Descartes<br /><cite>Discours de la méthode</cite></figcaption>
    </figure>
  </section>;
}
