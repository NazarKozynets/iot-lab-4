var state = 0;

function setup() {
	IoEClient.setup({
		type: "Trip Sensor",
		states: [
			{
				name: "On",
				type: "bool",
				controllable: false,
			},
		],
	});

	state = restoreProperty("state", 0);
	setState(state);
}

function restoreProperty(propertyName, defaultValue) {
	var value = getDeviceProperty(getName(), propertyName);
	if (!(value === "" || value == "undefined")) {
		if (typeof defaultValue == "number") value = Number(value);

		setDeviceProperty(getName(), propertyName, value);
		return value;
	}

	return defaultValue;
}

function mouseEvent(pressed, x, y, firstPress) {
	if (x > 42 && x < 109 && y > 12 && y < 25) setState(1);
	else setState(0);
}

function setState(newState) {
	state = newState;
	digitalWrite(1, state ? HIGH : LOW);
	IoEClient.reportStates(state);
	setDeviceProperty(getName(), "state", state ? 1 : 0);
}
