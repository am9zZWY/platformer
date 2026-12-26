// Game rules only: no DOM, no network, so every client and the tests run the same code.
// y points up (0 = ground), a player's x/y is the centre of their feet, speeds are px per tick.

export const WIDTH = 400;
export const PLAYER_SIZE = 30;
export const TICKS_PER_SECOND = 60;
export const PX_PER_METRE = 30;
export const COUNTDOWN = 3; // match time starts at -COUNTDOWN, everybody can move from 0

// Tuning knobs. sim.test.js checks that rounds still last 2-3 minutes after changing them.
const GRAVITY = 0.5;
const JUMP = 15;
const COMBO_JUMP = 0.5; // extra jump speed per combo step
export const MAX_COMBO = 5;
const PERFECT_RANGE = 9; // px from the platform's centre
const ACCELERATION = 0.7;
const FRICTION = 0.86;
const MAX_SPEED = 6.5;
const FAST_FALL = 2.5; // gravity multiplier while holding down
const MAX_FALL = 20;
export const LAVA_START = -300;
// The lava's own speed, in px per second. It ends the round once it is faster than the climbers.
const lavaPace = (t) => 60 + t;
// If the lowest player is further away than this (px), it hurries to catch up. That happens off-screen, so it's
// always close enough to be a threat, but never comes racing in.
const lavaDistance = (t) => Math.max(350, 1000 - 3.6 * t);
const LAVA_CATCH_UP = 0.5; // extra px per second for every px too far away
const LAVA_MAX_CATCH_UP = 600; // px per second
const BOX_CHANCE = 0.18; // per platform
export const ROCKET_SPEED = 30; // nothing climbs faster
const FREEZE_SECONDS = 2;
const FEATHER_SECONDS = 5;
const FEATHER_GRAVITY = 0.5;
const SHRINK_SECONDS = 5;
const SMALL_JUMP = 0.85; // still clears the largest gap
const MAGNET_SECONDS = 5;
const MAGNET_RANGE = 220;
const MAGNET_SPEED = 24; // faster than any player
export const BOMB_FUSE = 1.5; // seconds
export const BOMB_RADIUS = 130;
const REPAIR_SECONDS = 5; // bombed platforms come back, otherwise nobody could climb past the hole

// Weights in the lottery for the leader and for the last player, everybody else is in between.
// Without opponents only the solo items come up.
export const ITEMS = {
	bomb: {icon: '💣', leader: 3, last: 1},
	shield: {icon: '🛡️', leader: 3, last: 1},
	freeze: {icon: '❄️', leader: 2, last: 3},
	swap: {icon: '🌀', leader: 0, last: 3},
	lightning: {icon: '⚡', leader: 0, last: 2},
	rocket: {icon: '🚀', leader: 1, last: 3, solo: true},
	feather: {icon: '🪶', leader: 1, last: 2, solo: true},
	builder: {icon: '🧱', leader: 2, last: 2, solo: true},
	magnet: {icon: '🧲', leader: 1, last: 1, solo: true},
};

// The host moves the lava, everybody else gets its height and speed at match.t and fills in the time in between
export const lavaAt = (match, t) => match.lava + match.lavaSpeed * (t - match.t);

export function moveLava(match, players, t) {
	match.lava = lavaAt(match, t);
	match.t = t;
	const heights = Object.values(players).filter((player) => player.alive).map((player) => player.y);
	if (t <= 0 || !heights.length) return;
	const tooFar = Math.min(...heights) - match.lava - lavaDistance(t);
	match.lavaSpeed = lavaPace(t) + Math.max(0, Math.min(LAVA_MAX_CATCH_UP, tooFar * LAVA_CATCH_UP));
}

const wrapX = (x) => ((x % WIDTH) + WIDTH) % WIDTH;
// Shortest signed distance on a screen that wraps around
export const wrapDelta = (dx) => wrapX(dx + WIDTH / 2) - WIDTH / 2;

// mulberry32: Math.random() can't be seeded, and all clients must build the same course
function seededRandom(seed) {
	return () => {
		seed = (seed + 0x6d2b79f5) | 0;
		let z = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		z = (z + Math.imul(z ^ (z >>> 7), 61 | z)) ^ z;
		return ((z ^ (z >>> 14)) >>> 0) / 2 ** 32;
	};
}

export function createWorld(seed) {
	return {
		random: seededRandom(seed),
		platforms: [{x: WIDTH / 2, y: 0, width: WIDTH, range: 0, speed: 0}],
		height: 0, // of the highest generated platform
		bombs: [], // {x, y, at}
	};
}

// Platforms are generated strictly bottom to top, so the result only depends on the seed.
// ponytail: never cleaned up, a round is only a few hundred platforms. Drop the ones under the lava for Endless mode.
export function growWorld(world, height) {
	const {random, platforms} = world;
	while (world.height < height) {
		const x = 40 + random() * (WIDTH - 80);
		const moving = random() < 0.3;
		// The largest gap (150) stays well below a plain jump (225), so the next platform is always reachable
		world.height += 50 + random() * (50 + Math.min(50, world.height / 200));
		platforms.push({
			x,
			y: world.height,
			width: 80,
			range: moving ? Math.min(50 + random() * 50, x - 40, WIDTH - 40 - x) : 0,
			speed: 1 + random(),
		});
		// Mystery boxes are a detour: on a small platform at the opposite side of the screen
		if (random() < BOX_CHANCE) {
			const boxX = Math.max(20, Math.min(WIDTH - 20, wrapX(x + WIDTH / 2)));
			platforms.push({x: boxX, y: world.height, width: 40, range: 0, speed: 0, box: true});
		}
	}
}

export const platformX = (platform, t) => platform.x + platform.range * Math.sin(platform.speed * t);

// Everybody works this out from the list of bombs, so broken platforms don't have to be sent
export const isBombed = (platform, bomb) => platform.width < WIDTH &&
	Math.hypot(wrapDelta(platformX(platform, bomb.at) - bomb.x), platform.y - bomb.y) < BOMB_RADIUS;
export const isBroken = (world, platform, t) =>
	world.bombs.some((bomb) => t >= bomb.at && t < bomb.at + REPAIR_SECONDS && isBombed(platform, bomb));

export const createBody = (x) => ({
	x, y: 0, vx: 0, vy: 0, combo: 0, best: 0, landedAt: -1,
	item: null, shield: false, frozenUntil: 0, smallUntil: 0, featherUntil: 0, magnetUntil: 0,
	warp: 0, // counts swaps, so the host can tell positions from before and after one apart
});

// How a tilted phone steers: from -1 (full speed left) to 1 (right). beta and gamma are from a deviceorientation event,
// angle is the rotation of the screen, all in degrees. It takes the part of gravity that pulls to the right of the
// screen, so it doesn't matter whether the phone lies flat or stands upright.
const TILT_START = 0.02; // sine of about 1 degree, raise it if players drift while they hold the phone straight
const TILT_FULL = 0.3; // full speed, lower means more sensitive. 17 degrees lying flat, 25 at a normal reading angle
export function tiltSteering(...degrees) {
	const [beta, gamma, angle] = degrees.map((value) => value * Math.PI / 180);
	const pull = Math.cos(beta) * Math.sin(gamma) * Math.cos(angle) + Math.sin(beta) * Math.sin(angle);
	return Math.sign(pull) * Math.max(0, Math.min(1, (Math.abs(pull) - TILT_START) / (TILT_FULL - TILT_START)));
}

export function stepBody(body, input, world, t, lava) {
	const direction = (input.right ? 1 : 0) - (input.left ? 1 : 0);
	if (t < body.frozenUntil) {
		body.vx = 0;
	} else if (direction) {
		const turning = body.vx * direction < 0 ? 2 : 1;
		body.vx = Math.max(-MAX_SPEED, Math.min(MAX_SPEED, body.vx + direction * ACCELERATION * turning));
	} else {
		// Without tilting it slows down to 0, with it to the speed that belongs to the angle
		body.vx = body.vx * FRICTION + (input.tilt ?? 0) * MAX_SPEED * (1 - FRICTION);
	}
	body.x = wrapX(body.x + body.vx);

	const previousY = body.y;
	const gravity = GRAVITY * (input.down ? FAST_FALL : 1) * (t < body.featherUntil ? FEATHER_GRAVITY : 1);
	body.vy = Math.max(-MAX_FALL, body.vy - gravity);
	body.y += body.vy;
	body.best = Math.max(body.best, body.y);
	if (body.vy > 0) return;

	const small = t < body.smallUntil;
	const size = small ? PLAYER_SIZE / 2 : PLAYER_SIZE;
	for (const platform of world.platforms) {
		// Swept check, so fast falling can't tunnel through. Platforms under the lava are gone.
		if (platform.y > previousY || platform.y < body.y || platform.y < lava) continue;
		const offset = Math.abs(wrapDelta(body.x - platformX(platform, t)));
		if (offset >= (platform.width + size) / 2 || isBroken(world, platform, t)) continue;

		body.combo = offset <= PERFECT_RANGE ? Math.min(MAX_COMBO, body.combo + 1) : 0;
		body.y = platform.y;
		body.vy = (JUMP + COMBO_JUMP * body.combo) * (small ? SMALL_JUMP : 1);
		body.landedAt = t;
		return;
	}
}

// --- Items ---

// Boxes are taken per player: everybody finds the same ones, no matter who comes first
export function takeBox(body, world, t) {
	if (body.item) return false;
	for (const platform of world.platforms) {
		if (!platform.box || platform.taken || isBroken(world, platform, t)) continue;
		const {x, y} = boxPlace(platform);
		const dx = wrapDelta(body.x - x);
		const dy = body.y - y;
		if (Math.abs(dx) < PLAYER_SIZE - 4 && Math.abs(dy) < PLAYER_SIZE - 4) {
			platform.taken = true;
			return true;
		}
		const distance = Math.hypot(dx, dy);
		if (t < body.magnetUntil && distance < MAGNET_RANGE) {
			const step = Math.min(1, MAGNET_SPEED / distance);
			platform.pulledTo = {x: wrapX(x + dx * step), y: y + dy * step};
		}
	}
	return false;
}

export const boxPlace = (platform) => platform.pulledTo ?? platform;

// roll is a random number from 0 to 1
export function rollItem(players, id, roll) {
	const others = Object.keys(players).filter((other) => other !== id && players[other].alive);
	const ahead = others.filter((other) => players[other].y > players[id].y).length / (others.length || 1);
	const pool = Object.entries(ITEMS).filter(([, {solo}]) => solo || others.length);
	const weights = pool.map(([item, {leader, last}]) => [item, leader + (last - leader) * ahead]);
	let rest = roll * weights.reduce((sum, [, weight]) => sum + weight, 0);
	return weights.find(([, weight]) => (rest -= weight) < 0)?.[0] ?? 'rocket';
}

// The next player ahead. The leader can still freeze their closest pursuer, but has nobody to swap with.
export function pickTarget(players, id, item) {
	const others = Object.keys(players)
		.filter((other) => other !== id && players[other].alive)
		.sort((a, b) => players[a].y - players[b].y);
	return others.find((other) => players[other].y > players[id].y) ?? (item === 'freeze' ? others.at(-1) : undefined);
}

// Items that only change the player who uses them
export const SELF_ITEMS = {
	rocket: (body) => (body.vy = ROCKET_SPEED),
	shield: (body) => (body.shield = true),
	feather: (body, t) => (body.featherUntil = t + FEATHER_SECONDS),
	magnet: (body, t) => (body.magnetUntil = t + MAGNET_SECONDS),
};

export const freeze = (body, t) => (body.frozenUntil = t + FREEZE_SECONDS);
export const shrink = (body, t) => (body.smallUntil = t + SHRINK_SECONDS);
export const build = (world, {x, y}) => world.platforms.push({x, y: y - 12, width: 80, range: 0, speed: 0, built: true});
// The little hop gives both players a moment to find their feet
export const warpTo = (body, place) => Object.assign(body, place, {vx: 0, vy: 10});

// Who plays the rematch: bots and everybody who doesn't refuse in time. Undefined while somebody can still answer, nobody if
// only one of several players is left or whoever asked is gone.
export function rematchers(players, timeUp) {
	const ids = Object.keys(players);
	if (!ids.some((id) => players[id].rematch)) return [];
	if (!timeUp && ids.some((id) => players[id].rematch === null && !players[id].bot)) return undefined;
	const playing = ids.filter((id) => players[id].rematch !== false);
	return playing.length > 1 || ids.length === 1 ? playing : [];
}

// Run by the host only. Eliminates players and ends the match.
export function referee(match, players) {
	const alive = Object.keys(players).filter((id) => players[id].alive);
	// Judge players by their own clock so lag doesn't kill them, but give up on silent ones after a second
	const burned = alive.filter((id) => players[id].y < lavaAt(match, Math.max(players[id].t, match.t - 1)));
	burned.forEach((id) => (players[id].alive = false));

	const left = alive.filter((id) => players[id].alive);
	// Nobody has to watch bots finish the round among themselves
	if (left.length > (match.solo ? 0 : 1) && left.some((id) => !players[id].bot)) return;
	match.phase = 'over';
	// If the last ones burn together or only bots are left, the highest climber wins
	match.winner = (left.length ? left : burned).sort((a, b) => players[b].best - players[a].best)[0] ?? null;
}

// --- Bots ---
// They play by the same rules as everybody else, the levels only differ in how well they do it.
// aim: px they can be off the centre of a normal platform, dawdle: seconds before they steer after landing,
// climb: from 0 (always the next platform) to 1 (the highest one within reach), hold: seconds they keep an item.
// Alone they typically reach 650, 900 and 1360 m.
export const BOT_LEVELS = {
	easy: {aim: 45, climb: 0.1, dawdle: 0.3, hold: 6},
	medium: {aim: 28, climb: 0.4, dawdle: 0.15, hold: 3},
	hard: {aim: 16, climb: 0.75, dawdle: 0.05, hold: 1.5},
};

// Every bot has its own copy of the course, because boxes are taken per player
export const createBot = (x, seed) => ({
	body: createBody(x), world: createWorld(seed), landedAt: null, target: null, miss: 0, steerAt: 0, useAt: 0,
});

function pickPlatform({body, world}, {climb}, t, lava, random) {
	const reachable = world.platforms.filter((platform) => {
		const rise = platform.y - body.y + (platform.y > body.y ? 10 : 0); // don't count on the last few px of a jump
		const ticks = (body.vy + Math.sqrt(body.vy ** 2 - 2 * GRAVITY * rise)) / GRAVITY; // NaN if it's too high
		const landing = t + ticks / TICKS_PER_SECOND;
		return ticks > 0 && platform.y > lava && !isBroken(world, platform, landing)
			&& Math.abs(wrapDelta(platformX(platform, landing) - body.x)) < Math.max(platform.width / 2, (ticks - 8) * 5);
	}).sort((a, b) => a.y - b.y);
	const above = reachable.filter(({y}) => y > body.y + 1);
	const box = !body.item && above.find((platform) => platform.box && !platform.taken);
	const greed = Math.max(0, Math.min(1, climb + (random() - 0.5) * 0.5));
	return box || above[Math.round((above.length - 1) * greed)] || reachable.at(-1);
}

// Returns the item if it used one that the host has to resolve
export function stepBot(bot, level, t, lava, players, id, random = Math.random) {
	const {body, world} = bot;
	const {aim, dawdle, hold} = BOT_LEVELS[level];
	growWorld(world, body.y + 1000);
	const landed = body.landedAt !== bot.landedAt;
	if (landed || !bot.target || (body.vy < 0 && body.y < bot.target.y)) {
		bot.landedAt = body.landedAt;
		bot.target = pickPlatform(bot, BOT_LEVELS[level], t, lava, random);
		bot.miss = (random() * 2 - 1) * aim * (bot.target?.width ?? 0) / 80;
		if (landed) bot.steerAt = t + dawdle;
	}
	const {target} = bot;
	const dx = target && t >= bot.steerAt ? wrapDelta(platformX(target, t) + bot.miss - body.x - body.vx * 5) : 0;
	stepBody(body, {left: dx < -4, right: dx > 4}, world, t, lava);

	if (takeBox(body, world, t)) {
		body.item = rollItem(players, id, random());
		bot.useAt = t + hold * (0.5 + random());
	}
	const {item} = body;
	if (!item || t < bot.useAt) return null;
	if (item === 'builder' && body.vy > 0) return null; // it only helps while falling
	if ((item === 'swap' || item === 'freeze') && !pickTarget(players, id, item)) return null;
	body.item = null;
	bot.target = null; // a rocket or a new platform changes what is within reach
	if (item === 'builder') build(world, body);
	SELF_ITEMS[item]?.(body, t);
	return SELF_ITEMS[item] ? null : item;
}
