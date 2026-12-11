const contentDb = db.getSiblingDB("contenu");
const username = process.env.MONGO_CONTENT_USER;

if (!contentDb.getUser(username)) {
  contentDb.createUser({
    user: username,
    pwd: process.env.MONGO_CONTENT_PASSWORD,
    roles: [{ role: "readWrite", db: "contenu" }],
  });
}
