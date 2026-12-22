import { afterEach, expect, it } from "vitest";
import { createHub, type Hub } from "../src/server.js";
import { createTeamHub } from "../src/team.js";

const hubs: Hub[] = [];

afterEach(async () => {
  for (const hub of hubs.splice(0)) await hub.stop();
});

it.each([createHub, createTeamHub])("declares the charset of ordinary WebSocket-route replies", async create => {
  const hub = await create({ authSecret: "secret", port: 0, databasePath: ":memory:", log: () => {} });
  hubs.push(hub);
  const response = await fetch(`http://127.0.0.1:${hub.port}/ws`);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
  expect(await response.text()).toBe("Welcome to Hocuspocus!");
});
