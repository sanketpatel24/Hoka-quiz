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

export async function saveTicketImage({ customerId, ticketNumber, holderName, opens }) {
  try {
    const bytes = await renderTicketImage({ holderName, ticketNumber, opens });
    return await uploadImage({
      bytes,
      mimeType: 'image/jpeg',
      filename: `early-access-ticket-${customerId}.jpg`,
      alt: `Early Access ticket ${ticketNumber}`,
    });
  } catch (error) {
    console.error('[ticket] ticket image not saved', error.userErrors ?? error);
    return null;
  }
}
