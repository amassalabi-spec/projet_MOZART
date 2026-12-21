.PHONY: help up down ps logs check test

help:
	@echo "Cibles disponibles:"
	@echo "  make up     - demarrer l'infrastructure locale"
	@echo "  make down   - arreter les conteneurs sans supprimer les donnees"
	@echo "  make ps     - afficher l'etat et la sante des conteneurs"
	@echo "  make logs   - suivre les journaux Docker Compose"
	@echo "  make check  - valider la configuration Docker Compose"
	@echo "  make test   - executer les tests Node.js"

up:
	docker compose up -d

down:
	docker compose down

ps:
	docker compose ps

logs:
	docker compose logs -f --tail=100

check:
	docker compose --env-file .env.example config --quiet

test:
	node --test
	cd apps/contenu && npm test
	cd apps/requetes && npm test
	cd apps/traitement && npm test
