import { Resvg } from '@cf-wasm/resvg';
import jpeg from 'jpeg-js';
import { TICKET_FONTS_BASE64, TICKET_LOGO_PNG_BASE64 } from './ticket-assets.js';

export const TICKET_WIDTH = 400;
export const TICKET_HEIGHT = 247;
export const TICKET_SCALE = 2;

const JPEG_QUALITY = 90;

const PADDING = 20;
const CONTENT_LEFT = PADDING;
const CONTENT_RIGHT = TICKET_WIDTH - PADDING;
const CONTENT_WIDTH = CONTENT_RIGHT - CONTENT_LEFT;
const MEASURE_WIDTH = 4000;

const BACKGROUND = '#e1ff04';
const INK = '#000000';

const SANS = 'The Future HOKA';
const MONO = 'The Future HOKA Mono';
const FONT_ASCENDER = 0.977;
const FONT_DESCENDER = 0.223;
const SUPPORTED_TEXT = /^[ -~ -ſ–—‘-‟•…™]+$/;

const TEXT_STYLES = {
  tag: { family: SANS, weight: 500, size: 12, lineHeight: 1.3 },
  title: { family: SANS, weight: 900, size: 32, lineHeight: 1.04 },
  label: { family: MONO, weight: 400, size: 12, lineHeight: 1.3, letterSpacing: 1.2, opacity: 0.85 },
  value: { family: SANS, weight: 500, size: 16, lineHeight: 1.3 },
};

const LOGO = { x: PADDING, y: PADDING, width: 106, height: 24 };
const TAG_LINES = ['EARLY', 'ACCESS', 'TICKET'];
const TITLE_TOP = 110.5;
const TITLE_MIN_SIZE = 20;
const DETAIL_LABEL_TOP = 186;
const DETAIL_VALUE_TOP = 206;
const TICKET_NUMBER_LABEL = 'TICKET NO.';
const OPENS_LABEL = 'OPENS';
const ELLIPSIS = '…';

const XML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };

let fontBuffers;

const escapeXml = (value) => String(value).replace(/[&<>"']/g, (character) => XML_ESCAPES[character]);

const decodeBase64 = (value) => Uint8Array.from(atob(value), (character) => character.charCodeAt(0));

const lineBox = ({ size, lineHeight }) => size * lineHeight;

function baselineFor(top, size, lineHeight) {
  return top + (size * lineHeight - size * (FONT_ASCENDER + FONT_DESCENDER)) / 2 + size * FONT_ASCENDER;
}

function textElement(content, style, { x, top, anchor = 'start', size = style.size }) {
  const attributes = [
    `x="${x}"`,
    `y="${baselineFor(top, size, style.lineHeight)}"`,
    `font-family="${style.family}"`,
    `font-weight="${style.weight}"`,
    `font-size="${size}"`,
    `fill="${INK}"`,
    `text-anchor="${anchor}"`,
  ];
  if (style.letterSpacing) attributes.push(`letter-spacing="${style.letterSpacing}"`);
  if (style.opacity) attributes.push(`fill-opacity="${style.opacity}"`);
  return `<text ${attributes.join(' ')}>${escapeXml(content)}</text>`;
}

function svgDocument(width, height, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`;
}

function renderOptions(extra = {}) {
  fontBuffers ??= TICKET_FONTS_BASE64.map(decodeBase64);
  return { font: { fontBuffers, loadSystemFonts: false, defaultFontFamily: SANS }, ...extra };
}

async function inkRight(body) {
  const resvg = await Resvg.async(svgDocument(MEASURE_WIDTH, TICKET_HEIGHT, body), renderOptions());
  try {
    const box = resvg.getBBox();
    if (!box) return 0;
    const right = box.x + box.width;
    box.free();
    return right;
  } finally {
    resvg.free();
  }
}

export function drawableText(value) {
  const text = (value ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
  return SUPPORTED_TEXT.test(text) ? text : null;
}

const measureTitle = (text, size) => inkRight(textElement(text, TEXT_STYLES.title, { x: 0, top: 0, size }));

async function fitTitle(title) {
  const { size: fullSize } = TEXT_STYLES.title;
  const fullWidth = await measureTitle(title, fullSize);
  if (fullWidth <= CONTENT_WIDTH) return { text: title, size: fullSize };

  const size = (fullSize * CONTENT_WIDTH) / fullWidth;
  if (size >= TITLE_MIN_SIZE) return { text: title, size };

  let characters = [...title];
  let width = (fullWidth * TITLE_MIN_SIZE) / fullSize;
  let text = title;
  while (width > CONTENT_WIDTH && characters.length > 1) {
    const estimate = Math.floor((characters.length * CONTENT_WIDTH) / width) - 1;
    const keep = Math.max(1, Math.min(characters.length - 1, estimate));
    characters = [...characters.slice(0, keep).join('').trimEnd()];
    text = `${characters.join('')}${ELLIPSIS}`;
    width = await measureTitle(text, TITLE_MIN_SIZE);
  }
  return { text, size: TITLE_MIN_SIZE };
}

function titleElement({ text, size }) {
  const style = TEXT_STYLES.title;
  const center = TITLE_TOP + lineBox(style) / 2;
  return textElement(text, style, { x: CONTENT_LEFT, top: center - (size * style.lineHeight) / 2, size });
}

function detailElements(label, value, x) {
  return [
    textElement(label, TEXT_STYLES.label, { x, top: DETAIL_LABEL_TOP }),
    textElement(value, TEXT_STYLES.value, { x, top: DETAIL_VALUE_TOP }),
  ];
}

async function opensElements(opens) {
  const width = await inkRight(detailElements(OPENS_LABEL, opens, 0).join(''));
  return detailElements(OPENS_LABEL, opens, CONTENT_RIGHT - width);
}

function tagElements() {
  return TAG_LINES.map((line, index) =>
    textElement(line, TEXT_STYLES.tag, {
      x: CONTENT_RIGHT,
      top: PADDING + index * lineBox(TEXT_STYLES.tag),
      anchor: 'end',
    }),
  );
}

function logoElement() {
  const { x, y, width, height } = LOGO;
  return `<image href="data:image/png;base64,${TICKET_LOGO_PNG_BASE64}" x="${x}" y="${y}" width="${width}" height="${height}" preserveAspectRatio="none"/>`;
}

async function ticketSvg({ holderName, ticketNumber, opens }) {
  const name = holderName ? drawableText(holderName) : '';
  const opensValue = opens ? drawableText(opens.toLocaleUpperCase('en-IN')) : '';
  if (name === null) throw new Error('Holder name has characters the ticket font cannot draw');
  if (opensValue === null) throw new Error('Release date has characters the ticket font cannot draw');

  const body = [
    `<rect width="${TICKET_WIDTH}" height="${TICKET_HEIGHT}" fill="${BACKGROUND}"/>`,
    logoElement(),
    ...tagElements(),
    ...(name ? [titleElement(await fitTitle(name))] : []),
    ...detailElements(TICKET_NUMBER_LABEL, ticketNumber, CONTENT_LEFT),
    ...(opensValue ? await opensElements(opensValue) : []),
  ];

  return svgDocument(TICKET_WIDTH, TICKET_HEIGHT, body.join(''));
}

export async function renderTicketImage(details) {
  const svg = await ticketSvg(details);
  const resvg = await Resvg.async(svg, renderOptions({ fitTo: { mode: 'width', value: TICKET_WIDTH * TICKET_SCALE } }));

  try {
    const image = resvg.render();
    const { width, height, pixels } = image;
    image.free();
    return new Uint8Array(jpeg.encode({ data: pixels, width, height }, JPEG_QUALITY).data);
  } finally {
    resvg.free();
  }
}
