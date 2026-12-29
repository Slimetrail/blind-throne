
// Blind Throne Build 3 Version 1 fix2 — online seat portraits are distinct.
// Drives the REAL host code (OnlineController.startMatch, handleHostJoinRequest,
// activateBotTakeover) with an in-memory stand-in for Firebase.
import assert from "node:assert/strict";
import { OnlineController, assignOnlineSeatPortraits } from "../web/src/online.js";
import { PORTRAIT_NAME_POOLS } from "../web/src/names.js";

function fakeRuntime() {
  const writes = [];
  const fbDb = {
    ref: (_db, path) => ({ path }),
    set: async (r, v) => { writes.push([r.path, v]); },
    update: async () => {},
    remove: async () => {},
    get: async () => ({ val: () => null }),
    serverTimestamp: () => 0,
  };
  return { db: {}, fbDb, writes };
}

function makeHost(humanSeats, names) {
  const host = new OnlineController({});
  host.rt = fakeRuntime();
  host.role = "host";
  host.code = "TEST";
  host.uid = "host-uid";
  host.difficulty = "medium";
  host.active = true;
  host.seats = [0, 1, 2, 3].map((i) => ({
    seatIndex: i, uid: null, name: null, rejoinToken: null, isHuman: false,
    connected: false, botControlled: false, disconnectedAt: null, difficulty: "medium", avatar: null,
  }));
  host.seats[0] = { ...host.seats[0], uid: "host-uid", name: names[0], rejoinToken: "tok-0", isHuman: true, connected: true, difficulty: "human" };
  let k = 1;
  for (const i of humanSeats) {
    if (i === 0) continue;
    host.seats[i] = { ...host.seats[i], uid: "uid-" + i, name: names[k++], rejoinToken: "tok-" + i, isHuman: true, connected: true, difficulty: "human" };
  }
  host.publishState = async () => {};
  host.scheduleHostBotTurnIfNeeded = () => {};
  return host;
}

const portraitsOf = (host) => host.seats.map((s) => s.avatar);
function assertDistinct(host, label) {
  const ps = portraitsOf(host);
  for (const p of ps) assert.ok(Number.isInteger(p) && p >= 1 && p <= 12, label + ": portrait out of range " + JSON.stringify(ps));
  assert.equal(new Set(ps).size, 4, label + ": portraits not distinct " + JSON.stringify(ps));
  const statePs = host.state.players.map((p) => p.avatar);
  assert.deepEqual(statePs, ps, label + ": game state portraits differ from seats");
  // Bot names come from their portrait's matched pool.
  host.seats.forEach((s) => {
    if (!s.isHuman) {
      const pool = PORTRAIT_NAME_POOLS[s.avatar] || [];
      assert.ok(pool.includes(s.name) || / II$/.test(s.name), label + ": bot name " + s.name + " not in pool of portrait " + s.avatar);
    }
  });
  return ps;
}

const HUMAN_NAMES = ["Maya", "Yumi", "Noah", "Ruth"];
const mixes = [
  ["2H+2B", [0, 1]], ["2H+2B", [0, 2]], ["2H+2B", [0, 3]],
  ["3H+1B", [0, 1, 2]], ["3H+1B", [0, 1, 3]], ["3H+1B", [0, 2, 3]],
  ["4H+0B", [0, 1, 2, 3]],
];

let checks = 0;
let collisionsBefore = 0;
const ROUNDS = 300;
for (const [mix, humanSeats] of mixes) {
  for (let round = 0; round < ROUNDS; round++) {
    const host = makeHost(humanSeats, HUMAN_NAMES);
    await host.startMatch();
    assertDistinct(host, mix + " seats " + humanSeats.join(","));
    assert.deepEqual(host.seats.filter((s) => s.isHuman).map((s) => s.seatIndex), humanSeats);
    checks++;
  }
  console.log("PASS " + mix + " humans at seats [" + humanSeats.join(",") + "]: " + ROUNDS + " tables, 4 distinct portraits every time");
}

// Maya and Yumi at one table (the reported case): both get their own portrait.
{
  let mayaYumi = 0;
  for (let round = 0; round < ROUNDS; round++) {
    const host = makeHost([0, 2], ["Maya", "Yumi"]);
    await host.startMatch();
    const ps = assertDistinct(host, "Maya/Yumi");
    assert.equal(ps[0], 4, "Maya should get portrait 4 (her name pool)");
    assert.equal(ps[2], 6, "Yumi should get portrait 6 (her name pool)");
    mayaYumi++;
  }
  console.log("PASS Maya + Yumi: " + mayaYumi + " tables, Maya portrait 4, Yumi portrait 6, all 4 seats distinct");
}

// Drop -> bot substitution -> rejoin keeps the seat portrait; rejoining with a new uid too.
for (const [mix, humanSeats] of mixes) {
  const dropSeat = humanSeats.filter((i) => i !== 0)[mix === "3H+1B" && humanSeats[1] === 1 && humanSeats[2] === 3 ? 1 : 0];
  if (dropSeat === undefined) continue;
  for (let round = 0; round < 50; round++) {
    const host = makeHost(humanSeats, HUMAN_NAMES);
    await host.startMatch();
    const before = assertDistinct(host, mix + " before drop");
    const seat = host.seats[dropSeat];
    seat.connected = false;
    seat.disconnectedAt = Date.now() - 60000;
    await host.activateBotTakeover(dropSeat);
    assert.equal(host.seats[dropSeat].botControlled, true, "bot takeover did not happen");
    assert.deepEqual(portraitsOf(host), before, mix + ": bot substitution changed portraits");
    assertDistinct(host, mix + " after bot substitution");

    const token = seat.rejoinToken;
    const name = seat.name;
    await host.handleHostJoinRequest("uid-rejoin-" + round, { name, rejoinToken: token });
    assert.equal(host.seats[dropSeat].uid, "uid-rejoin-" + round, "rejoin did not restore the seat");
    assert.equal(host.seats[dropSeat].botControlled, false);
    assert.deepEqual(portraitsOf(host), before, mix + ": rejoin changed portraits");
    assertDistinct(host, mix + " after rejoin");
    checks++;
  }
  console.log("PASS " + mix + " drop seat " + dropSeat + ": bot substitution and rejoin kept all 4 portraits (50 rounds)");
}

// Host re-running assignment never changes portraits already given.
{
  const seats = [0, 1, 2, 3].map((i) => ({ seatIndex: i, name: HUMAN_NAMES[i], avatar: null }));
  const first = assignOnlineSeatPortraits(seats).slice();
  const again = assignOnlineSeatPortraits(seats).slice();
  assert.deepEqual(again, first);
  assert.equal(new Set(first).size, 4);
  console.log("PASS repeated assignment keeps existing portraits: " + JSON.stringify(first));
}

console.log("ONLINE PORTRAIT CHECK PASSED: " + checks + " table runs");
