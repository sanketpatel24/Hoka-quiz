import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TICKET_HEIGHT, TICKET_SCALE, TICKET_WIDTH, renderTicketImage } from '../lib/ticket-image.js';

const START_OF_FRAME = 0xc0;

function jpegSize(bytes) {
  let offset = 2;
  while (offset < bytes.length) {
    const marker = bytes[offset + 1];
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (marker === START_OF_FRAME) {
      return {
        height: (bytes[offset + 5] << 8) | bytes[offset + 6],
        width: (bytes[offset + 7] << 8) | bytes[offset + 8],
      };
    }
    offset += 2 + length;
  }
  return null;
}

const DETAILS = { productTitle: 'Trinetra', ticketNumber: 'AIN-78901', opens: '10 Dec' };

test('renders the ticket as a baseline JPG at twice the design size', async () => {
  const bytes = await renderTicketImage(DETAILS);
  assert.deepEqual([...bytes.subarray(0, 3)], [0xff, 0xd8, 0xff]);
  assert.deepEqual([...bytes.subarray(-2)], [0xff, 0xd9]);
  assert.deepEqual(jpegSize(bytes), { width: TICKET_WIDTH * TICKET_SCALE, height: TICKET_HEIGHT * TICKET_SCALE });
});

test('renders long titles, markup characters and a missing opening date', async () => {
  const cases = [
    { ...DETAILS, productTitle: 'Bondi 9 Wide Cushioned Everyday Road Running Shoe for Long Distance Training' },
    { ...DETAILS, productTitle: 'Clifton 10 <script>&"\'</script>™' },
    { ...DETAILS, opens: null },
  ];
  for (const details of cases) {
    const bytes = await renderTicketImage(details);
    assert.deepEqual(jpegSize(bytes), { width: TICKET_WIDTH * TICKET_SCALE, height: TICKET_HEIGHT * TICKET_SCALE });
  }
});

test('refuses text the ticket font cannot draw instead of printing blank glyphs', async () => {
  await assert.rejects(renderTicketImage({ ...DETAILS, productTitle: 'त्रिनेत्र' }), /Product title/);
  await assert.rejects(renderTicketImage({ ...DETAILS, opens: '10 Dec 🎉' }), /Opening date/);
});
