import {pair} from './pairing.js';
import {openRoom} from './network.js';
import {
	INK, TOWER_WIDTH,
	clamp, disc, drawBlob, drawBomb, drawBox, drawDigits, drawIce, drawLava, drawPlatform, drawScenery, drawShield,
	drawTower, hash, rect,
} from './art.js';
import {
	BOMB_FUSE, BOMB_RADIUS, COUNTDOWN, ITEMS, LAVA_START, PX_PER_METRE, ROCKET_SPEED, SELF_ITEMS,
	TICKS_PER_SECOND, WIDTH,
	boxPlace, build, createBody, createBot, createWorld, freeze, growWorld, isBombed, isBroken, lavaAt, moveLava,
	pickTarget, platformX, referee, rematchers, rollItem, shrink, stepBody, stepBot, takeBox, tiltSteering, warpTo,
	wrapDelta,
} from './sim.js';

const MAX_PLAYERS = 8;
const SEND_INTERVAL = 50; // ms
const BOT_NAMES = ['🤖 Chip', '🤖 Bolt', '🤖 Rusty'];
const REMATCH_SECONDS = 15; // to refuse, then it starts by itself
const LAVA_WARNING = 15 * PX_PER_METRE; // the lava chip changes its colour

const $ = (id) => document.getElementById(id);

// --- Room ---
// Opening the page hosts a new room, opening it with #CODE joins that one.
const roomFrom = (text) => text.split('#').pop().toUpperCase().replace(/[^A-Z0-9]/g, '');
const joinCode = roomFrom(location.hash);
let isHost = !joinCode;
const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // without lookalikes
const roomCode = joinCode || Array.from({length: 5}, () => letters[Math.floor(Math.random() * letters.length)]).join('');
const roomUrl = `${location.origin}${location.pathname}#${roomCode}`;
const hostId = `platform-jumper-${roomCode}`;

// --- State ---
// match and players belong to the host and are copied to everybody else.
// The course follows from match.seed, so it is never sent.
let match = {
	phase: 'lobby', round: isHost ? 0 : -1, seed: 0, solo: false, winner: null,
	t: -COUNTDOWN, lava: LAVA_START, lavaSpeed: 0,
	rematch: null, // {by, left} while somebody asks for one
};
let players = {};
let myId = isHost ? hostId : null;
let myName = localStorage.getItem('name') ?? '';

let world = createWorld(0);
let body = createBody(WIDTH / 2); // my own player, always simulated locally so controls never lag
let previousBody = body;
let startedAt = 0;
let tick = 0;
let camera = 0;
let views = {}; // smoothed positions of the other players
let news = {text: '', until: 0};
const keys = {left: false, right: false, down: false};
let tilt = 0; // from -1 (left) to 1 (right), only used while no key is pressed

const matchTime = (now = performance.now()) =>
	(match.phase === 'playing' ? Math.max(-COUNTDOWN, (now - startedAt) / 1000) : match.t);
const metres = (y) => `${Math.max(0, Math.round(y / PX_PER_METRE))} m`;
const nameOf = (player) => player.name || `Player ${player.number}`;

function beginRound(t) {
	world = createWorld(match.seed);
	body = previousBody = createBody(players[myId]?.x ?? WIDTH / 2);
	startedAt = performance.now() - t * 1000;
	tick = Math.floor(t * TICKS_PER_SECOND);
	camera = 0;
	views = {};
	news = {text: '', until: 0};
	stayAwake();
	releaseKeys(); // the touch buttons may have disappeared while they were pressed
}

// The timers start at 0, which is still ahead during the countdown
const isActive = (until, t) => t >= 0 && t < until;

function updateFrom(body, name, t) {
	const {x, y, best, item, shield, warp} = body;
	return {
		name, round: match.round, t, x, y, best, item, shield, warp,
		frozen: isActive(body.frozenUntil, t), small: isActive(body.smallUntil, t),
	};
}

const myUpdate = () => updateFrom(body, myName, matchTime());

// --- Host ---
const connections = new Map();
let joinedCount = 0;
let rematchEnds = 0;
const bots = new Map(); // they are ordinary players that the host moves
let botTick = 0;

function addPlayer(id) {
	joinedCount++;
	players[id] = {
		name: '', number: joinedCount, hue: (joinedCount * 137.5) % 360,
		x: WIDTH / 2, y: 0, best: 0, t: 0, warp: 0, item: null, shield: false, frozen: false, small: false,
		alive: false, // plays from the next round on
		rematch: null, // true or false once they have answered
	};
}

// Everybody else watches
function startRound(playing = Object.keys(players)) {
	for (const [id, player] of Object.entries(players)) {
		Object.assign(player, {
			x: WIDTH / 2 + (playing.indexOf(id) - (playing.length - 1) / 2) * 40,
			y: 0, best: 0, t: -COUNTDOWN, warp: 0, item: null, shield: false, frozen: false, small: false,
			alive: playing.includes(id), rematch: null,
		});
	}
	Object.assign(match, {
		phase: 'playing', round: match.round + 1, seed: Math.floor(Math.random() * 2 ** 32),
		solo: playing.length === 1, winner: null, t: -COUNTDOWN, lava: LAVA_START, lavaSpeed: 0, rematch: null,
	});
	beginRound(-COUNTDOWN);
	botTick = tick;
	for (const id of bots.keys()) bots.set(id, createBot(players[id].x, match.seed));
}

function setBots(wanted) {
	if (!wanted) {
		for (const id of bots.keys()) delete players[id];
		bots.clear();
	} else if (!bots.size) {
		for (const name of BOT_NAMES.slice(0, MAX_PLAYERS - Object.keys(players).length)) {
			addPlayer(name);
			Object.assign(players[name], {name, bot: true});
			bots.set(name, createBot(0, 0));
		}
	}
}

function moveBots() {
	const lastTick = Math.floor(matchTime() * TICKS_PER_SECOND);
	while (botTick < lastTick) {
		const t = ++botTick / TICKS_PER_SECOND;
		const lava = lavaAt(match, t);
		for (const [id, bot] of bots) {
			if (t <= 0 || !players[id].alive || bot.body.y < lava) continue;
			const item = stepBot(bot, $('botLevel').value, t, lava, players, id);
			applyUpdate(players[id], updateFrom(bot.body, id, t));
			if (item) resolveItem(id, item);
		}
	}
}

function answerRematch(id, wants) {
	if (match.phase !== 'over' || (!match.rematch && !wants)) return;
	if (!match.rematch) {
		Object.values(players).forEach((player) => (player.rematch = null));
		match.rematch = {by: id, left: REMATCH_SECONDS};
		rematchEnds = performance.now() + REMATCH_SECONDS * 1000;
	}
	players[id].rematch = wants;
}

// ponytail: guests report their own position and are trusted, fine among friends. Simulate on the host for public rooms.
function applyUpdate(player, update) {
	player.name = String(update.name ?? '').trim().slice(0, 12);
	if (match.phase !== 'playing' || update.round !== match.round || !player.alive) return;
	if (update.warp !== player.warp) return; // sent before they heard of being swapped
	for (const key of ['x', 'y', 'best', 't']) {
		if (Number.isFinite(update[key])) player[key] = update[key];
	}
	// An absurd height would freeze everybody else's browser, which generates the course up to there
	const highest = (matchTime() + COUNTDOWN) * TICKS_PER_SECOND * ROCKET_SPEED;
	player.y = Math.min(player.y, highest);
	player.best = Math.min(player.best, highest);
	player.item = Object.hasOwn(ITEMS, update.item ?? '') ? update.item : null;
	player.shield = Boolean(update.shield);
	player.frozen = Boolean(update.frozen);
	player.small = Boolean(update.small);
}

// Items that affect others go through the host, so everybody sees the same outcome
function resolveItem(id, item) {
	const user = players[id];
	if (match.phase !== 'playing' || !user.alive) return;
	if (item === 'bomb') {
		emit({type: 'bomb', by: id, x: user.x, y: user.y, at: matchTime() + BOMB_FUSE});
		return;
	}
	if (item === 'builder') {
		emit({type: 'builder', by: id, x: user.x, y: user.y});
		return;
	}
	if (item === 'lightning') {
		const targets = Object.keys(players).filter((other) => other !== id && players[other].alive);
		const blocked = targets.filter((other) => players[other].shield);
		blocked.forEach((other) => (players[other].shield = false));
		emit({type: 'lightning', by: id, blocked, targets: targets.filter((other) => !blocked.includes(other))});
		return;
	}
	const targetId = item === 'freeze' || item === 'swap' ? pickTarget(players, id, item) : undefined;
	if (!targetId) return;

	const target = players[targetId];
	if (target.shield) {
		target.shield = false;
		emit({type: 'blocked', by: id, target: targetId});
	} else if (item === 'freeze') {
		emit({type: 'freeze', by: id, target: targetId});
	} else {
		const places = {
			[id]: {x: target.x, y: target.y, warp: user.warp + 1},
			[targetId]: {x: user.x, y: user.y, warp: target.warp + 1},
		};
		Object.assign(user, places[id]);
		Object.assign(target, places[targetId]);
		emit({type: 'swap', by: id, target: targetId, places});
	}
}

function emit(event) {
	applyEvent(event);
	connections.forEach((connection) => connection.send({event}));
}

function acceptGuest(id, connection) {
	if (Object.keys(players).length >= MAX_PLAYERS) {
		connection.send({full: true});
		return;
	}
	connections.set(id, connection);
	addPlayer(id);
	connection.ondata = (update) => {
		if (!update) return;
		applyUpdate(players[id], update);
		if (update.use && update.round === match.round) resolveItem(id, update.use);
		if (typeof update.rematch === 'boolean') answerRematch(id, update.rematch);
	};
	connection.onclose = () => {
		connections.delete(id);
		delete players[id];
	};
}

function kick(id) {
	if (bots.delete(id)) {
		delete players[id];
		if (!bots.size) $('botLevel').value = '';
		return;
	}
	const connection = connections.get(id);
	if (!connection || !confirm(`Remove ${nameOf(players[id])} from the room?`)) return;
	connection.send({kicked: true});
	connection.ondata = null;
	connections.delete(id);
	delete players[id];
	setTimeout(() => connection.close(), 1000); // they close it themselves once they got the message
}

// What strangers see of this room, null if they can't join
function getListing() {
	const count = Object.keys(players).length;
	if (!$('publicRoom').checked || match.phase === 'playing' || count >= MAX_PLAYERS) return null;
	return {name: myName, players: count};
}

function hostTick() {
	applyUpdate(players[myId], myUpdate());
	if (match.phase === 'playing') {
		moveBots();
		moveLava(match, players, matchTime());
		referee(match, players);
	}
	if (match.rematch) {
		match.rematch.left = Math.ceil((rematchEnds - performance.now()) / 1000);
		const playing = rematchers(players, match.rematch.left <= 0);
		if (playing?.length) startRound(playing);
		else if (playing) match.rematch = null; // the answers stay, so whoever wanted one is told
	}
	connections.forEach((connection) => connection.send({match, players}));
}

// --- Guest ---
let hostConnection = null;
let connectionLost = false;
let turnedAway = false; // the room is full or the host removed me
let offlineGuest = false;

function turnAway(text) {
	turnedAway = true;
	hostConnection?.close();
	players = {};
	match = {...match, phase: 'lobby', rematch: null};
	setStatus(text);
}

function connectToHost(id, connection) {
	myId = id;
	hostConnection = connection;
	setStatus('');
	connection.ondata = (state) => {
		if (state.full) {
			turnAway('This room is full.');
			return;
		}
		if (state.kicked) {
			// ponytail: only this browser remembers it, players have no accounts that the host could ban
			if (!offlineGuest) localStorage.setItem('kicked', roomCode);
			turnAway('The host removed you from the room.');
			return;
		}
		if (state.event) {
			applyEvent(state.event);
			return;
		}
		const newRound = state.match.round !== match.round;
		({match, players} = state);
		if (newRound) beginRound(match.t);
	};
	connection.onclose = () => {
		if (turnedAway) return;
		connectionLost = true;
		match = {...match, phase: 'over', winner: null, rematch: null};
		setStatus('Lost the connection to the host.');
	};
}

// --- Items ---
// What it does to one player and their copy of the course
function affect(id, body, world, event, t) {
	const hit = event.target === id;
	if (event.type === 'bomb') world.bombs.push(event);
	if (event.type === 'builder' && event.by !== id) build(world, event); // their own is already there
	if (event.type === 'lightning' && event.targets.includes(id)) shrink(body, t);
	if ((event.type === 'blocked' && hit) || event.blocked?.includes(id)) body.shield = false;
	if (event.type === 'freeze' && hit) freeze(body, t);
	if (event.places?.[id]) warpTo(body, event.places[id]);
}

function applyEvent(event) {
	const t = matchTime();
	const mine = event.target === myId;
	const blockedByMe = (event.type === 'blocked' && mine) || event.blocked?.includes(myId);
	affect(myId, body, world, event, t);
	for (const [id, bot] of bots) {
		affect(id, bot.body, bot.world, event, t);
		if (event.places?.[id]) bot.target = null;
	}
	if (event.type === 'swap') {
		if (event.places[myId]) previousBody = {...body};
		for (const [id, {x, y}] of Object.entries(event.places)) views[id] = createView(x, y);
	}

	const by = event.by === myId ? 'You' : nameOf(players[event.by] ?? {name: 'Somebody'});
	const target = mine ? 'you' : nameOf(players[event.target] ?? {name: 'somebody'});
	const texts = {
		bomb: `💣 ${by} dropped a bomb`,
		blocked: `🛡️ ${mine ? 'You' : target} blocked ${by === 'You' ? 'you' : by}`,
		lightning: blockedByMe ? `🛡️ You blocked ${by}` : `⚡ ${by} shrank everybody else`,
		freeze: `❄️ ${by} froze ${target}`,
		swap: `🌀 ${by} swapped places with ${target}`,
	};
	if (texts[event.type]) announce(texts[event.type]);
}

function announce(text) {
	news = {text, until: matchTime() + 2};
}

function useItem() {
	const {item} = body;
	if (!item || match.phase !== 'playing' || !players[myId]?.alive) return;
	if ((item === 'swap' || item === 'freeze') && !pickTarget(players, myId, item)) {
		announce('Nobody is ahead of you');
		return;
	}
	body.item = null;
	if (SELF_ITEMS[item]) {
		SELF_ITEMS[item](body, matchTime());
		return;
	}
	if (item === 'builder') build(world, body); // don't wait for the host while falling
	if (isHost) resolveItem(myId, item);
	else hostConnection.send({...myUpdate(), use: item});
}

// --- Panel ---
let status = '';
let panelContent = '';
let panelRows = '';

function setStatus(text) {
	status = text;
}

function headline() {
	if (match.phase === 'lobby') return 'Platform\nJumper';
	if (connectionLost) return 'Game over';
	if (match.solo) return 'The lava got you';
	if (!players[match.winner]) return 'Nobody wins';
	return match.winner === myId ? 'You win!' : `${nameOf(players[match.winner])} wins!`;
}

// I want a rematch, but the others haven't answered yet
const isWaiting = () => Boolean(match.rematch && players[myId]?.rematch);

function mainButtonLabel() {
	if (connectionLost || turnedAway) return offlineGuest || turnedAway ? 'Back to lobby' : 'Rejoin';
	if (match.rematch) return isWaiting() ? `Rematch in ${match.rematch.left}` : `Join rematch (${match.rematch.left})`;
	if (match.phase === 'over') return match.solo ? 'Jump again' : 'Rematch';
	if (!isHost) return 'Waiting for the host…';
	return Object.keys(players).length > 1 ? 'Start' : 'Play solo';
}

function playerRow({id, hue, texts, mine}) {
	const item = document.createElement('li');
	item.classList.toggle('me', mine);
	const swatch = document.createElement('i');
	swatch.style.setProperty('--hue', hue);
	item.append(swatch, ...texts.map((text) => {
		const span = document.createElement('span');
		span.textContent = text;
		return span;
	}));
	if (id && isHost && !mine) {
		const button = document.createElement('button');
		button.textContent = '×';
		button.ariaLabel = `Remove ${texts[0]}`;
		button.onclick = () => kick(id);
		item.append(button);
	}
	return item;
}

function updatePanel() {
	const lobby = match.phase === 'lobby';
	const winner = players[match.winner];
	const list = Object.entries(players)
		.sort(([, a], [, b]) => (lobby ? a.number - b.number : (b === winner) - (a === winner) || b.best - a.best))
		.map(([id, player]) => ({
			id, hue: player.hue, mine: id === myId, bot: player.bot,
			texts: [nameOf(player), lobby ? '' : metres(player.best)],
		}));
	const company = list.some(({mine, bot}) => !mine && !bot);
	const me = players[myId];
	const best = me?.best;
	const asked = match.rematch && me?.rematch === null
		? `${nameOf(players[match.rematch.by] ?? {name: 'Somebody'})} wants a rematch. It starts in ${match.rematch.left} s.` : '';
	const note = status || (match.phase === 'over' && !match.rematch && me?.rematch ? 'Nobody else wants a rematch now.' : '');

	// Called every frame, so only touch the DOM if something changed
	const content = JSON.stringify([isHost, offlineGuest, match.phase, headline(), mainButtonLabel(), note, asked, list]);
	if (content === panelContent) return;
	panelContent = content;

	const playing = match.phase === 'playing';
	if (playing) $('invite').close();
	$('panel').hidden = playing;
	$('touchControls').hidden = !playing;
	$('hud').hidden = !playing;
	$('menu').className = lobby ? 'title' : 'card';
	$('headline').textContent = headline();
	$('me').hidden = $('slogan').hidden = $('nameInput').hidden = !lobby;
	$('result').textContent = metres(best ?? 0);
	$('result').hidden = lobby || !best;
	$('status').textContent = note;
	$('status').hidden = !note;
	$('rematchText').textContent = asked;
	if (!asked) $('rematch').close();
	else if (!$('rematch').open) $('rematch').showModal();
	$('mainButton').textContent = mainButtonLabel();
	$('mainButton').disabled = (lobby && !isHost && !turnedAway) || isWaiting();
	$('botLevel').hidden = !isHost;
	$('inviteButton').textContent = company ? 'Invite friends' : 'Play with friends';
	$('inviteButton').hidden = offlineGuest;
	$('offline').hidden = !lobby || (!isHost && !!hostConnection);
	$('pairHost').hidden = !isHost || list.length >= MAX_PLAYERS;
	$('pairGuest').hidden = company;
	$('publicOption').hidden = !isHost;
	$('joinForm').hidden = isHost && company; // that would close the room for the others
	$('leaveLink').hidden = isHost;
	// Not every time the countdown changes, that would swallow a tap on a button
	const rows = JSON.stringify([isHost, list]);
	if (rows === panelRows) return;
	panelRows = rows;
	document.querySelectorAll('.players').forEach((element) => {
		element.hidden = list.length < 2;
		element.replaceChildren(...list.map(playerRow));
	});
}

function leaveOffline() {
	hostConnection.onclose = null;
	hostConnection.close();
	hostConnection = null;
	offlineGuest = connectionLost = turnedAway = false;
	isHost = true;
	myId = hostId;
	players = {};
	joinedCount = 0;
	addPlayer(myId);
	match = {...match, phase: 'lobby', round: 0, winner: null};
	setStatus('');
	stopRoom = openRoom(roomCode, true, setStatus, acceptGuest, getListing);
}

async function updatePublicRooms() {
	if (!$('invite').open) return;
	const rooms = await fetch('rooms').then((response) => (response.ok ? response.json() : [])).catch(() => []);
	const others = rooms.filter(({code}) => code !== roomCode);
	show('publicRooms', JSON.stringify(others), (element) => element.replaceChildren(...others.map((room) => {
		const button = document.createElement('button');
		button.type = 'button';
		button.textContent = `Join ${room.name || `room ${room.code}`} (${room.players} of ${MAX_PLAYERS})`;
		button.onclick = () => (location.hash = room.code);
		return button;
	})));
}

function sendAnswer(wants) {
	if (isHost) answerRematch(myId, wants);
	else hostConnection.send({...myUpdate(), rematch: wants});
}

function setupPanel() {
	$('inviteButton').onclick = () => {
		$('invite').showModal();
		updatePublicRooms();
	};
	setInterval(updatePublicRooms, 3000);
	$('botLevel').onchange = () => setBots($('botLevel').value);
	$('rematchYes').onclick = () => sendAnswer(true);
	$('rematchNo').onclick = () => sendAnswer(false);
	$('rematch').oncancel = () => sendAnswer(false); // Escape
	$('pairHost').onclick = () => pair(true, acceptGuest);
	$('pairGuest').onclick = () => pair(false, (id, connection) => {
		if (connections.size || hostConnection) {
			connection.close();
			return;
		}
		$('invite').close();
		stopRoom();
		isHost = false;
		offlineGuest = true;
		$('botLevel').value = '';
		setBots('');
		players = {};
		match.round = -1;
		connectToHost(id, connection);
	});
	$('leaveLink').onclick = event => {
		if (!offlineGuest) return;
		event.preventDefault();
		leaveOffline();
	};
	$('roomCode').textContent = roomCode;
	if (window.qrcode) {
		const qr = qrcode(0, 'M');
		qr.addData(roomUrl);
		qr.make();
		$('qrCode').src = qr.createDataURL(6, 24);
	} else {
		$('qrCode').style.display = 'none';
	}

	$('nameInput').value = myName;
	$('nameInput').addEventListener('input', (event) => {
		myName = event.target.value;
		localStorage.setItem('name', myName);
	});
	$('mainButton').addEventListener('click', () => {
		if (offlineGuest && (connectionLost || turnedAway)) leaveOffline();
		else if (turnedAway) location.href = './';
		else if (connectionLost) location.reload();
		else if (match.phase === 'lobby') startRound();
		else sendAnswer(true);
	});
	$('shareButton').addEventListener('click', async () => {
		if (navigator.share) {
			await navigator.share({title: document.title, url: roomUrl}).catch(() => {}); // cancelled
		} else if (navigator.clipboard) {
			await navigator.clipboard.writeText(roomUrl);
			$('shareButton').textContent = 'Link copied!';
		} else {
			prompt('Send this link to your friends:', roomUrl);
		}
	});
	$('joinForm').addEventListener('submit', (event) => {
		event.preventDefault();
		location.hash = roomFrom($('codeInput').value);
	});
	window.addEventListener('hashchange', () => location.reload());
}

// --- Controls ---
const releaseKeys = () => Object.assign(keys, {left: false, right: false, down: false});

// Nobody touches the screen while tilting, so it would turn itself off
function stayAwake() {
	if ($('tilt').checked) navigator.wakeLock?.request('screen').catch(() => {});
}

function setupTilt() {
	const onTilt = ({beta, gamma}) => {
		tilt = tiltSteering(beta, gamma, screen.orientation?.angle ?? window.orientation ?? 0);
	};
	// Browsers only share the motion sensors over HTTPS
	$('tiltOption').hidden = hasKeyboard.matches || !isSecureContext || !window.DeviceOrientationEvent;
	$('tilt').addEventListener('change', async () => {
		tilt = 0;
		window.removeEventListener('deviceorientation', onTilt);
		stayAwake();
		if (!$('tilt').checked) return;
		// Only iPhones ask, and only after a tap
		const answer = await DeviceOrientationEvent.requestPermission?.().catch(() => 'denied');
		if (answer === 'denied') {
			$('tilt').checked = false;
			setStatus('Motion access is blocked. Reopen the browser to be asked again.');
		} else if ($('tilt').checked) {
			window.addEventListener('deviceorientation', onTilt);
		}
	});
}

function setupControls() {
	setupTilt();
	const keyNames = {arrowleft: 'left', a: 'left', arrowright: 'right', d: 'right', arrowdown: 'down', s: 'down'};
	const itemKeys = [' ', 'ArrowUp', 'w', 'W'];
	document.addEventListener('keydown', (event) => {
		if (match.phase !== 'playing' || !itemKeys.includes(event.key)) return;
		event.preventDefault();
		if (!event.repeat) useItem();
	});
	$('itemButton').addEventListener('pointerdown', useItem);

	const onKey = (event) => {
		const key = keyNames[event.key.toLowerCase()];
		if (!key || event.target.tagName === 'INPUT') return;
		keys[key] = event.type === 'keydown';
		if (match.phase === 'playing') event.preventDefault();
	};
	document.addEventListener('keydown', onKey);
	document.addEventListener('keyup', onKey);
	window.addEventListener('blur', releaseKeys);

	// Safari on iPhones ignores the viewport's user-scalable=no
	document.addEventListener('gesturestart', (event) => event.preventDefault());
	document.querySelectorAll('#touchControls button').forEach((button) => {
		button.addEventListener('contextmenu', (event) => event.preventDefault());
	});
	document.querySelectorAll('#touchControls [data-key]').forEach((button) => {
		button.addEventListener('pointerdown', () => (keys[button.dataset.key] = true));
		for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
			button.addEventListener(type, () => (keys[button.dataset.key] = false));
		}
	});
}

// --- Game loop ---
let lastFrame = performance.now();

function frame(now) {
	requestAnimationFrame(frame);
	const seconds = Math.min(0.1, (now - lastFrame) / 1000);
	lastFrame = now;

	// The time this frame is due, not when the code gets to run: otherwise movement jitters on a busy computer
	const t = matchTime(now);
	simulate(t);
	updateViews(t, seconds);
	render(t, seconds);
	updatePanel();
	const icon = ITEMS[body.item]?.icon ?? '🎁';
	if ($('itemButton').textContent !== icon) $('itemButton').textContent = icon;
	$('itemButton').disabled = !body.item;
}

function simulate(t) {
	const target = Math.floor(t * TICKS_PER_SECOND);
	if (target - tick > TICKS_PER_SECOND / 2) tick = target; // the tab was hidden, don't fast-forward
	while (tick < target) {
		tick++;
		const tickTime = tick / TICKS_PER_SECOND;
		previousBody = {...body};
		const lava = lavaAt(match, tickTime);
		if (tick <= 0 || !players[myId]?.alive || body.y < lava) continue;
		stepBody(body, {...keys, tilt}, world, tickTime, lava);
		if (body.landedAt === tickTime) {
			if (body.combo) puff(body.x, body.y, 12, ['#fff', '#ffd23f'], 80, 70);
			else puff(body.x, body.y, 4, ['#fff', '#d6dcf7'], 35, 14);
		}
		if (takeBox(body, world, tickTime)) body.item = rollItem(players, myId, Math.random());
	}
}

const createView = (x, y) => ({x, y, vx: 0, vy: 0, squash: 0, lean: 0});

function updateViews(t, seconds) {
	const follow = 1 - Math.exp(-seconds * 20);
	for (const [id, {x, y}] of Object.entries(players)) {
		const view = (views[id] ??= createView(x, y));
		const {x: oldX, y: oldY, vy: oldVy} = view;
		if (id === myId) {
			// My own player isn't smoothed but interpolated between the last two ticks
			const missing = 1 - clamp(t * TICKS_PER_SECOND - tick, 0, 1);
			view.x = body.x - wrapDelta(body.x - previousBody.x) * missing;
			view.y = body.y - (body.y - previousBody.y) * missing;
		} else {
			view.x += wrapDelta(x - view.x) * follow;
			view.y += (y - view.y) * follow;
		}
		if (!seconds) continue;
		view.vx = wrapDelta(view.x - oldX) / seconds;
		view.vy = (view.y - oldY) / seconds;
		if (oldVy < 0 && view.vy > 0) view.squash = 1; // just landed
		view.squash += ((view.vy > 0 ? -0.35 : -0.12) - view.squash) * Math.min(1, seconds * 9);
		view.lean += (clamp(-view.vx / 120, -3, 3) - view.lean) * Math.min(1, seconds * 8);
	}
}

// --- Rendering ---
// The world is drawn in art pixels and then scaled up, names go on top in full resolution
const SCALE = 0.425; // art pixels per px of the simulation
const SHAFT = WIDTH * SCALE;
const hasKeyboard = matchMedia('(pointer: fine)');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const ctx = $('gameCanvas').getContext('2d');
const g = document.createElement('canvas').getContext('2d');
const portrait = $('me').getContext('2d');
let zoom = 1; // screen pixels per art pixel
let shaftX = 0; // art pixels left of the course
let cameraY = 0; // camera in whole art pixels, so platforms don't jitter against each other
let particles = []; // {x, y, vx, vy, life, color, size}
let shakeUntil = 0;
const wasAlive = {}; // the last round they were seen alive in

const artX = (x) => Math.round(shaftX + x * SCALE);
const artY = (y) => Math.round(g.canvas.height + cameraY - y * SCALE);

function resize() {
	const {canvas} = ctx;
	canvas.width = Math.round($('stage').clientWidth * devicePixelRatio);
	canvas.height = Math.round($('stage').clientHeight * devicePixelRatio);
	// About 290 art pixels high, but the course and half of both towers always have to fit in
	zoom = Math.max(1, Math.min(Math.round(canvas.height / 290), Math.floor(canvas.width / (SHAFT + TOWER_WIDTH))));
	g.canvas.width = Math.ceil(canvas.width / zoom);
	g.canvas.height = Math.ceil(canvas.height / zoom);
	shaftX = Math.floor((g.canvas.width - SHAFT) / 2);
	$('hud').style.setProperty('--inset', `${Math.max(16, (shaftX + 6) * zoom / devicePixelRatio)}px`);
}

function puff(x, y, count, colors, spread, lift) {
	for (let i = 0; i < (calm ? count / 3 : count); i++) {
		particles.push({
			x, y, vx: (Math.random() * 2 - 1) * spread / SCALE, vy: Math.random() * lift / SCALE,
			life: 0.25 + Math.random() * 0.35, color: colors[i % colors.length], size: Math.random() < 0.4 ? 2 : 1,
		});
	}
}

function drawParticles(seconds) {
	particles = particles.filter((particle) => (particle.life -= seconds) > 0);
	for (const particle of particles) {
		particle.vy -= 280 * seconds;
		particle.x += particle.vx * seconds;
		particle.y += particle.vy * seconds;
		rect(g, particle.color, artX(particle.x), artY(particle.y), particle.size, particle.size);
	}
}

function render(t, seconds) {
	const clock = performance.now() / 1000; // for decoration, also runs in the lobby
	const lobby = match.phase === 'lobby';
	const ranking = Object.entries(players).sort(([, a], [, b]) => b.alive - a.alive || b.y - a.y);
	const me = players[myId];
	const focusId = me?.alive ? myId : match.winner ?? ranking[0]?.[0];
	const lava = lobby ? -70 + 5 * Math.sin(clock * 0.6) : lavaAt(match, t);

	// The camera only moves when the player leaves the middle of the screen
	const viewHeight = g.canvas.height / SCALE;
	const focusY = views[focusId]?.y ?? 0;
	const cameraTarget = Math.max(-80, focusY - 0.55 * viewHeight, Math.min(camera, focusY - 0.27 * viewHeight));
	camera += (cameraTarget - camera) * (1 - Math.exp(-seconds * 12));
	cameraY = Math.round(camera * SCALE);
	growWorld(world, camera + 2 * viewHeight);

	g.setTransform(1, 0, 0, 1, 0, 0);
	drawScenery(g, cameraY + 34, clock);
	if (clock < shakeUntil) g.setTransform(1, 0, 0, 1, Math.round(Math.random() * 4 - 2), 0);

	// Only the ground is visible in the lobby
	for (const platform of lobby ? world.platforms.slice(0, 1) : world.platforms) {
		const y = artY(platform.y);
		if (y < -10 || y > g.canvas.height + 4) continue;
		const aboutToBreak = world.bombs.some((bomb) => t < bomb.at && isBombed(platform, bomb));
		const kind = platform.width === WIDTH ? 'ground' : aboutToBreak ? 'cracked'
			: platform.built ? 'brick' : platform.range ? 'cloud' : 'grass';
		const shiver = aboutToBreak && !calm ? Math.floor(clock * 40) % 2 : 0;
		const left = artX(platformX(platform, Math.max(0, t)) - platform.width / 2) + shiver;
		g.globalAlpha = isBroken(world, platform, t) ? 0.2 : 1;
		drawPlatform(g, kind, left, y, platform.width * SCALE);
		g.globalAlpha = 1;
	}

	const names = [];
	if (!lobby) {
		for (const platform of world.platforms) {
			if (!platform.box || platform.taken || isBroken(world, platform, t)) continue;
			const {x, y} = boxPlace(platform);
			if (artY(y) > 0 && artY(y) < g.canvas.height + 20) drawBox(g, artX(x), artY(y) - 2);
		}
		world.bombs.forEach((bomb) => drawExplosive(bomb, t));
		for (const [id, player] of ranking.toReversed()) {
			drawPlayer(id, player, lava, clock);
			if (id !== myId) names.push([nameOf(player), views[id].x, views[id].y + (player.small ? 40 : 58)]);
		}
	}
	for (const [id, player] of ranking) {
		if (wasAlive[id] === match.round && !player.alive) splash(id, player, lava, clock);
		wasAlive[id] = player.alive && match.round;
	}
	drawParticles(seconds);

	// The towers hide players who are crossing from one side to the other
	for (const x of [shaftX - TOWER_WIDTH, shaftX + SHAFT]) drawTower(g, x, artY(0));
	if (!lobby) drawHeights();
	g.setTransform(1, 0, 0, 1, 0, 0); // the lava doesn't shake, that would leave a gap at the edge
	drawLava(g, artY(lava), clock, calm);
	if (!lobby) drawRail(ranking.filter(([, player]) => player.alive), lava);

	ctx.imageSmoothingEnabled = false;
	ctx.drawImage(g.canvas, 0, 0, g.canvas.width * zoom, g.canvas.height * zoom);
	names.forEach(([name, x, y]) => drawName(name, artX(x) * zoom, artY(y) * zoom));

	if (lobby) drawPortrait(me?.hue ?? 137.5, clock);
	if (match.phase === 'playing') updateHud(ranking, me, focusId, t);
}

function splash(id, player, lava, clock) {
	puff(views[id].x, lava, 34, ['#ffd23f', '#ff8a2b', '#e23d28', `hsl(${player.hue} 85% 70%)`], 80, 190);
	if (id === myId && !calm) shakeUntil = clock + 0.4;
}

function drawExplosive(bomb, t) {
	const left = bomb.at - t;
	const x = artX(bomb.x);
	const y = artY(bomb.y);
	if (left > 0) {
		drawBomb(g, x, y, Math.sin(left * 16) > 0);
	} else if (left > -0.3) {
		const radius = BOMB_RADIUS * SCALE * Math.min(1, -left / 0.15);
		g.globalAlpha = 0.9 + left * 2.6;
		disc(g, '#ff8a2b', x, y, Math.round(radius));
		disc(g, '#ffe27a', x, y, Math.round(radius * 0.7));
		disc(g, '#fff', x, y, Math.round(radius * 0.4));
		g.globalAlpha = 1;
	}
}

function drawPlayer(id, player, lava, clock) {
	const view = views[id];
	const blinking = hash(Math.floor(clock * 6) + player.number * 50) > 0.95;
	const mood = view.y - lava < 110 ? 'scared' : id === myId && body.combo > 1 ? 'joy' : blinking ? 'blink' : '';
	const y = artY(view.y);
	g.globalAlpha = player.alive ? 1 : 0.4;
	// Visible on both sides while crossing the edge of the screen
	for (const offset of [-WIDTH, 0, WIDTH]) {
		if (view.x + offset < -40 || view.x + offset > WIDTH + 40) continue;
		const x = artX(view.x + offset);
		drawBlob(g, x, y, player.hue, {
			squash: view.squash, look: clamp(view.vx / 260, -1, 1), lean: view.lean, mood, small: player.small,
		});
		if (player.frozen) drawIce(g, x, y);
		if (player.shield) drawShield(g, x, y);
	}
	g.globalAlpha = 1;
}

function drawName(name, x, y) {
	ctx.font = `${Math.round(Math.max(16 * devicePixelRatio, 8 * zoom))}px "Jersey 10", monospace`;
	ctx.textAlign = 'center';
	ctx.lineJoin = 'round';
	ctx.lineWidth = 4 * devicePixelRatio;
	ctx.strokeStyle = INK;
	ctx.strokeText(name, x, y);
	ctx.fillStyle = '#fff';
	ctx.fillText(name, x, y);
}

// A mark on the left tower every 10 metres
function drawHeights() {
	const step = 10 * PX_PER_METRE;
	for (let y = Math.max(step, Math.ceil(camera / step) * step); artY(y) > 0; y += step) {
		const label = String(y / PX_PER_METRE);
		rect(g, '#fff', shaftX - 5, artY(y), 5, 1);
		if (shaftX >= TOWER_WIDTH) drawDigits(g, label, shaftX - 7 - label.length * 4, artY(y) - 2, '#fff');
	}
}

// Shows on the right tower how far everybody is from the lava
function drawRail(alive, lava) {
	const space = g.canvas.width - shaftX - SHAFT;
	const x = shaftX + SHAFT + (space >= 16 ? 7 : Math.max(1, space - 9));
	const top = Math.round(g.canvas.height * 0.17);
	const bottom = Math.round(g.canvas.height * 0.86);
	const lowest = lava - 60;
	const highest = Math.max(lava + 610, ...alive.map(([id]) => views[id].y)) + 70;
	const railY = (y) => Math.round(bottom - clamp((y - lowest) / (highest - lowest), 0, 1) * (bottom - top));

	rect(g, INK, x - 1, top - 2, 8, bottom - top + 4);
	rect(g, '#fff', x, top - 1, 6, bottom - top + 2);
	rect(g, '#cfe6f5', x + 1, top, 4, bottom - top);
	rect(g, '#e23d28', x + 1, railY(lava), 4, bottom - railY(lava));
	rect(g, '#ffd23f', x + 1, railY(lava), 4, 1);
	for (const [id, player] of alive.toReversed()) {
		const size = id === myId ? 9 : 7;
		const left = x + 3 - (size >> 1);
		const y = railY(views[id].y) - (size >> 1);
		rect(g, INK, left - 1, y - 1, size + 2, size + 2);
		rect(g, `hsl(${player.hue} 85% 70%)`, left, y, size, size);
		rect(g, INK, left + 2, y + 3, 1, 2);
		rect(g, INK, left + size - 3, y + 3, 1, 2);
	}
}

// My blob in the lobby
function drawPortrait(hue, clock) {
	const beat = calm ? 0 : clock * 1.15 % 1;
	const jump = 4 * beat * (1 - beat);
	const landing = beat < 0.1 || beat > 0.95;
	portrait.clearRect(0, 0, 48, 36);
	drawPlatform(portrait, 'grass', 7, 28, 34);
	drawBlob(portrait, 24, 25 - jump * 4, hue, {
		squash: calm ? 0 : landing ? 0.5 : -0.18 * (1 - jump),
		look: Math.sin(clock * 0.8), lean: Math.sin(clock * 4) * 1.2,
		mood: hash(Math.floor(clock * 5)) > 0.93 ? 'blink' : 'joy',
	});
}

// Called every frame, so only touch the DOM if something changed
const shown = {};
function show(id, content, update = (element) => (element.textContent = content)) {
	if (shown[id] === content) return;
	shown[id] = content;
	update($(id));
}

function tipFor(me, focusId, t) {
	if (t < news.until) return news.text;
	if (!me?.alive) return players[focusId] ? `Watching ${nameOf(players[focusId])}` : '';
	if (match.round > 1) return '';
	if (t < 0) return `${hasKeyboard.matches ? 'Steer with ← → or A D. ' : ''}Go into one tower to come out of the other`;
	return t < 6 && !body.combo ? 'Land on the yellow pad to jump higher' : '';
}

function updateHud(ranking, me, focusId, t) {
	const focusY = views[focusId]?.y ?? 0;
	const lava = lavaAt(match, t);
	const item = me?.alive && ITEMS[body.item]?.icon;
	const effects = [['❄️', body.frozenUntil], ['⚡', body.smallUntil], ['🪶', body.featherUntil], ['🧲', body.magnetUntil]]
		.filter(([, until]) => me?.alive && isActive(until, t))
		.map(([icon, until]) => `${icon} ${Math.ceil(until - t)}`);

	show('height', metres(focusY));
	show('bonus', me?.alive && body.combo ? `Perfect ×${body.combo}` : '');
	show('carried', item && hasKeyboard.matches ? `${item} Space` : ''); // otherwise it's on the touch button
	show('effects', effects.join(' '));
	show('tip', tipFor(me, focusId, t));
	show('count', t < 0 ? String(Math.ceil(-t)) : t < 0.7 ? 'GO!' : '');
	show('lavaChip', camera > lava ? `Lava ${metres(focusY - lava)} below` : '');
	$('lavaChip').classList.toggle('near', camera - lava < LAVA_WARNING);

	const rows = match.solo ? [] : ranking.map(([id, player]) => ({
		hue: player.hue, mine: id === myId,
		texts: [
			id === myId ? 'You' : nameOf(player),
			player.alive ? metres(player.y) : '💀',
			player.alive && player.item ? ITEMS[player.item].icon : '',
		].filter(Boolean),
	}));
	show('ranking', JSON.stringify(rows), (element) => element.replaceChildren(...rows.map(playerRow)));
}

// --- Start ---
if (isHost) addPlayer(myId);
setupPanel();
setupControls();
new ResizeObserver(resize).observe($('stage'));
let stopRoom = () => {};
if (!isHost && localStorage.getItem('kicked') === roomCode) turnAway('The host removed you from this room.');
else stopRoom = openRoom(roomCode, isHost, setStatus, isHost ? acceptGuest : connectToHost, getListing);
// Not tied to rendering: rounds keep running while the host's tab is in the background
setInterval(() => {
	if (isHost) hostTick();
	else if (hostConnection?.open) hostConnection.send(myUpdate());
}, SEND_INTERVAL);
requestAnimationFrame(frame);
