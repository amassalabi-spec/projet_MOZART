#!/bin/sh
set -eu

psql \
  --set ON_ERROR_STOP=1 \
  --set auth_password="$AUTH_DB_PASSWORD" \
  --set catalog_password="$CATALOG_DB_PASSWORD" \
  --set requests_password="$REQUESTS_DB_PASSWORD" \
  --username "$POSTGRES_USER" \
  --dbname postgres \
  --file /init.sql.template
