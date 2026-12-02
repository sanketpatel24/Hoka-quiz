import { uploadImage } from './files.js';
import { drawableText, renderTicketImage } from './ticket-image.js';

const emailName = (email) => (email ?? '').split('@')[0];

export function ticketHolderFor({ firstName, lastName, email }) {
  for (const candidate of [firstName, lastName, emailName(email)]) {
    const name = drawableText(candidate);
    if (name) return name;
  }
  return null;
}

const BASE64_CHUNK_BYTES = 0x8000;

function toJpegDataUrl(bytes) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += BASE64_CHUNK_BYTES) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + BASE64_CHUNK_BYTES));
  }
  return `data:image/jpeg;base64,${btoa(binary)}`;
}

export async function saveTicketImage({ customerId, ticketNumber, holderName, opens }) {
  try {
    const bytes = await renderTicketImage({ holderName, ticketNumber, opens });
    const fileId = await uploadImage({
      bytes,
      mimeType: 'image/jpeg',
      filename: `early-access-ticket-${customerId}.jpg`,
      alt: `Early Access ticket ${ticketNumber}`,
    });
    return { fileId, bytes, dataUrl: toJpegDataUrl(bytes) };
  } catch (error) {
    console.error('[ticket] ticket image not saved', error.userErrors ?? error);
    return null;
  }
}
