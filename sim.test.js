// Run with: npm test
import assert from 'node:assert/strict';
import {
	BOT_LEVELS, ITEMS, LAVA_START, PX_PER_METRE, SELF_ITEMS,
	createBody, build, createBot, createWorld, freeze, growWorld, isBroken, lavaAt, moveLava, pickTarget, platformX, referee, rematchers,
	rollItem, shrink, stepBody, stepBot, takeBox, tiltSteering, wrapDelta,
} from './sim.js';

// Beginner: hops to the next platform. Expert: takes the highest one in range, aims for the centre and fast falls.
function climb(seed, expert) {
	const world = createWorld(seed);
	const body = createBody(200);
	let target = null;
	let landedAt = -1;
	let boxes = 0;
	const match = {t: 0, lava: LAVA_START, lavaSpeed: 0};
	const speeds = [];
	for (let tick = 1; tick <= 600 * 60; tick++) {
		const t = tick / 60;
		growWorld(world, body.y + 1000);
		if (body.landedAt !== landedAt || !target) {
			landedAt = body.landedAt;
			const above = world.platforms.filter((p) => p.y > body.y + 1);
			const apex = body.y + body.vy ** 2;
			const inRange = above.filter((p) => {
				const airtime = body.vy * 2 + Math.sqrt(Math.max(0, apex - p.y) * 4);
				return p.y < apex - 5 && Math.abs(wrapDelta(platformX(p, t) - body.x)) < (airtime - 8) * 5;
			});
			target = (expert && inRange.at(-1)) || above[0];
		}
		const dx = wrapDelta(platformX(target, t) - body.x - body.vx * 5);
		const input = {
			left: dx < -4,
			right: dx > 4,
			down: expert && body.vy <= 2 && body.y > target.y && Math.abs(dx) < 20,
		};
		if (tick % 3 === 0) moveLava(match, {me: {y: body.y, alive: true}}, t); // the host does it 20 times a second
		speeds.push(match.lavaSpeed);
		stepBody(body, input, world, t, lavaAt(match, t));
		// In a match at most every fifth box is a rocket, most other items don't help climbing
		if (takeBox(body, world, t) && ++boxes % 5 === 0) {
			SELF_ITEMS.rocket(body);
			target = null;
		}
		if (body.y < lavaAt(match, t)) {
			const last = speeds.slice(-5 * 60); // the final five seconds
			return {t, best: body.best, rush: last.reduce((sum, speed) => sum + speed) / last.length / (body.best / t)};
		}
	}
	assert.fail(`seed ${seed}: the lava never caught up`);
}

const seeds = Array.from({length: 40}, (_, i) => i * 7919);
const median = (values) => values.toSorted((a, b) => a - b)[values.length >> 1];

// Same seed, same course, no matter in which steps it was generated
const once = createWorld(42);
const stepwise = createWorld(42);
growWorld(once, 20000);
for (let y = 0; y <= 20000; y += 333) growWorld(stepwise, y);
growWorld(stepwise, 20000);
assert.deepEqual(once.platforms, stepwise.platforms.slice(0, once.platforms.length));

// Rounds end by themselves, and skill pays off
const beginner = seeds.map((seed) => climb(seed, false));
const expert = seeds.map((seed) => climb(seed, true));
const summary = (runs) => `${Math.round(median(runs.map((r) => r.t)))} s, ${Math.round(median(runs.map((r) => r.best)) / PX_PER_METRE)} m`;
console.log(`beginner ${summary(beginner)} | expert ${summary(expert)}`);
assert.ok(Math.min(...beginner.map((r) => r.t)) > 90);
assert.ok(Math.max(...expert.map((r) => r.t)) < 330); // no human climbs like this bot
// The lava squeezes slowly: when it catches somebody it's hardly faster than they climbed
assert.ok(Math.max(...[...beginner, ...expert].map((r) => r.rush)) < 1.5);
assert.ok(median(expert.map((r) => r.best)) > 2 * median(beginner.map((r) => r.best)));

// A centred landing jumps higher, an off-centre one resets the combo
const ground = createWorld(1);
const body = createBody(200);
stepBody(body, {}, ground, 0);
assert.equal(body.combo, 1);
const perfectJump = body.vy;
Object.assign(body, {x: 100, y: 0, vy: 0});
stepBody(body, {}, ground, 0);
assert.equal(body.combo, 0);
assert.ok(body.vy < perfectJump);

// Referee
const player = (y, extra) => ({y, t: 10, best: y, alive: true, ...extra});
const judge = (players, solo = false) => {
	const match = {phase: 'playing', winner: null, solo, t: 10, lava: 0, lavaSpeed: 100};
	referee(match, players);
	return match;
};
assert.equal(judge({a: player(500), b: player(600)}).phase, 'playing');
assert.equal(judge({a: player(500), b: player(-999)}).winner, 'a');
assert.equal(judge({a: player(-999, {best: 5}), b: player(-999, {best: 9})}).winner, 'b');
assert.equal(judge({a: player(500)}, true).phase, 'playing');
assert.equal(judge({a: player(500)}).winner, 'a'); // everybody else left
// Laggy players are judged by where the lava was on their clock, but only up to a second back
assert.equal(judge({a: player(-50), b: player(500)}).winner, 'b');
assert.equal(judge({a: player(-50, {t: 9.4}), b: player(500)}).phase, 'playing');
assert.equal(judge({a: player(-150, {t: 0}), b: player(500)}).winner, 'b');
assert.equal(judge({}).winner, null);
// Bots don't play on without people, but people play on against a bot
const bot = (y) => player(y, {bot: true});
assert.equal(judge({a: player(-999), b: bot(500), c: bot(600)}).winner, 'c');
assert.equal(judge({a: player(500), b: bot(600)}).phase, 'playing');

// A rematch waits for all answers or the end of the time. Only a no keeps players out, and it takes two if there are more
const vote = (answers, timeUp) => rematchers(Object.fromEntries(answers.map((rematch, i) => [i, {rematch}])), timeUp);
assert.equal(vote([true, true, null]), undefined);
assert.deepEqual(vote([true, false, null], true), ['0', '2']);
assert.deepEqual(vote([true, false, true]), ['0', '2']);
assert.deepEqual(vote([true, false]), []);
assert.deepEqual(vote([true, null], true), ['0', '1']);
assert.deepEqual(vote([null, null], true), []); // whoever asked has left
assert.deepEqual(vote([true]), ['0']);
assert.deepEqual(rematchers({me: {rematch: true}, bot: {rematch: null, bot: true}}), ['me', 'bot']); // bots always want to

// The lava follows the lowest player who is still alive, and hurries only if they are far ahead
const speedFor = (players) => {
	const match = {t: 10, lava: 0, lavaSpeed: 0};
	moveLava(match, players, 10);
	return match.lavaSpeed;
};
assert.equal(speedFor({a: player(500)}), speedFor({a: player(500), b: player(9000), c: player(-50, {alive: false})}));
assert.ok(speedFor({a: player(1500)}) > 2 * speedFor({a: player(500)}));

// Items: trailing players get the strong ones, attacks go to the player ahead
const race = {first: player(900), second: player(600), third: player(300), dead: player(950, {alive: false})};
const chance = (id, item) => Array.from({length: 1000}, (_, i) => rollItem(race, id, i / 1000)).filter((x) => x === item).length / 1000;
assert.equal(chance('first', 'swap'), 0);
assert.ok(chance('third', 'rocket') > 2 * chance('first', 'rocket'));
assert.ok(chance('second', 'rocket') > chance('first', 'rocket') && chance('second', 'rocket') < chance('third', 'rocket'));
assert.ok(Object.keys(ITEMS).every((item) => chance('second', item) > 0));
const soloItems = new Set(Array.from({length: 100}, (_, i) => rollItem({me: player(0)}, 'me', i / 100)));
assert.deepEqual([...soloItems].sort(), ['builder', 'feather', 'magnet', 'rocket']);
assert.equal(pickTarget(race, 'third', 'swap'), 'second');
assert.equal(pickTarget(race, 'first', 'swap'), undefined);
assert.equal(pickTarget(race, 'first', 'freeze'), 'second');

// A box can be taken once, and only with empty hands
const course = createWorld(3);
growWorld(course, 20000);
const box = course.platforms.find((platform) => platform.box);
const visitor = Object.assign(createBody(box.x), {y: box.y + 5});
assert.equal(takeBox({...visitor, item: 'bomb'}, course, 1), false);
assert.equal(takeBox(visitor, course, 1), true);
assert.equal(takeBox(visitor, course, 1), false);

// A bomb breaks platforms nearby when the fuse runs out, and they come back
const [floor, near] = course.platforms;
course.bombs.push({x: near.x, y: near.y, at: 10});
assert.deepEqual([9.9, 10, 14.9, 15].map((t) => isBroken(course, near, t)), [false, true, true, false]);
assert.equal(isBroken(course, floor, 10), false);
assert.equal(isBroken(course, course.platforms.at(-1), 10), false);

// Frozen players can't steer until it wears off
const victim = createBody(200);
freeze(victim, 0);
stepBody(victim, {right: true}, createWorld(1), 1);
assert.equal(victim.x, 200);
stepBody(victim, {right: true}, createWorld(1), 2.1);
assert.ok(victim.x > 200);

// Tilting steers the same way flat, upright and in landscape
for (const [beta, gamma, angle] of [[0, 30, 0], [40, 30, 0], [70, 90, 0], [20, -50, 90], [-20, 50, 270]]) {
	assert.equal(tiltSteering(beta, gamma, angle), 1);
	assert.equal(tiltSteering(angle ? -beta : beta, angle ? gamma : -gamma, angle), -1);
}
assert.equal(tiltSteering(40, 1, 0), 0);
// The further, the faster, but never faster than with the keys
const speedWith = (input) => {
	const runner = createBody(200);
	for (let tick = 1; tick <= 60; tick++) stepBody(runner, input, createWorld(1), tick / 60);
	return runner.vx;
};
const [slow, medium, fast] = [5, 10, 40].map((gamma) => speedWith({tilt: tiltSteering(40, gamma, 0)}));
assert.ok(0 < slow && slow < medium && medium < fast && fast <= speedWith({right: true}));
assert.equal(speedWith({left: true, tilt: 1}), speedWith({left: true})); // the buttons win

// How high one jump from the ground gets, in px
function jumpHeight(prepare) {
	const jumper = createBody(100);
	prepare(jumper);
	for (let tick = 1; tick <= 100; tick++) stepBody(jumper, {}, createWorld(1), tick / 60);
	return jumper.best;
}
const plainJump = jumpHeight(() => {});
assert.ok(jumpHeight((jumper) => SELF_ITEMS.feather(jumper, 0)) > 1.8 * plainJump);
const smallJump = jumpHeight((jumper) => shrink(jumper, 0));
assert.ok(smallJump < 0.8 * plainJump && smallJump > 150); // 150 is the largest gap

// An emergency platform catches the falling player who built it, and doesn't change the course above
const rescue = createWorld(1);
const faller = Object.assign(createBody(200), {y: 5000, vy: -20});
build(rescue, faller);
stepBody(faller, {}, rescue, 1);
assert.ok(faller.vy > 0);
growWorld(rescue, 20000);
assert.deepEqual(rescue.platforms.filter((p) => !p.built).slice(0, 50), (() => {
	const untouched = createWorld(1);
	growWorld(untouched, 20000);
	return untouched.platforms.slice(0, 50);
})());

// A magnet brings a box that is out of reach
const magnetCourse = createWorld(3);
growWorld(magnetCourse, 20000);
const far = magnetCourse.platforms.find((platform) => platform.box);
const collector = Object.assign(createBody(far.x), {y: far.y - 200});
const tries = () => Array.from({length: 30}, () => takeBox(collector, magnetCourse, 1)).some(Boolean);
assert.equal(tries(), false);
SELF_ITEMS.magnet(collector, 0);
assert.equal(tries(), true);

// Bots climb higher on every level, and use what they find
function botRun(level, seed) {
	const bot = createBot(200, seed);
	const random = createWorld(seed + 1).random;
	const match = {t: 0, lava: LAVA_START, lavaSpeed: 0};
	const race = {bot: {y: 0, alive: true}, rival: {y: 0, alive: true}};
	let used = 0;
	for (let tick = 1; tick <= 600 * 60; tick++) {
		const t = tick / 60;
		race.bot.y = bot.body.y;
		race.rival.y = bot.body.y + 100;
		if (tick % 3 === 0) moveLava(match, {bot: race.bot}, t);
		if (bot.body.y < lavaAt(match, t)) return {best: bot.body.best, used};
		if (stepBot(bot, level, t, lavaAt(match, t), race, 'bot', random)) used++;
	}
	assert.fail(`${level} bot: the lava never caught up`);
}
const levels = Object.keys(BOT_LEVELS).map((level) => seeds.slice(0, 15).map((seed) => botRun(level, seed)));
const heights = levels.map((runs) => median(runs.map((run) => run.best)) / PX_PER_METRE);
console.log(`bots ${heights.map(Math.round).join(', ')} m`);
assert.ok(heights[1] > 1.2 * heights[0] && heights[2] > 1.2 * heights[1]);
assert.ok(levels.flat().every((run) => run.used > 0));
console.log('ok');
