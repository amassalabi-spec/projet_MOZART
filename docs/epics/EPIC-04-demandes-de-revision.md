# EPIC-04 — Demandes de révision

Permettre aux utilisateurs de demander un résumé ou un audio et de suivre le traitement. Référence au [PRD](../PRD.md#exigences-fonctionnelles) · EF-05. Dépend de STORY-01.2 et de STORY-02.3.

## STORY-04.1 — Soumettre une demande

**Priorité** · Indispensable

En tant qu’utilisateur connecté, je veux demander un résumé ou un audio depuis un chapitre pour disposer d’un support de révision.

- **Étant donné** un chapitre accessible, **quand** je demande un résumé ou un audio, **alors** l’API renvoie `202` et une adresse de suivi. La demande et son message à publier sont enregistrés dans une même transaction.
- **Étant donné** deux soumissions identiques du même compte avec la même clé d’idempotence, **quand** elles sont traitées successivement ou simultanément, **alors** elles renvoient le même identifiant et ne créent ni demande ni événement d’outbox en double pour chaque sortie demandée.

## STORY-04.2 — Produire un résultat en arrière-plan

**Priorité** · Indispensable

En tant qu’utilisateur, je veux que ma demande soit traitée après son envoi pour pouvoir continuer à lire pendant la génération.

- **Étant donné** une demande de résumé publiée sur Kafka, **quand** le worker la traite avec succès, **alors** Contenu enregistre le résumé et Requêtes reçoit le statut de fin avec la référence du résultat.
- **Étant donné** une demande d’audio publiée sur Kafka, **quand** le worker la traite avec succès, **alors** Contenu enregistre le WAV et Requêtes reçoit le statut de fin avec la référence du média.
- **Étant donné** une demande identique pour une œuvre dont la licence permet le partage de la transformation, **quand** un résultat correspondant existe pour la même version du contenu, les mêmes options et la même version du traitement, **alors** le worker réutilise le résultat partagé sans nouveau calcul et Contenu crée une référence pour la nouvelle demande.
- **Étant donné** un chapitre issu d’un fichier personnel, **quand** un résumé ou un audio est généré, **alors** le résultat reste privé et n’alimente jamais le référentiel partagé.

## STORY-04.3 — Suivre une demande individuelle

**Priorité** · Indispensable

En tant qu’utilisateur, je veux consulter l’état de ma demande pour savoir quand son résultat est disponible.

- **Étant donné** une demande acceptée, **quand** j’ouvre son suivi, **alors** je vois l’état courant. Lorsque le traitement aboutit, le suivi donne accès au résultat.
- **Étant donné** une demande qui atteint un état final d’échec, **quand** j’ouvre son suivi, **alors** l’interface indique que le résultat est indisponible.
- **Étant donné** deux comptes, **quand** le second utilise l’adresse de suivi d’une demande privée du premier, **alors** l’API renvoie `404`.
