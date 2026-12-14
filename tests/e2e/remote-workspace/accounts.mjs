import assert from "node:assert/strict";
import { adminAuth } from "./admin-session.mjs";

// Only target the disposable loopback guide started by groups.mjs. Never
// log administrative URLs, tokens, profile data or invitations.
export async function checkAccounts({ guide, create, until, other }) {
  const u = new URL(await guide.openUI());
  assert.equal(u.hostname, "127.0.0.1");
  const auth = await adminAuth(u);
  async function api(route, account, data) {
    const headers = {
      Authorization: auth,
      Origin: u.origin,
    };
    if (account) headers["X-Passport-Account"] = account;
    if (data) headers["Content-Type"] = "application/json";
    return fetch(u.origin + "/api/" + route, {
      method: route === "state" ? "GET" : "POST",
      headers,
      body: data ? JSON.stringify(data) : undefined,
    });
  }
  const permit = async () => (await (await api("provision")).json()).key;
  const open = (name, key, label) => {
    const c = create(name);
    c.join(key, name, label);
    return c;
  };
  const denied = (c) => until(() => c.snapshot().status.includes("만료"));
  const previous = await permit();
  const ticket = await permit();
  await denied(open("Stale", previous, "사용 중지"));
  const a = open("Office", ticket, "첫 사무실");
  await until(() => a.snapshot().serverOnline);
  assert.equal(a.snapshot().accountName, "첫 사무실");
  assert(!a.data.token && !a.data.enrolling);
  await denied(open("Repeat", ticket, "두 번째 계정"));
  const primary = await (await api("state")).json();
  const id = a.data.address.group;
  assert.notEqual(id, primary.account);
  assert(!primary.devices.some((m) => m.name === "Office"));
  assert.equal((await api("key", id)).status, 403);
  assert.equal((await api("rotate", id)).status, 403);
  assert.equal(
    (await api("rename", id, { name: primary.accountName })).status,
    409,
  );
  assert.equal((await api("rename", id, { name: "개인 작업실" })).status, 200);
  await until(() => a.snapshot().accountName === "개인 작업실");
  const old = await a.invite(),
    pending = open("Old", old);
  await until(() => a.snapshot().requests.length === 1);
  const key = await a.invite();
  await until(() => !a.snapshot().requests.length);
  assert(!pending.active(a.id));
  assert(!Buffer.from(key.split(".")[1], "base64url").toString().includes(id));
  const b = open("Home", key);
  await until(() => a.snapshot().requests.some((m) => m.id === b.id));
  assert(!other.snapshot().requests.some((m) => m.id === b.id));
  assert(!b.available(a.id));
  await denied(open("Reuse", key));
  assert.throws(() => other.manage("approve", b.id));
  a.manage("approve", b.id);
  await until(() => b.available(a.id) && a.available(b.id));
  assert(!b.data.token && !b.data.enrolling);
  assert(!b.active(other.id) && !other.active(a.id));
  assert.throws(() => b.signal(other.id, "unused", "close", ""));
  await denied(open("Replay", key));
  const cancelled = await b.invite();
  await b.cancelInvite();
  await until(() => !b.snapshot().inviteUntil);
  await denied(open("Expired", cancelled));
  const reject = open("Reject", await a.invite());
  await until(() => a.snapshot().requests.some((m) => m.id === reject.id));
  a.manage("reject", reject.id);
  await until(() => !a.snapshot().requests.length);
  const before = a.snapshot().server;
  await assert.rejects(a.setServer("http://invalid/path"));
  await assert.rejects(a.setServer("tls://user:pw@127.0.0.1:1"));
  await assert.rejects(a.setServer("127.0.0.1:0"));
  assert.equal(a.snapshot().server, before);
  await a.setServer(before, true);
  await a.setServer(before);
  await until(() => a.available(b.id) && b.available(a.id));
  const info = await (await api("state", id)).json();
  assert.equal(info.devices.length, 2);
  assert.equal(info.pending.length, 0);
  assert(!info.activity.some((r) => r.name === other.snapshot().name));
  assert(!JSON.stringify(info).includes(key));
  const revoked = await b.invite();
  a.manage("remove", b.id);
  await until(() => !a.active(b.id) && !b.active(a.id));
  await denied(open("FromRevokedDevice", revoked));
  a.stop();
  b.stop();
  const restored = create("Office");
  await until(() => restored.snapshot().serverOnline);
  assert.equal(restored.id, a.id);
  assert.equal(restored.snapshot().devices.length, 1);
  console.log(
    "PASS personal account, one-use permits, no ID in link, rejection, rotation, revocation, TLS endpoint checks, isolation and restart",
  );
  return restored;
}
