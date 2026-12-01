import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TICKET_HEIGHT, TICKET_SCALE, TICKET_WIDTH, renderTicketImage } from '../lib/ticket-image.js';
import { ticketHolderFor } from '../lib/ticket-upload.js';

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

const DETAILS = { holderName: 'Trinetra', ticketNumber: 'TIN-78901', opens: '15 DEC' };

test('renders the ticket as a baseline JPG at twice the design size', async () => {
  const bytes = await renderTicketImage(DETAILS);
  assert.deepEqual([...bytes.subarray(0, 3)], [0xff, 0xd8, 0xff]);
  assert.deepEqual([...bytes.subarray(-2)], [0xff, 0xd9]);
  assert.deepEqual(jpegSize(bytes), { width: TICKET_WIDTH * TICKET_SCALE, height: TICKET_HEIGHT * TICKET_SCALE });
});

test('renders long names, markup characters, no name and no release date', async () => {
  const cases = [
    { ...DETAILS, holderName: 'Venkatanarasimharajuvaripeta Subrahmanyam Lakshminarayana' },
    { ...DETAILS, holderName: 'Asha <script>&"\'</script>' },
    { ...DETAILS, holderName: null },
    { ...DETAILS, opens: null },
  ];
  for (const details of cases) {
    const bytes = await renderTicketImage(details);
    assert.deepEqual(jpegSize(bytes), { width: TICKET_WIDTH * TICKET_SCALE, height: TICKET_HEIGHT * TICKET_SCALE });
  }
});

test('refuses text the ticket font cannot draw instead of printing blank glyphs', async () => {
  await assert.rejects(renderTicketImage({ ...DETAILS, holderName: 'त्रिनेत्र' }), /Holder name/);
  await assert.rejects(renderTicketImage({ ...DETAILS, opens: '10 Dec 🎉' }), /Release date/);
});

test('prints the first name, else the last name, else the email before @', () => {
  const cases = [
    [{ firstName: ' Trinetra ', lastName: 'Rao', email: 'trinetra@example.com' }, 'Trinetra'],
    [{ firstName: '', lastName: 'Rao', email: 'asha@example.com' }, 'Rao'],
    [{ firstName: null, lastName: null, email: 'asha.rao+run@example.com' }, 'asha.rao+run'],
    [{ firstName: 'त्रिनेत्र', lastName: null, email: 'trinetra@example.com' }, 'trinetra'],
    [{ firstName: 'Élodie', lastName: null, email: null }, 'Élodie'],
    [{ firstName: null, lastName: undefined, email: null }, null],
    [{ firstName: 'त्रिनेत्र', lastName: 'राव', email: null }, null],
  ];
  for (const [person, expected] of cases) {
    assert.equal(ticketHolderFor(person), expected, JSON.stringify(person));
  }
});
