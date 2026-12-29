const { z } = require('zod');

const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const square = z.number().int().min(-10).max(1000).nullable();

const tokenSchema = z.object({
  id: z.string().regex(/^[a-z0-9]{4,24}$/),
  kind: z.enum(['pc', 'mon']),
  creature_id: z.number().int().positive().nullable().default(null),
  name: z.string().trim().min(1).max(150),
  nr: z.number().int().min(1).max(999).nullable(),
  size: z.enum(['T', 'S', 'M', 'L', 'H', 'G']),
  speed: z.number().int().min(0).max(500),
  init: z.number().min(-99).max(999).nullable(),
  mod: z.number().int().min(-20).max(99),
  max: z.number().int().min(0).max(6),
  act: z.number().int().min(0).max(6),
  move: z.number().int().min(0).max(5000),
  diag: z.number().int().min(0).max(10000),
  x: square,
  y: square,
  out: z.boolean(),
  hidden: z.boolean().default(false),
  color,
});

const stateSchema = z.object({
  // 'blank' = an empty grid without an image
  map: z.union([z.number().int().positive(), z.literal('blank')]).nullable(),
  toks: z.array(tokenSchema).max(300),
  turn: z.string().max(24).nullable(),
  round: z.number().int().min(0).max(100000),
  count: z.boolean(),
  range: z.boolean(),
  grid: z.boolean(),
  gridC: color,
  gridA: z.number().min(5).max(100),
  live: z.boolean(),
});

const saveSchema = z.object({
  state: stateSchema,
  version: z.number().int().positive(),
  client: z.string().max(40),
});

const nameSchema = z.object({ name: z.string().trim().min(1).max(100) });
// from = the battle to copy; otherwise an empty battle, with or without a map
const createSchema = nameSchema.extend({
  map: stateSchema.shape.map.default(null),
  from: z.number().int().positive().optional(),
});

const px = z.coerce.number().finite();
const mapSchema = z.object({
  name: z.string().trim().min(1).max(100),
  w: px.pipe(z.number().int().min(16).max(30000)),
  h: px.pipe(z.number().int().min(16).max(30000)),
  cell: px.pipe(z.number().min(8).max(10000)),
  ox: px.pipe(z.number().min(0).max(10000)),
  oy: px.pipe(z.number().min(0).max(10000)),
});
const gridSchema = mapSchema.pick({ cell: true, ox: true, oy: true });

// The first bytes decide the type, not the header the browser sent.
function imageExtension(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  const riff = buffer.toString('latin1', 0, 4) === 'RIFF' && buffer.toString('latin1', 8, 12) === 'WEBP';
  if (riff) return 'webp';
  if (/^GIF8[79]a/.test(buffer.toString('latin1', 0, 6))) return 'gif';
  return null;
}

const BLANK_STATE = {
  map: null,
  toks: [],
  turn: null,
  round: 0,
  count: true,
  range: true,
  grid: true,
  gridC: '#000000',
  gridA: 45,
  live: true,
};

module.exports = { stateSchema, saveSchema, nameSchema, createSchema, mapSchema, gridSchema, imageExtension, BLANK_STATE };
