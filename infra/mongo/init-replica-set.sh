#!/bin/bash
set -euo pipefail

mongosh \
  --host mongo:27017 \
  --username "$MONGO_ROOT_USER" \
  --password "$MONGO_ROOT_PASSWORD" \
  --authenticationDatabase admin \
  --quiet \
  --eval '
    try {
      if (rs.status().ok === 1) {
        print("Replica set rs0 is already initialized");
      }
    } catch (error) {
      const result = rs.initiate({
        _id: "rs0",
        members: [{ _id: 0, host: "mongo:27017" }]
      });
      if (result.ok !== 1) {
        throw new Error("Could not initialize replica set rs0");
      }
      print("Initialized single-node replica set rs0");
    }
    for (let attempt = 0; attempt < 60; attempt++) {
      const hello = db.hello();
      if (hello.setName === "rs0" && hello.isWritablePrimary) quit(0);
      sleep(1000);
    }
    throw new Error("Replica set rs0 did not elect a primary");
  '
