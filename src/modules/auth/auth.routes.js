const express = require("express");

const createAuthRepository = require("./auth.repository");
const createAuthService = require("./auth.service");
const createAuthController = require("./auth.controller");

function createAuthRoutes(pool) {
  const router = express.Router();

  const authRepository = createAuthRepository(pool);
  const authService = createAuthService(authRepository);
  const authController = createAuthController(authService);

  router.post("/register", authController.register);
  router.post("/login", authController.login);

  return router;
}

module.exports = createAuthRoutes;
