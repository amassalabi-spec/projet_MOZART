#!/bin/bash
set -euo pipefail

bootstrap_server="${KAFKA_BOOTSTRAP_SERVERS:-kafka:9092}"
topics=(
  "mozart.contenu.imports-demandes:3"
  "mozart.contenu.importe:3"
  "mozart.requetes.soumises:6"
  "mozart.requetes.statuts:3"
)

for entry in "${topics[@]}"; do
  topic="${entry%:*}"
  partitions="${entry##*:}"

  for name in "$topic" "${topic}.dlq"; do
    /opt/kafka/bin/kafka-topics.sh \
      --bootstrap-server "$bootstrap_server" \
      --create --if-not-exists \
      --topic "$name" \
      --partitions "$partitions" \
      --replication-factor 1
  done
done
