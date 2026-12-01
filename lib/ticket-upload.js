import { uploadImage } from './files.js';
import { renderTicketImage } from './ticket-image.js';

export async function saveTicketImage({ customerId, ticketNumber, productTitle, opens }) {
  if (!productTitle) {
    console.warn('[ticket] no product_title in the form, ticket image skipped');
    return null;
  }

  try {
    const bytes = await renderTicketImage({ productTitle, ticketNumber, opens });
    return await uploadImage({
      bytes,
      mimeType: 'image/jpeg',
      filename: `early-access-ticket-${customerId}.jpg`,
      alt: `Early Access ticket ${ticketNumber} for ${productTitle}`,
    });
  } catch (error) {
    console.error('[ticket] ticket image not saved', error.userErrors ?? error);
    return null;
  }
}
