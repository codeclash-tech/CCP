import assert from "node:assert/strict";
import test from "node:test";
import authRoutes from "../src/routes/authRoutes.js";

function loginLimiter() {
  const layer = authRoutes.stack.find(
    (item) => item.route && item.route.path === "/login-password",
  );
  assert.ok(layer, "the /login-password route should exist");
  return layer.route.stack[0].handle;
}

function runLimiter(limiter, req) {
  return new Promise((resolve) => {
    const res = {
      setHeader() {},
      status() {
        return this;
      },
      send() {},
      json() {},
      end() {},
    };
    Promise.resolve(limiter(req, res, () => resolve(true))).then(() => {
      // Rate-limited responses never call next().
      setTimeout(() => resolve(false), 0);
    });
  });
}

test("login rate limiter is account-aware so a shared institutional NAT is not one bucket", async () => {
  const limiter = loginLimiter();
  assert.equal(typeof limiter, "function");

  for (let i = 0; i < 12; i += 1) {
    const allowed = await runLimiter(limiter, {
      ip: "203.0.113.9",
      headers: {},
      method: "POST",
      body: { email: `student${i}@institute.edu` },
    });
    assert.equal(
      allowed,
      true,
      "each student behind the same institutional IP must keep their own budget",
    );
  }
});
