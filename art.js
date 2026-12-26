// Pixel art only: no game state. Everything is drawn into a small canvas that game.js scales up by a whole number.
// Coordinates are art pixels from the top left, altitudes are art pixels above the ground.

export const INK = '#241a45';
const NIGHT = 7650; // altitude, about 600 m

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

// Looks random, but is the same every time
export const hash = (n) => {
	const s = Math.sin(n * 127.1) * 43758.5453;
	return s - Math.floor(s);
};

export function rect(g, color, x, y, width, height) {
	g.fillStyle = color;
	g.fillRect(Math.round(x), Math.round(y), Math.round(width), Math.round(height));
}

export function disc(g, color, x, y, radius) {
	for (let row = -radius; row <= radius; row++) {
		const half = Math.floor(Math.sqrt(radius * radius - row * row));
		rect(g, color, x - half, y + row, half * 2, 1);
	}
}

function sprite(width, height, draw) {
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	draw(canvas.getContext('2d'));
	return canvas;
}

// --- Scenery ---
// Bottom to top: warm morning, day, dusk, night
const SKY_COLORS = [
	'#fff0b3', '#c9efc2', '#8fe0d2', '#6fcdea', '#55b4ee', '#5a9cec', '#8f9cec', '#d99adf',
	'#ff9fa8', '#f77f8f', '#c05a96', '#85429a', '#532f8a', '#34236f', '#211a55', '#171342',
];
const SKY_HEIGHT = 1100;
const DITHER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

const sky = sprite(4, SKY_HEIGHT, (g) => {
	const last = SKY_COLORS.length - 1;
	for (let y = 0; y < SKY_HEIGHT; y++) {
		const position = (1 - y / SKY_HEIGHT) * last;
		const band = Math.floor(position);
		const blend = clamp((position - band - 0.5) * 2.2 + 0.5, 0, 1) * 16;
		for (let x = 0; x < 4; x++) {
			const next = blend > DITHER[(y % 4) * 4 + x] + 0.5 ? 1 : 0;
			rect(g, SKY_COLORS[Math.min(last, band + next)], x, y, 1, 1);
		}
	}
});

const clouds = [0, 1, 2].map((variant) => sprite(70, 26, (g) => {
	for (const [color, lift] of [['#d6dcf7', 0], ['#ffffff', 3]]) {
		g.save();
		g.beginPath();
		g.rect(0, 0, 70, 25 - lift); // flat bottom
		g.clip();
		for (const [x, y, radius] of [[14, 18, 8], [26, 13, 11], [40, 15, 10], [53, 19, 7], [33, 19, 7]]) {
			disc(g, color, x + variant * 2, y - (variant === 1 ? 1 : 0) - lift, radius - (variant === 2 ? 2 : 0));
		}
		g.restore();
	}
}));

const HILLS = [
	{color: '#7fcfb4', speed: 0.12, base: 34, size: 46},
	{color: '#4fae93', speed: 0.22, base: 22, size: 30},
	{color: '#2f8578', speed: 0.36, base: 12, size: 20},
];

export function drawScenery(g, altitude, clock) {
	const {width, height} = g.canvas;
	const progress = clamp(altitude / NIGHT, 0, 1);
	const dark = clamp((progress - 0.55) * 3, 0, 1);

	const skyTop = Math.round((1 - progress) * (height - SKY_HEIGHT));
	for (let x = 0; x < width; x += 4) g.drawImage(sky, x, skyTop);

	for (let i = 0; i < 90; i++) {
		if (dark <= 0.2 + hash(i + 7) * 0.8) continue;
		const y = (hash(i) * height * 1.4 + altitude * 0.05) % (height * 1.4);
		const twinkle = hash(i + Math.floor(clock * 2)) > 0.12;
		const size = i % 9 ? 1 : 2;
		rect(g, twinkle ? '#fff' : '#b99bff', hash(i + 31) * width, y, size, size);
	}
	// The sun sets while you climb
	disc(g, '#fff7d6', Math.round(width * 0.78), Math.round(height * (0.3 + 1.6 * progress)), 15);

	for (const {color, speed, base, size} of HILLS) {
		const bottom = height - base - 28 + altitude * speed;
		if (bottom - size > height) continue;
		for (let x = 0; x < width; x += 2) {
			const u = x - width / 2 + 900;
			const y = bottom - Math.abs(Math.sin(u * 0.017 + speed * 30)) * size - Math.sin(u * 0.06 + speed * 9) * 4
				- (x / 2 % 3) * speed * 4;
			if (y < height) rect(g, color, x, y, 2, height - y);
		}
	}

	g.globalAlpha = 0.92 - 0.57 * dark;
	const cloudY = (i) => height - (330 + i * 150 + hash(i) * 60 - altitude) * 0.55 - 20;
	for (let i = Math.max(0, Math.floor((altitude - 450) / 150)); cloudY(i) > -60; i++) {
		const drift = hash(i + 5) * (width + 70) + clock * (2 + hash(i) * 3);
		g.drawImage(clouds[i % 3], Math.round(drift % (width + 70) - 70), Math.round(cloudY(i)));
	}
	g.globalAlpha = 1;
}

// The moss fades while you climb
export const TOWER_WIDTH = 26;
const TOWER_TILE = 80;
const towers = [
	{stone: '#4f7d6c', gap: '#3a6259', light: '#6a9b80', moss: '#55b35d'},
	{stone: '#7486a8', gap: '#5b6b90', light: '#94a6c2', moss: '#6fbf8a'},
	{stone: '#7a5c92', gap: '#5f4579', light: '#9a78ab'},
	{stone: '#443a7c', gap: '#332a63', light: '#5a4f96'},
].map(({stone, gap, light, moss}, zone) => sprite(TOWER_WIDTH, TOWER_TILE, (g) => {
	rect(g, gap, 0, 0, TOWER_WIDTH, TOWER_TILE);
	for (let row = 0; row < 10; row++) {
		for (let x = -(row % 2) * 6, i = 0; x < TOWER_WIDTH; i++) {
			const width = 9 + Math.floor(hash(row * 7 + i + zone * 31) * 6);
			rect(g, stone, x + 1, row * 8 + 1, width - 1, 7);
			rect(g, light, x + 1, row * 8 + 1, width - 2, 1);
			x += width;
		}
	}
	for (let i = 0; moss && i < 14; i++) {
		const y = hash(i + zone * 9) * TOWER_TILE;
		const length = 2 + hash(i * 3) * 6;
		rect(g, moss, 0, y, 2 + hash(i * 5) * 3, length);
		rect(g, moss, TOWER_WIDTH - 2 - hash(i * 11) * 3, y + 9, 5, length);
	}
	rect(g, INK, 0, 0, 1, TOWER_TILE);
	rect(g, INK, TOWER_WIDTH - 1, 0, 1, TOWER_TILE);
}));

// groundY is where altitude 0 is on the canvas
export function drawTower(g, x, groundY) {
	const lowest = Math.floor((groundY - g.canvas.height) / TOWER_TILE);
	for (let i = lowest; groundY - i * TOWER_TILE > 0; i++) {
		g.drawImage(towers[clamp(Math.floor(i / 24), 0, 3)], x, groundY - (i + 1) * TOWER_TILE);
	}
}

export function drawLava(g, surface, clock, calm) {
	const {width, height} = g.canvas;
	if (surface > height + 30) return;
	for (const [size, alpha] of [[70, 0.09], [44, 0.13], [24, 0.2], [10, 0.33]]) {
		rect(g, `rgb(255 100 46 / ${alpha})`, 0, surface - size, width, height);
	}
	const layers = [
		[INK, -4, 0, 1.6, 1], ['#ffe27a', -3, 0, 1.6, 1], ['#ff9a2e', 0, 0, 1.6, 1],
		['#ef5327', 6, 2, 2, 0.8], ['#c02a2a', 22, 4, 3, 0.6], ['#7d1b35', 52, 1, 4, 0.5],
	];
	for (const [color, depth, phase, size, stretch] of layers) {
		for (let x = 0; x < width; x += 2) {
			const wave = Math.sin(x * 0.09 * stretch + clock * 1.9 + phase) + Math.sin(x * 0.031 * stretch - clock * 1.2 + phase);
			const y = surface + depth + Math.round(wave * size);
			if (y < height) rect(g, color, x, y, 2, height - y);
		}
	}
	for (let i = 0; i < width / 22; i++) {
		const bubble = clock * 0.22 + hash(i + 3);
		const x = hash(i + Math.floor(bubble) * 13) * width;
		const y = surface + 60 - (bubble % 1) * 58;
		const size = 2 + Math.floor(hash(i * 7) * 3);
		rect(g, '#ffb347', x, y, size, size);
		rect(g, '#ffe27a', x, y, size - 1, 1);
		if (calm) continue;
		const ember = clock * 0.35 + hash(i + 90);
		const emberX = hash(i + Math.floor(ember) * 7) * width + Math.sin(clock * 3 + i) * 4;
		rect(g, ember % 1 < 0.5 ? '#ffe27a' : '#ff8a2b', emberX, surface - (ember % 1) * 80, 1, 1);
	}
}

// --- Things to land on ---
// x is the left edge, y the surface
const platforms = {
	ground(g, x, y, width) {
		rect(g, INK, x, y - 1, width, 16);
		rect(g, '#8a6148', x, y + 4, width, g.canvas.height);
		rect(g, '#5fc552', x, y, width, 5);
		rect(g, '#9be86a', x, y, width, 1);
		for (let i = 0; i < width; i += 5) rect(g, '#5fc552', x + i, y + 5, 3, 1 + hash(i) * 3);
		for (let i = 0; i < 40; i++) rect(g, '#6f4a3c', x + hash(i) * (width - 5), y + 11 + hash(i + 50) * 40, 4, 2);
	},
	grass(g, x, y, width) {
		rect(g, INK, x - 1, y - 1, width + 2, 9);
		rect(g, '#8a6148', x, y + 3, width, 4);
		rect(g, '#6f4a3c', x + 3, y + 5, 5, 2);
		rect(g, '#6f4a3c', x + width - 7, y + 5, 5, 2);
		rect(g, '#4fb04a', x, y, width, 4);
		rect(g, '#9be86a', x, y, width, 1);
		for (let i = 1; i < width - 2; i += 5) rect(g, '#4fb04a', x + i, y + 4, 2, 1 + (i % 3));
	},
	cloud(g, x, y, width) {
		rect(g, INK, x + 1, y - 1, width - 2, 9);
		rect(g, INK, x - 1, y + 1, width + 2, 5);
		rect(g, '#fff', x, y + 1, width, 4);
		rect(g, '#fff', x + 2, y, width - 4, 7);
		rect(g, '#c3c9ef', x + 3, y + 5, width - 6, 2);
		rect(g, '#c3c9ef', x, y + 4, 3, 1);
		rect(g, '#c3c9ef', x + width - 3, y + 4, 3, 1);
	},
	brick(g, x, y, width) {
		rect(g, INK, x - 1, y - 1, width + 2, 9);
		rect(g, '#8f3a32', x, y, width, 7);
		for (let i = 0; i < width; i += 9) rect(g, '#d9694a', x + i, y, Math.min(8, width - i), 3);
		for (let i = -5; i < width; i += 9) {
			const left = Math.max(0, i);
			rect(g, '#c4553d', x + left, y + 4, Math.min(i + 8, width) - left, 3);
		}
		rect(g, '#f2a07c', x, y, width, 1);
	},
	// About to be blown up
	cracked(g, x, y, width) {
		const half = Math.floor(width / 2) - 1;
		for (const left of [x, x + width - half]) {
			rect(g, INK, left - 1, y - 1, half + 2, 8);
			rect(g, '#f2703c', left, y, half, 6);
			rect(g, '#ffb08a', left, y, half, 2);
			rect(g, '#9c1f2b', left, y + 5, half, 1);
			rect(g, INK, left + 4, y + 2, 1, 3);
			rect(g, INK, left + 5, y + 4, 2, 1);
			rect(g, INK, left + 2, y + 7, 3, 2);
		}
	},
};

export function drawPlatform(g, kind, x, y, width) {
	platforms[kind](g, x, y, width);
	// The pad for perfect landings is as wide as PERFECT_RANGE in sim.js
	const pad = x + Math.floor(width / 2) - 4;
	rect(g, INK, pad - 1, y - 3, 10, 4);
	rect(g, '#ffd23f', pad, y - 2, 8, 2);
	rect(g, '#fff', pad, y - 2, 8, 1);
	rect(g, '#ff7eb6', pad, y, 8, 1);
}

// --- Characters and items ---
// x is the centre, y the ground they stand on

// squash: -1 tall to 1 flat, look: -1 left to 1 right, lean: art pixels the sprout bends
export function drawBlob(g, x, y, hue, {squash = 0, look = 0, lean = 0, mood = '', small = false} = {}) {
	const scale = small ? 0.6 : 1;
	const width = Math.round((15 + squash * 5) * scale);
	const height = Math.round((13 - squash * 4) * scale);
	const left = Math.round(x - width / 2);
	const top = Math.round(y - height);
	const [dark, normal, light] = [48, 70, 86].map((lightness) => `hsl(${hue} 85% ${lightness}%)`);

	rect(g, INK, left + 1, top - 1, width - 2, height + 2);
	rect(g, INK, left - 1, top + 1, width + 2, height - 2);
	rect(g, INK, left, top, width, height);
	rect(g, normal, left + 1, top, width - 2, height);
	rect(g, normal, left, top + 1, width, height - 2);
	rect(g, dark, left + 1, top + height - 2, width - 2, 2);
	rect(g, dark, left + width - 1, top + 2, 1, height - 3);
	rect(g, light, left + 2, top + 1, 3, 1);
	rect(g, light, left + 1, top + 2, 1, 2);

	const middle = left + (width >> 1);
	const bend = Math.round(lean);
	rect(g, INK, middle, top - 4, 1, 4);
	rect(g, INK, middle + bend - 3, top - 7, 7, 4);
	rect(g, '#57c763', middle + bend - 2, top - 6, 2, 2);
	rect(g, '#8be36b', middle + bend + 1, top - 6, 2, 2);

	const face = middle + clamp(Math.round(look * 2 * scale), -2, 2);
	const eyes = top + Math.round(height * 0.32);
	const [eyeWidth, eyeHeight] = small ? [2, 3] : [3, 4];
	for (const eye of small ? [-3, 1] : [-4, 2]) {
		if (mood === 'blink') {
			rect(g, INK, face + eye, eyes + 2, eyeWidth, 1);
			continue;
		}
		rect(g, '#fff', face + eye, eyes, eyeWidth, eyeHeight);
		const pupil = look < -0.2 ? 0 : 1;
		rect(g, INK, face + eye + pupil, eyes + 1, eyeWidth - 1, eyeHeight - 1);
	}
	if (small) return;
	if (mood === 'scared') rect(g, INK, face - 1, eyes + 5, 3, 2);
	if (mood === 'joy') rect(g, INK, face - 1, eyes + 5, 3, 1);
}

export function drawIce(g, x, y) {
	rect(g, 'rgb(205 238 255 / 0.65)', x - 11, y - 17, 22, 18);
	rect(g, '#fff', x - 11, y - 17, 22, 1);
	rect(g, '#fff', x - 11, y - 17, 1, 18);
	rect(g, '#fff', x - 7, y - 14, 2, 5);
}

export function drawShield(g, x, y) {
	for (const [radius, color] of [[14, INK], [13, '#5cc8ff'], [12, '#fff']]) {
		for (let i = 0; i < 90; i++) {
			const angle = i / 90 * Math.PI * 2;
			rect(g, color, x + Math.cos(angle) * radius, y - 7 + Math.sin(angle) * radius, 1, 1);
		}
	}
}

export function drawBox(g, x, y) {
	rect(g, INK, x - 7, y - 14, 14, 14);
	rect(g, '#b99bff', x - 6, y - 13, 12, 12);
	rect(g, '#e3d6ff', x - 6, y - 13, 12, 1);
	rect(g, '#7a5cc9', x - 6, y - 3, 12, 2);
	drawDigits(g, '?', x - 1, y - 10, INK);
	drawDigits(g, '?', x - 2, y - 11, '#fff');
}

export function drawBomb(g, x, y, flash) {
	disc(g, '#fff', x, y - 6, 7);
	disc(g, flash ? '#e23d28' : INK, x, y - 6, 6);
	rect(g, '#fff', x - 3, y - 10, 2, 2);
	rect(g, INK, x, y - 15, 1, 3);
	rect(g, flash ? '#fff' : '#ffd23f', x, y - 17, 2, 2);
}

const DIGITS = { // one number per row, its bits are the pixels
	0: [7, 5, 5, 5, 7], 1: [2, 6, 2, 2, 7], 2: [7, 1, 7, 4, 7], 3: [7, 1, 7, 1, 7], 4: [5, 5, 7, 1, 1],
	5: [7, 4, 7, 1, 7], 6: [7, 4, 7, 5, 7], 7: [7, 1, 1, 1, 1], 8: [7, 5, 7, 5, 7], 9: [7, 5, 7, 1, 7],
	'?': [7, 1, 3, 0, 2],
};

export function drawDigits(g, text, x, y, color) {
	[...String(text)].forEach((digit, i) => DIGITS[digit].forEach((bits, row) => {
		for (let column = 0; column < 3; column++) {
			if (bits & (4 >> column)) rect(g, color, x + i * 4 + column, y + row, 1, 1);
		}
	}));
}
