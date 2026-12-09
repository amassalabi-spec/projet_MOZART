---
name: passerelle-mozart
description: "Router et protéger les routes de MOZART Lecture."
---

# Passerelle MOZART

| Chemin sous /api/v1 | Service |
|---|---|
| /auth/* | auth |
| /livres et /livres/{id} | catalogue |
| /livres/{id}/contenu et /livres/{id}/chapitres/** | contenu |
| /resultats/{id} et /medias/{id} | contenu |
| /requetes et /requetes/{id} | requetes |

- Donner priorité aux sous-chemins de contenu. Respecter les méthodes du contrat. Répondre 404 pour les routes inconnues, /internal et /.well-known.
- Supprimer tout en-tête entrant x-utilisateur-*. Sur les routes réservées, vérifier le JWT avec jose et le JWKS interne d’auth. Accepter RS256, l’émetteur mozart-auth, l’audience mozart et les jetons non expirés. Mettre les clés publiques en cache et permettre leur renouvellement lors d’une rotation.
- Répondre 401 en cas de jeton absent ou invalide sur une route protégée. À partir des éléments vérifiés du jeton, ajouter x-utilisateur-id et x-utilisateur-role. Les services appliquent les droits métier.
- Valider ou créer x-request-id. Le transmettre au service et le renvoyer au client. Respecter LIMITE_REQUETES_PAR_MINUTE et répondre 429 au-delà.
- Relayer le multipart et les réponses en flux. Conserver Range, Content-Range, Accept-Ranges, les statuts 206 et 416 et les en-têtes du contrat.
- Limiter à 10 s l’attente du service amont. Renvoyer 502 pour une défaillance amont ou 504 pour un délai dépassé, au format Problem Details.
- Vérifier le routage vers contenu, le refus d’une route interne, les jetons, les erreurs, la corrélation et une lecture audio partielle.
