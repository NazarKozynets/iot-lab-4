const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const rules = JSON.parse(fs.readFileSync(path.join(root, "model/conditions.json"), "utf8"));
const configs = Object.fromEntries(
	["warehouse", "csp"].map((name) => [
		name,
		fs.readFileSync(path.join(root, `configs/${name}.ios`), "utf8"),
	]),
);

function address(value) {
	return value.split(".").reduce((n, octet) => ((n << 8) | Number(octet)) >>> 0, 0);
}

function readEndpoint(tokens) {
	const type = tokens.shift();
	if (type === "any") return () => true;
	if (type === "host") {
		const host = tokens.shift();
		return (ip) => ip === host;
	}
	const network = address(type);
	const mask = ~address(tokens.shift());
	return (ip) => (address(ip) & mask) === (network & mask);
}

// Перевіряємо перший збіг, включно з неявною забороною в кінці ACL.
function permitted(config, acl, source, destination) {
	for (const line of config.split(/\r?\n/)) {
		const prefix = `access-list ${acl} `;
		if (!line.startsWith(prefix)) continue;
		const tokens = line.slice(prefix.length).split(/\s+/);
		const action = tokens.shift();
		if (acl >= 100) assert.equal(tokens.shift(), "ip");
		const matchesSource = readEndpoint(tokens);
		const matchesDestination = acl >= 100 ? readEndpoint(tokens) : () => true;
		if (matchesSource(source) && matchesDestination(destination)) return action === "permit";
	}
	return false;
}

const cases = [
	["CSP", 110, "209.165.200.226", "209.165.201.5", true],
	["CSP", 110, "172.18.1.10", "209.165.201.5", false],
	["CSP", 110, "172.18.1.11", "209.165.201.5", false],
	["CSP", 110, "198.51.100.10", "209.165.201.5", false],
	["CSP", 110, "198.51.100.10", "209.165.201.3", true],
	["Warehouse", 10, "172.18.1.5", "10.10.10.2", true],
	["Warehouse", 10, "209.165.201.5", "10.10.10.2", true],
	["Warehouse", 10, "198.51.100.10", "10.10.10.2", false],
	["Warehouse", 10, "172.18.1.10", "10.10.10.2", false],
];
for (const [router, acl, source, destination, expected] of cases) {
	assert.equal(permitted(configs[router.toLowerCase()], acl, source, destination), expected);
}

function device(file) {
	let now = 0;
	const context = {
		IoEClient: { setup() {}, reportStates() {} },
		uptime: () => now,
		delay() {},
		digitalWrite() {},
		customWrite() {},
		customRead: () => 0,
		attachInterrupt() {},
		getName: () => "test",
		getDeviceProperty: () => "",
		setDeviceProperty() {},
		HIGH: 1,
		LOW: 0,
	};
	vm.createContext(context);
	vm.runInContext(fs.readFileSync(path.join(root, "devices", file, "main.js"), "utf8"), context);
	context.setup();
	return { context, time: (value) => (now = value) };
}

const motion = device("motion-detector");
const siren = device("siren");
const trip = device("trip-sensor");
const states = new Map();
const mdSerial = rules[0].condition.conditions[0].serialNum;
const tsSerial = rules[1].condition.conditions[0].serialNum;
const lightSerial = rules[0].actions[0].serialNum;
const cameraSerial = rules[0].actions[1].serialNum;
const sirenSerial = rules[3].actions[0].serialNum;

function cycle() {
	states.set(`${mdSerial}/On`, String(motion.context.state));
	states.set(`${tsSerial}/On`, String(trip.context.state));
	for (const rule of rules) {
		if (!rule.enabled) continue;
		if (
			!rule.condition.conditions.every(
				(c) => states.get(`${c.serialNum}/${c.stateName}`) === c.value,
			)
		)
			continue;
		for (const action of rule.actions) {
			states.set(`${action.serialNum}/${action.stateName}`, action.stateValue);
			if (action.serialNum === sirenSerial)
				siren.context.IoEClient.onInputReceive(action.stateValue);
		}
	}
}

cycle();
assert.equal(states.get(`${lightSerial}/Status`), "0");
motion.context.mouseEvent(true, 0, 0, true);
cycle();
assert.equal(states.get(`${lightSerial}/Status`), "2");
assert.equal(states.get(`${cameraSerial}/On`), "1");
assert.equal(siren.context.state, 1);
motion.time(8);
motion.context.mouseEvent(true, 0, 0, true);
motion.time(10);
motion.context.loop();
assert.equal(motion.context.state, 1);
trip.context.mouseEvent(true, 60, 18, true);
motion.time(18);
motion.context.loop();
cycle();
assert.equal(siren.context.state, 0);
assert.equal(states.get(`${cameraSerial}/On`), "1");
trip.context.mouseEvent(false, 0, 0, false);
cycle();
assert.equal(states.get(`${lightSerial}/Status`), "0");
assert.equal(states.get(`${cameraSerial}/On`), "0");

console.log(
	`PASS: ${cases.length} ACL decisions; movement, repeated motion, timeout and two-sensor rules.`,
);
console.log(
	"This uses a stubbed IoE API. Packet Tracer packet transport and HTTPS are not exercised.",
);
