import { runMigrations } from "./migrate";

runMigrations()
  .then((applied) => {
    if (applied.length === 0) {
      console.log("Aucune migration à appliquer.");
      return;
    }
    console.log(`Migrations appliquées : ${applied.join(", ")}`);
  })
  .catch((error: unknown) => {
    console.error("Échec des migrations :", error);
    process.exitCode = 1;
  });
