-- Passwords are passed by init-databases.sh using psql's SQL-quoting syntax.
CREATE ROLE auth_user WITH LOGIN PASSWORD :'auth_password';
CREATE DATABASE auth OWNER auth_user;
REVOKE ALL ON DATABASE auth FROM PUBLIC;
GRANT CONNECT ON DATABASE auth TO auth_user;

CREATE ROLE catalog_user WITH LOGIN PASSWORD :'catalog_password';
CREATE DATABASE catalogue OWNER catalog_user;
REVOKE ALL ON DATABASE catalogue FROM PUBLIC;
GRANT CONNECT ON DATABASE catalogue TO catalog_user;

CREATE ROLE requests_user WITH LOGIN PASSWORD :'requests_password';
CREATE DATABASE requetes OWNER requests_user;
REVOKE ALL ON DATABASE requetes FROM PUBLIC;
GRANT CONNECT ON DATABASE requetes TO requests_user;
