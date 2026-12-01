import { readFile, writeFile } from 'node:fs/promises';

const SOURCE_DIRECTORY = new URL('../assets/ticket/', import.meta.url);
const OUTPUT_FILE = new URL('../lib/ticket-assets.js', import.meta.url);

const FONT_FILES = ['TheFutureHOKA-Medium.ttf', 'TheFutureHOKA-Black.ttf', 'TheFutureHOKAMono-Regular.ttf'];
const LOGO_FILE = 'fly-human-fly.png';

const toBase64 = async (name) => (await readFile(new URL(name, SOURCE_DIRECTORY))).toString('base64');

const fonts = await Promise.all(FONT_FILES.map(toBase64));
const logo = await toBase64(LOGO_FILE);

const source = [
  'export const TICKET_FONTS_BASE64 = [',
  ...fonts.map((font) => `  '${font}',`),
  '];',
  '',
  `export const TICKET_LOGO_PNG_BASE64 = '${logo}';`,
  '',
].join('\n');

await writeFile(OUTPUT_FILE, source);
console.log(`lib/ticket-assets.js written from ${FONT_FILES.join(', ')} and ${LOGO_FILE}`);
