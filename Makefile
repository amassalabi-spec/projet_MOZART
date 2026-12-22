APPS := auth gateway catalogue contenu requetes traitement web

.PHONY: help up down ps logs check build test smoke

help:
	@echo "  make up     - construire et demarrer MOZART"
	@echo "  make down   - arreter les conteneurs sans supprimer les donnees"
	@echo "  make ps     - afficher la sante des conteneurs"
	@echo "  make logs   - suivre les journaux Docker Compose"
	@echo "  make check  - valider la configuration Docker Compose"
	@echo "  make build  - compiler les sept applications"
	@echo "  make test   - executer les tests avec les bases de test configurees"
	@echo "  make smoke  - verifier le parcours de lecture et creer des donnees de test"

up:
	docker compose up -d --build --wait --wait-timeout 360

down:
	docker compose down

ps:
	docker compose ps

logs:
	docker compose logs -f --tail=100

check:
	docker compose --env-file .env.example config --quiet

build:
	@set -e; for app in $(APPS); do npm --prefix "apps/$$app" run build; done

test:
	node --test tests/contracts/*.test.mjs
	@set -e; for app in $(APPS); do npm --prefix "apps/$$app" test; done

smoke:
	node --env-file-if-exists=.env e2e/smoke.mjs
