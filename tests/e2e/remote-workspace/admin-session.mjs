import assert from "node:assert/strict";
export async function adminAuth(url) {
  assert.equal(url.hostname, "127.0.0.1");
  const ticket = "Bearer " + url.hash.slice(1);
  const response = await fetch(url.origin + "/api/session", {
    method: "POST",
    redirect: "error",
    headers: { Origin: url.origin, Authorization: ticket },
  });
  // The previous guide uses its local management URL directly.
  if (response.status === 404) return ticket;
  assert.equal(response.status, 200);
  return "Bearer " + (await response.json()).session;
}
