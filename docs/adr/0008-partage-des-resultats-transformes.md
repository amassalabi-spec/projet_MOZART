# ADR-008 — Référentiel partagé des résultats transformés

- **Statut :** acceptée
- **Décision :** 15 décembre 2026
- **Remplace :** l'ADR-007 et la règle de confidentialité des artefacts de
  l'ADR-005 ; la confidentialité des demandes, statuts et historiques reste
  inchangée

## Contexte

Un utilisateur peut retrouver une œuvre via une source configurée, la conserver
dans son espace de travail privé et demander un résumé ou un audio. Si un autre
utilisateur demande ensuite la même transformation, le système doit pouvoir lui
fournir le résultat existant sans refaire le calcul. Le livre privé, les
demandes et leur suivi ne doivent pas devenir visibles entre utilisateurs.

## Décision

- `content` conserve les artefacts transformés admissibles dans un référentiel
  partagé entre utilisateurs. « Public » signifie ici réutilisable dans
  l'application par un autre utilisateur ayant demandé la même transformation ;
  cela ne signifie ni publication anonyme, ni indexation au catalogue, ni
  accès au suivi d'une autre demande.
- La sortie n'est partageable que si `catalog` confirme que la provenance et
  la licence autorisent explicitement le stockage et le partage de ce résultat
  transformé avec d'autres utilisateurs. Le droit de lire ou de traiter le
  livre ne suffit pas. Si l'autorisation est absente, inconnue ou retirée,
  aucun partage/réemploi n'est effectué.
- Les fichiers personnels importés par les utilisateurs, ainsi que leurs
  transformations, restent privés et ne sont jamais ajoutés au référentiel,
  même si le contenu ressemble à une œuvre de catalogue.
- Une entrée est identifiée par `(sourceId, sourceWorkId, contentVersion,
  chapterNumber, task, normalizedOptions, processorVersion)`. L'identité
  provient de la source autorisée validée, jamais d'un identifiant de livre
  privé ou d'une empreinte fournie par l'utilisateur. `processorVersion`
  couvre modèle, prompt et paramètres pertinents de génération.
- Chaque nouvelle demande conserve son `requestId`, son `userId`, son statut,
  son historique et sa référence de résultat propres. Sur un hit, `content`
  rattache l'artefact partagé à la demande courante ; l'utilisateur reçoit le
  résultat via cette demande sans accès à celle qui l'a initialement produit.
- Le référentiel n'a pas de route de lecture anonyme/publique. Les API
  publiques n'exposent que le résultat accessible via une demande appartenant
  à l'utilisateur courant. Aucune clé de référentiel ni donnée de résultat
  n'est transportée dans Kafka.
- Les écritures et reprises sont idempotentes. Les demandes identiques
  simultanées peuvent occasionner un calcul en double, mais ne doivent pas
  créer deux artefacts partagés visibles. Les médias GridFS ne sont référencés
  qu'après validation staging/stockage.
- Toute modification de version, retrait de licence ou changement
  d'admissibilité invalide l'artefact. Les informations de licence/provenance
  requises pour attribution ou partage suivent l'artefact.

## Conséquences

- `content` possède les artefacts partagés et les références par demande ;
  `requests` reste seul propriétaire des statuts et historiques.
- Le worker utilise les API internes de `content` et `catalog` ; aucun service
  ne lit directement la base d'un autre service.
- Une sortie issue d'un fichier personnel demeure privée, même si sa demande
  ou son résultat est identique à une sortie du référentiel.
- Le cache/référentiel est une optimisation reconstruisible. La suppression
  d'une entrée n'altère pas les demandes et historiques privés.

## Options écartées

- Recalculer chaque transformation : coûteux et inutile pour les mêmes
  paramètres et la même version de contenu.
- Rendre les demandes et leur suivi publics avec le résultat : cela exposerait
  l'activité et les métadonnées des utilisateurs.
- Partager les transformations de fichiers personnels ou de licences
  inconnues : les droits et la provenance nécessaires ne sont pas établis.
