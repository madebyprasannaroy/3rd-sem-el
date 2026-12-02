import { expect, it } from "vitest";
import { readJsonResponse } from "./httpJson";
it("reports HTML failures without a JSON syntax exception", async () => {
  await expect(readJsonResponse(new Response("<!DOCTYPE html><h1>Failure</h1>", {status:502}))).rejects.toThrow("HTML (HTTP 502)");
});
it("rejects HTML even when the upstream incorrectly returns 200", async () => {
  await expect(readJsonResponse(new Response("<!DOCTYPE html>"))).rejects.toThrow("HTML (HTTP 200)");
});
it("preserves real API errors and returns valid data", async () => {
  await expect(readJsonResponse(new Response(JSON.stringify({error:"Invalid login credentials"}), {status:400}))).rejects.toThrow("Invalid login credentials");
  await expect(readJsonResponse(new Response(JSON.stringify({redirectTo:"/customer"})))).resolves.toEqual({redirectTo:"/customer"});
});
